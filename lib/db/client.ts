import 'server-only';
import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import { resolve, join, dirname } from 'path';
import { existsSync, mkdirSync, copyFileSync } from 'fs';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';

/**
 * Thin adapter that exposes the same `get` / `all` / `run` / `exec` API that the
 * old `sqlite` package provided, but backed by `@libsql/client` (libSQL / Turso).
 *
 * libSQL speaks the SQLite dialect, so every existing SQL statement keeps working
 * unchanged. The only differences are handled here:
 *  - positional `?` params are passed as an array (`args`)
 *  - result rows come from `execute().rows`
 *
 * No native module is compiled at install time, so Vercel installs succeed
 * without Python or native build-tool requirements.
 */
export type SqlParam = InValue | undefined | null;
type QueryParam = SqlParam | Date | boolean;

type SqlExecutor = Pick<Client, 'execute' | 'executeMultiple'>;

export class DbAdapter {
  constructor(
    private readonly client: SqlExecutor & Partial<Pick<Client, 'transaction'>>
  ) {}

  private toArgs(params: QueryParam[]): InValue[] {
    return params.map((p) => {
      if (p === undefined) return null;
      if (p instanceof Date) return p.toISOString();
      if (typeof p === 'boolean') return p ? 1 : 0;
      return p as InValue;
    });
  }

  async get<T = unknown>(sql: string, ...params: QueryParam[]): Promise<T | undefined> {
    const res = await this.client.execute({ sql, args: this.toArgs(params) });
    return (res.rows[0] as unknown as T) ?? undefined;
  }

  async all<T = unknown[]>(sql: string, ...params: QueryParam[]): Promise<T> {
    const res = await this.client.execute({ sql, args: this.toArgs(params) });
    return res.rows as unknown as T;
  }

  async run(sql: string, ...params: QueryParam[]): Promise<{ lastID: number; changes: number }> {
    const res = await this.client.execute({ sql, args: this.toArgs(params) });
    return {
      lastID: Number(res.lastInsertRowid ?? 0),
      changes: res.rowsAffected,
    };
  }

  /** Execute one or more statements (used for multi-statement DDL). */
  async exec(sql: string): Promise<void> {
    await this.client.executeMultiple(sql);
  }

  /** Run several statements atomically in a single write transaction. */
  async transaction<T>(work: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (typeof this.client.transaction !== 'function') {
      throw new Error('This database connection does not support transactions');
    }
    const tx: Transaction = await this.client.transaction('write');
    try {
      const result = await work(new DbAdapter(tx));
      await tx.commit();
      return result;
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        // The original failure is more useful than a rollback failure.
      }
      throw error;
    } finally {
      tx.close();
    }
  }
}

/** Backwards-compatible alias so route files can keep `db: Database` annotations. */
export type Database = DbAdapter;

let dbInstance: DbAdapter | null = null;
let dbPromise: Promise<DbAdapter> | null = null;

/**
 * Resolve the database connection target.
 *
 * Production (Vercel): set `TURSO_DATABASE_URL` (libsql://...) and `TURSO_AUTH_TOKEN`,
 *                      or the app seamlessly defaults to `/tmp/workpulse.db` seeded from
 *                      the bundled repository database.
 * Local development:   uses a file-backed database at `DATABASE_PATH` (default ./data/workpulse.db).
 */
function resolveDatabaseTarget(): { url: string; authToken?: string } {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    return {
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
    };
  }

  const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const bundledDbPath = resolve(join(process.cwd(), 'data', 'workpulse.db'));

  let targetPath: string;
  if (isVercel) {
    // Vercel serverless environment: root filesystem is read-only, writable space is /tmp
    targetPath = '/tmp/workpulse.db';
    if (!existsSync(/* turbopackIgnore: true */ targetPath)) {
      if (existsSync(/* turbopackIgnore: true */ bundledDbPath)) {
        try {
          mkdirSync(/* turbopackIgnore: true */ dirname(targetPath), { recursive: true });
          copyFileSync(/* turbopackIgnore: true */ bundledDbPath, targetPath);
          console.log('[Database] Seeded /tmp/workpulse.db from bundled database');
        } catch (copyErr) {
          console.error('[Database] Could not copy bundled database to /tmp:', copyErr);
        }
      } else {
        console.warn('[Database] Bundled database not found at', bundledDbPath, '- initializing fresh database at /tmp/workpulse.db');
      }
    }
  } else {
    const rawDbPath = process.env.DATABASE_PATH?.trim();
    targetPath =
      rawDbPath && rawDbPath.length > 0
        ? resolve(rawDbPath)
        : bundledDbPath;
  }

  const dir = dirname(targetPath);
  if (!existsSync(/* turbopackIgnore: true */ dir)) mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });

  // libSQL expects a URL; normalize Windows backslashes to forward slashes.
  return { url: `file:${targetPath.replace(/\\/g, '/')}` };
}

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;
  if (dbPromise) return dbPromise;

  dbPromise = (async () => {
    try {
      const { url, authToken } = resolveDatabaseTarget();
      const client = createClient(authToken ? { url, authToken } : { url });
      const db = new DbAdapter(client);

      // SQLite-dialect setup (supported by libSQL / Turso)
      await db.run('PRAGMA foreign_keys = ON');

      // Auto-migrate schema (CREATE TABLE IF NOT EXISTS)
      await autoMigrateSchema(db);

      // Seed/reconcile all canonical accounts (admin, HR, employee).
      await ensureSeededAccounts(db);

      // Ensure initial demo records exist if the database is newly initialized.
      await ensureSampleData(db);

      dbInstance = db;
      return db;
    } catch (err) {
      console.error('[Database] Failed to connect or initialize database:', err);
      throw err;
    } finally {
      dbPromise = null;
    }
  })();

  return dbPromise;
}

export async function autoMigrateSchema(db: Database): Promise<void> {
  // 1. Ensure users table exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('admin', 'hr', 'employee')),
      full_name TEXT NOT NULL,
      employee_code TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      password_changed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Ensure column compatibility for pre-existing / legacy users tables
  try {
    const columns = await db.all<{ name: string }[]>('PRAGMA table_info(users)');
    const colNames = new Set(columns.map((c) => c.name));

    if (!colNames.has('id')) {
      await db.run('ALTER TABLE users ADD COLUMN id TEXT');
    }

    // Populate any missing 'id' values from user_id or randomUUID
    if (colNames.has('user_id')) {
      const missingIdRows = await db.all<{ user_id?: number; id?: string }[]>(
        "SELECT user_id, id FROM users WHERE id IS NULL OR id = ''"
      );
      for (const row of missingIdRows) {
        const generatedId = row.user_id ? String(row.user_id) : randomUUID();
        await db.run('UPDATE users SET id = ? WHERE user_id = ?', generatedId, row.user_id);
      }
    }

    if (!colNames.has('updated_at')) {
      await db.run('ALTER TABLE users ADD COLUMN updated_at TEXT');
      await db.run('UPDATE users SET updated_at = created_at WHERE updated_at IS NULL');
    }

    if (!colNames.has('employee_code')) {
      await db.run('ALTER TABLE users ADD COLUMN employee_code TEXT');
    }

    if (!colNames.has('is_active')) {
      await db.run('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
    }

    if (!colNames.has('password_changed_at')) {
      await db.run('ALTER TABLE users ADD COLUMN password_changed_at TEXT');
    }

    // Existing sessions do not carry a password version. Backfilling makes
    // every pre-upgrade session stale, so users sign in once after deployment.
    await db.run(
      `UPDATE users
          SET password_changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE password_changed_at IS NULL OR password_changed_at = ''`
    );
  } catch (migErr) {
    console.error('[Database] Schema column migration notice:', migErr);
  }

  // 2. Ensure employees table exists (workspace schema)
  await db.run(`
    CREATE TABLE IF NOT EXISTS employees (
      employee_id TEXT PRIMARY KEY,
      employee_code TEXT NOT NULL UNIQUE,
      employee_name TEXT NOT NULL,
      department TEXT NOT NULL,
      job_title TEXT NOT NULL,
      experience_years REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Active',
      hire_date TEXT,
      email TEXT,
      manager_employee_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Keep legacy employee tables compatible with the workspace schema. Older
  // databases used `designation` / `joining_date` and had no email column.
  try {
    const employeeColumns = await db.all<{ name: string }[]>('PRAGMA table_info(employees)');
    const names = new Set(employeeColumns.map((column) => column.name));

    if (!names.has('manager_employee_id')) {
      await db.run('ALTER TABLE employees ADD COLUMN manager_employee_id TEXT');
    }
    if (!names.has('experience_years')) {
      await db.run('ALTER TABLE employees ADD COLUMN experience_years REAL NOT NULL DEFAULT 0');
    }
    if (!names.has('email')) {
      await db.run('ALTER TABLE employees ADD COLUMN email TEXT');
    }
    if (!names.has('job_title')) {
      await db.run('ALTER TABLE employees ADD COLUMN job_title TEXT');
      if (names.has('designation')) {
        await db.run('UPDATE employees SET job_title = designation WHERE job_title IS NULL');
      }
    }
    if (!names.has('hire_date')) {
      await db.run('ALTER TABLE employees ADD COLUMN hire_date TEXT');
      if (names.has('joining_date')) {
        await db.run('UPDATE employees SET hire_date = joining_date WHERE hire_date IS NULL');
      }
    }
  } catch (migErr) {
    console.error('[Database] employees schema migration notice:', migErr);
  }

  // 3. Ensure performance_periods table exists (workspace schema)
  await db.run(`
    CREATE TABLE IF NOT EXISTS performance_periods (
      period_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 4. Ensure assessments table exists (workspace schema)
  await db.run(`
    CREATE TABLE IF NOT EXISTS assessments (
      assessment_id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      period_id TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      overall_score REAL NOT NULL,
      comments TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 5. Workspace settings (key/value) for /settings
  await db.run(`
    CREATE TABLE IF NOT EXISTS workspace_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 6. One-time password reset tokens. Only a SHA-256 hash is ever stored.
  //    Older builds used a different schema (token_id/token). Rebuild it so
  //    legacy raw tokens are discarded rather than carried forward.
  try {
    const resetColumns = await db.all<{ name: string }[]>('PRAGMA table_info(password_reset_tokens)');
    const resetNames = new Set(resetColumns.map((column) => column.name));
    const resetTable = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'password_reset_tokens'"
    );
    const hasLegacyShape =
      resetColumns.length > 0 &&
      (!resetNames.has('id') ||
        !resetNames.has('token_hash') ||
        Boolean(resetTable?.sql?.includes('REFERENCES users')));
    if (hasLegacyShape) {
      await db.run('DROP TABLE password_reset_tokens');
    }
  } catch (migErr) {
    console.error('[Database] password_reset_tokens migration notice:', migErr);
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await db.run(
    'CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id)'
  );
  await db.run(
    'CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires_at ON password_reset_tokens(expires_at)'
  );
}

export interface NewEmployeeInput {
  employee_code: string;
  employee_name: string;
  department: string;
  job_title?: string | null;
  status?: string;
  email?: string | null;
  hire_date?: string | null;
}

/**
 * Insert an employee row on both the current schema (TEXT UUID id) and legacy
 * schemas (INTEGER AUTOINCREMENT id). Passing a UUID to an INTEGER PRIMARY KEY
 * makes SQLite raise a datatype mismatch, which `INSERT OR IGNORE` silently
 * swallows — the reason the demo employee record was missing.
 */
export async function insertEmployee(
  db: Database,
  input: NewEmployeeInput
): Promise<Record<string, InValue> | undefined> {
  const columns = await db.all<{ name: string; type: string }[]>('PRAGMA table_info(employees)');
  const idColumn = columns.find((column) => column.name === 'employee_id');
  const isIntegerId = /INT/i.test(idColumn?.type ?? '');

  const values = [
    input.employee_code,
    input.employee_name,
    input.department,
    input.job_title ?? 'Team Member',
    // Legacy schemas declare this NOT NULL without a default.
    0,
    input.status ?? 'Active',
    input.email ?? null,
    input.hire_date ?? null,
    new Date().toISOString(),
  ];

  if (isIntegerId) {
    await db.run(
      `INSERT OR IGNORE INTO employees
         (employee_code, employee_name, department, job_title, experience_years, status, email, hire_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...values
    );
  } else {
    await db.run(
      `INSERT OR IGNORE INTO employees
         (employee_id, employee_code, employee_name, department, job_title, experience_years, status, email, hire_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      ...values
    );
  }

  return db.get<Record<string, InValue>>('SELECT * FROM employees WHERE employee_code = ?', input.employee_code);
}

export interface SeededAccount {
  email: string;
  password: string;
  role: 'admin' | 'hr' | 'employee';
  fullName: string;
  /** Links the user to an employee record for scoped data access. */
  employeeCode?: string;
  department?: string;
  jobTitle?: string;
}

/**
 * Canonical demo accounts. These are also documented in DEPLOYMENT.md and
 * surfaced as one-click credentials on /auth/login (outside production).
 */
export const SEEDED_ACCOUNTS: Record<'admin' | 'hr' | 'employee', SeededAccount> = {
  admin: {
    email: 'admin@workpulse.local',
    password: 'Admin@WorkPulse2024',
    role: 'admin',
    fullName: 'System Administrator',
  },
  hr: {
    email: 'hr@workpulse.local',
    password: 'Hr@WorkPulse2024',
    role: 'hr',
    fullName: 'Hannah Reyes',
  },
  employee: {
    email: 'employee@workpulse.local',
    password: 'Employee@WorkPulse2024',
    role: 'employee',
    fullName: 'Evan Brooks',
    employeeCode: 'WP-DEMO-001',
    department: 'Engineering',
    jobTitle: 'Software Engineer',
  },
};

const SEED_HASH_PREFIX = 'seed_password_hash:';

function seedHashKey(email: string): string {
  return `${SEED_HASH_PREFIX}${email.toLowerCase()}`;
}

async function readSeedHash(db: Database, email: string): Promise<string | null> {
  const row = await db.get<{ value: string }>(
    'SELECT value FROM workspace_settings WHERE key = ?',
    seedHashKey(email)
  );
  return row?.value ?? null;
}

async function writeSeedHash(db: Database, email: string, hash: string): Promise<void> {
  await db.run(
    `INSERT OR REPLACE INTO workspace_settings (key, value, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)`,
    seedHashKey(email),
    hash
  );
}

/** Ensure the demo employee account has a linked employee record for scoping. */
async function ensureSeededEmployeeRecord(db: Database, account: SeededAccount): Promise<void> {
  if (!account.employeeCode) return;

  await insertEmployee(db, {
    employee_code: account.employeeCode,
    employee_name: account.fullName,
    department: account.department ?? 'General',
    job_title: account.jobTitle ?? 'Team Member',
    status: 'Active',
    email: account.email,
  });
}

/**
 * Idempotently create or reconcile one canonical account.
 *
 * Password strategy:
 *  - New account: hash and store the documented default, remember that hash.
 *  - Existing account with no seed marker (legacy DB): verify the stored hash
 *    against the default. If it differs, repair it — this fixes the stale
 *    hashes that caused "email and password don't match" for HR/Employee.
 *  - Existing account with a marker: if the stored hash changed, the user
 *    intentionally changed their password, so we leave it alone.
 *
 * Role is always reconciled so a demo account cannot drift into the wrong
 * role. `is_active` is deliberately NOT forced back to 1 so an administrator
 * can deactivate a demo account.
 */
type SeededUserRow = {
  id?: string | number;
  password_hash?: string | null;
  role?: string;
  employee_code?: string | null;
};

async function seedAccount(db: Database, account: SeededAccount): Promise<void> {
  const existing = await db.get<SeededUserRow>(
    'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
    account.email
  );

  const updates: string[] = [];
  const values: SqlParam[] = [];

  if (!existing) {
    const passwordHash = await bcrypt.hash(account.password, 12);
    const now = new Date().toISOString();

    await db.run(
      `INSERT INTO users
         (id, email, password_hash, role, full_name, employee_code, is_active, password_changed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      randomUUID(),
      account.email.toLowerCase(),
      passwordHash,
      account.role,
      account.fullName,
      account.employeeCode ?? null,
      now,
      now,
      now
    );
    await writeSeedHash(db, account.email, passwordHash);
    await ensureSeededEmployeeRecord(db, account);
    console.log(`[Database] Seeded ${account.role} account (${account.email})`);
    return;
  }

  const marker = await readSeedHash(db, account.email);
  const storedHash = existing.password_hash ?? null;
  let verifiedDefault = false;
  if (storedHash) {
    try {
      verifiedDefault = await bcrypt.compare(account.password, storedHash);
    } catch (cmpErr) {
      console.warn(`[Database] Password compare failed for ${account.email}:`, cmpErr);
    }
  }

  if (!marker) {
    if (verifiedDefault && storedHash) {
      // Legacy DB already using the documented password: adopt its hash.
      await writeSeedHash(db, account.email, storedHash);
    } else {
      // Stale/legacy hash: repair to the documented default.
      const passwordHash = await bcrypt.hash(account.password, 12);
      updates.push('password_hash = ?');
      values.push(passwordHash);
      await writeSeedHash(db, account.email, passwordHash);
    }
  } else if (storedHash !== marker && verifiedDefault && storedHash) {
    // Hash drifted but still matches the documented password (e.g. rehash
    // with different rounds) — remember the new hash so we don't loop.
    await writeSeedHash(db, account.email, storedHash);
  }

  if (existing.role !== account.role) {
    updates.push('role = ?');
    values.push(account.role);
  }

  if (account.employeeCode && !existing.employee_code) {
    updates.push('employee_code = ?');
    values.push(account.employeeCode);
  }

  if (updates.length > 0) {
    await db.run(
      `UPDATE users SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE LOWER(email) = LOWER(?)`,
      ...values,
      account.email
    );
    console.log(`[Database] Reconciled seeded ${account.role} account (${account.email})`);
  }

  await ensureSeededEmployeeRecord(db, account);
}

/**
 * Seed/reconcile every canonical account. Safe to call on every startup and
 * on each login request; it performs no work once state is correct.
 */
export async function ensureSeededAccounts(db: Database): Promise<void> {
  // Set SEED_DEFAULT_ADMIN=false when you want the very first visitor to claim
  // the workspace through /auth/sign-up instead of using the documented admin.
  if (process.env.SEED_DEFAULT_ADMIN !== 'false') {
    await seedAccount(db, SEEDED_ACCOUNTS.admin);
  }

  if (process.env.SEED_DEMO_ACCOUNTS === 'false') return;

  for (const account of [SEEDED_ACCOUNTS.hr, SEEDED_ACCOUNTS.employee]) {
    try {
      await seedAccount(db, account);
    } catch (seedErr) {
      // Demo accounts are a convenience; never block startup on one of them.
      console.error(`[Database] Error seeding demo account ${account.email}:`, seedErr);
    }
  }
}

/** Backwards-compatible helpers used by older call sites. */
export async function autoSeedAdmin(db: Database): Promise<void> {
  await seedAccount(db, SEEDED_ACCOUNTS.admin);
}

export async function autoSeedDemoAccounts(db: Database): Promise<void> {
  if (process.env.SEED_DEMO_ACCOUNTS === 'false') return;
  await ensureSeededAccounts(db);
}

/** Ensure baseline sample data exists so dashboard metrics and review cycles are populated. */
export async function ensureSampleData(db: Database): Promise<void> {
  try {
    const empCount = await db.get<{ count: number }>('SELECT count(*) as count FROM employees');
    if (Number(empCount?.count ?? 0) <= 1) {
      const demoEmployees = [
        { employee_code: 'EMP001', employee_name: 'John Smith', department: 'Engineering', job_title: 'Senior Developer', hire_date: '2020-01-15', email: 'john.smith@company.com' },
        { employee_code: 'EMP002', employee_name: 'Sarah Johnson', department: 'Marketing', job_title: 'Marketing Specialist', hire_date: '2021-03-10', email: 'sarah.j@company.com' },
        { employee_code: 'EMP003', employee_name: 'Michael Chen', department: 'Sales', job_title: 'Sales Executive', hire_date: '2019-06-01', email: 'm.chen@company.com' },
        { employee_code: 'EMP004', employee_name: 'Emily Davis', department: 'HR', job_title: 'HR Coordinator', hire_date: '2022-01-20', email: 'emily.d@company.com' },
        { employee_code: 'EMP005', employee_name: 'David Wilson', department: 'Engineering', job_title: 'QA Engineer', hire_date: '2020-08-12', email: 'david.w@company.com' },
        { employee_code: 'EMP006', employee_name: 'Lisa Anderson', department: 'Product', job_title: 'Product Manager', hire_date: '2018-11-05', email: 'lisa.a@company.com' },
        { employee_code: 'EMP007', employee_name: 'Robert Martinez', department: 'Finance', job_title: 'Accountant', hire_date: '2021-09-15', email: 'r.martinez@company.com' },
        { employee_code: 'EMP008', employee_name: 'Jennifer Lee', department: 'Customer Success', job_title: 'Support Specialist', hire_date: '2022-04-01', email: 'j.lee@company.com' },
        { employee_code: 'EMP009', employee_name: 'Chris Thompson', department: 'Engineering', job_title: 'DevOps Engineer', hire_date: '2019-04-20', email: 'chris.t@company.com' },
        { employee_code: 'EMP010', employee_name: 'Amanda White', department: 'Operations', job_title: 'Operations Analyst', hire_date: '2020-12-01', email: 'amanda.w@company.com' },
      ];
      for (const emp of demoEmployees) {
        await insertEmployee(db, {
          employee_code: emp.employee_code,
          employee_name: emp.employee_name,
          department: emp.department,
          job_title: emp.job_title,
          status: 'Active',
          hire_date: emp.hire_date,
          email: emp.email,
        });
      }
    }

    const periodCount = await db.get<{ count: number }>('SELECT count(*) as count FROM performance_periods');
    if (Number(periodCount?.count ?? 0) === 0) {
      await db.run(
        `INSERT INTO performance_periods (period_id, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)`,
        randomUUID(), 'FY2026 · H1 Mid-Year Review', '2026-01-01', '2026-06-30', 'Active'
      );
      await db.run(
        `INSERT INTO performance_periods (period_id, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)`,
        randomUUID(), 'FY2025 · Q4 Annual Review', '2025-10-01', '2025-12-31', 'Completed'
      );
    }
  } catch (sampleErr) {
    console.error('[Database] Notice initializing sample data:', sampleErr);
  }
}

export async function initializeDb(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}

export async function initSchema(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}
