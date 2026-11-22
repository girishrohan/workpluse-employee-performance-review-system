import 'server-only';
import { createClient, type Client, type InValue } from '@libsql/client';
import { resolve, join, dirname } from 'path';
import { existsSync, mkdirSync } from 'fs';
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
 * No native module is compiled at install time (no node-gyp, no Python/distutils),
 * which is what broke the Vercel build with better-sqlite3.
 */
export type SqlParam = InValue | undefined | null;

export class DbAdapter {
  constructor(private readonly client: Client) {}

  private toArgs(params: any[]): InValue[] {
    return params.map((p) => {
      if (p === undefined) return null;
      if (p instanceof Date) return p.toISOString();
      if (typeof p === 'boolean') return p ? 1 : 0;
      return p as InValue;
    });
  }

  async get<T = any>(sql: string, ...params: any[]): Promise<T | undefined> {
    const res = await this.client.execute({ sql, args: this.toArgs(params) });
    return (res.rows[0] as unknown as T) ?? undefined;
  }

  async all<T = any[]>(sql: string, ...params: any[]): Promise<T> {
    const res = await this.client.execute({ sql, args: this.toArgs(params) });
    return res.rows as unknown as T;
  }

  async run(sql: string, ...params: any[]): Promise<{ lastID: number; changes: number }> {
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
}

/** Backwards-compatible alias so route files can keep `db: Database` annotations. */
export type Database = DbAdapter;

let dbInstance: DbAdapter | null = null;
let dbPromise: Promise<DbAdapter> | null = null;

/**
 * Resolve the database connection target.
 *
 * Production (Vercel): set `TURSO_DATABASE_URL` (libsql://...) and `TURSO_AUTH_TOKEN`.
 * Local development:   leave them unset and a file-backed database at
 *                      `DATABASE_PATH` (default ./data/workpulse.db) is used.
 */
function resolveDatabaseTarget(): { url: string; authToken?: string } {
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  if (tursoUrl) {
    return {
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'TURSO_DATABASE_URL is not configured. Vercel has an ephemeral filesystem, ' +
        'so a hosted database is required. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN ' +
        'in your Vercel project environment variables.'
    );
  }

  const rawDbPath = process.env.DATABASE_PATH?.trim();
  const dbPath =
    rawDbPath && rawDbPath.length > 0
      ? resolve(rawDbPath)
      : join(process.cwd(), 'data', 'workpulse.db');

  const dir = dirname(dbPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  // libSQL expects a URL; normalize Windows backslashes to forward slashes.
  return { url: `file:${dbPath.replace(/\\/g, '/')}` };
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
export async function insertEmployee(db: Database, input: NewEmployeeInput): Promise<any> {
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

  return db.get('SELECT * FROM employees WHERE employee_code = ?', input.employee_code);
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
async function seedAccount(db: Database, account: SeededAccount): Promise<void> {
  const existing = await db.get<any>(
    'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
    account.email
  );

  const updates: string[] = [];
  const values: any[] = [];

  if (!existing) {
    const passwordHash = await bcrypt.hash(account.password, 12);
    const now = new Date().toISOString();

    await db.run(
      `INSERT INTO users (id, email, password_hash, role, full_name, employee_code, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      randomUUID(),
      account.email.toLowerCase(),
      passwordHash,
      account.role,
      account.fullName,
      account.employeeCode ?? null,
      now,
      now
    );
    await writeSeedHash(db, account.email, passwordHash);
    await ensureSeededEmployeeRecord(db, account);
    console.log(`[Database] Seeded ${account.role} account (${account.email})`);
    return;
  }

  const marker = await readSeedHash(db, account.email);
  let verifiedDefault = false;
  if (existing.password_hash) {
    try {
      verifiedDefault = await bcrypt.compare(account.password, existing.password_hash);
    } catch (cmpErr) {
      console.warn(`[Database] Password compare failed for ${account.email}:`, cmpErr);
    }
  }

  if (!marker) {
    if (verifiedDefault) {
      // Legacy DB already using the documented password: adopt its hash.
      await writeSeedHash(db, account.email, existing.password_hash);
    } else {
      // Stale/legacy hash: repair to the documented default.
      const passwordHash = await bcrypt.hash(account.password, 12);
      updates.push('password_hash = ?');
      values.push(passwordHash);
      await writeSeedHash(db, account.email, passwordHash);
    }
  } else if (existing.password_hash !== marker && verifiedDefault) {
    // Hash drifted but still matches the documented password (e.g. rehash
    // with different rounds) — remember the new hash so we don't loop.
    await writeSeedHash(db, account.email, existing.password_hash);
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

export async function initializeDb(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}

export async function initSchema(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}
