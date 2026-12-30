import 'server-only';
import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import { resolve, join, dirname } from 'path';
import { existsSync, mkdirSync } from 'fs';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { ensureReviewGovernanceSchema } from '@/lib/reviews/schema';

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
type QueryParam = SqlParam | Date | boolean | number;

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
let dbInitLock: Promise<DbAdapter> | null = null;
let seedAccountsLock: Promise<void> | null = null;
let accountsSeeded = false;

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(message);
}

/**
 * Resolve the database connection target.
 *
 * Production (any platform, including Vercel): REQUIRES `TURSO_DATABASE_URL`
 * (libsql://...) and `TURSO_AUTH_TOKEN`. A file-backed SQLite path is NEVER
 * used in production because the filesystem is ephemeral / read-only and
 * employee writes would not persist across cold starts.
 * Local development:   uses a file-backed database at `DATABASE_PATH` (default ./data/workpulse.db).
 */
/** Trim whitespace and strip accidental surrounding quotes from env values. */
function sanitizeEnvValue(value: string | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  let trimmed = value.trim();
  // Strip surrounding matching quotes (single or double) that Vercel may add.
  const quoteMatch = trimmed.match(/^(['"])(.*)\1$/);
  if (quoteMatch) {
    trimmed = quoteMatch[2];
  }
  return trimmed || undefined;
}

function resolveDatabaseTarget(): { url: string; authToken?: string } {
  const isProduction =
    process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const tursoUrl = sanitizeEnvValue(process.env.TURSO_DATABASE_URL);
  const tursoAuthToken = sanitizeEnvValue(process.env.TURSO_AUTH_TOKEN);

  if (tursoUrl) {
    if (isProduction && tursoUrl.toLowerCase().startsWith('file:')) {
      const message =
        'TURSO_DATABASE_URL must not use a file: SQLite path in production.';
      const hint =
        'Set TURSO_DATABASE_URL to your hosted Turso URL (libsql://...) and set TURSO_AUTH_TOKEN in your production environment (https://turso.tech).';
      console.error(`[Database] ${message} ${hint}`);
      throw new Error(`${message} ${hint}`);
    }

    if (
      isProduction &&
      /^(libsql|https|wss):\/\//i.test(tursoUrl) &&
      !tursoAuthToken
    ) {
      console.error(
        '[Database] TURSO_AUTH_TOKEN is unset in production while TURSO_DATABASE_URL points to a remote database. Authenticated Turso connections will fail until TURSO_AUTH_TOKEN is configured.'
      );
    }

    return {
      url: tursoUrl,
      authToken: tursoAuthToken,
    };
  }

  if (isProduction) {
    const missingVars = ['TURSO_DATABASE_URL'];
    if (!tursoAuthToken) missingVars.push('TURSO_AUTH_TOKEN');
    const missing = missingVars.join(', ');
    const hint =
      'Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your production environment (create a free database at https://turso.tech).';
    console.error(
      `[Database] Missing required production environment variable(s): ${missing}. Production must use a hosted Turso database; a file: SQLite path is never used in production because writes do not persist across cold starts. ${hint}`
    );
    throw new Error(
      `Missing required production environment variable(s): ${missing}. ${hint}`
    );
  }

  const bundledDbPath = resolve(join(process.cwd(), 'data', 'workpulse.db'));
  const rawDbPath = process.env.DATABASE_PATH?.trim();
  const targetPath =
    rawDbPath && rawDbPath.length > 0
      ? resolve(rawDbPath)
      : bundledDbPath;

  const dir = dirname(targetPath);
  if (!existsSync(/* turbopackIgnore: true */ dir)) mkdirSync(/* turbopackIgnore: true */ dir, { recursive: true });

  // libSQL expects a URL; normalize Windows backslashes to forward slashes.
  return { url: `file:${targetPath.replace(/\\/g, '/')}` };
}

export function isTursoAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const message = err.message || '';
  const code = 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
  const status = 'status' in err ? Number((err as { status?: unknown }).status) : NaN;
  const causeMsg = err.cause instanceof Error ? err.cause.message : String(err.cause ?? '');
  return (
    status === 401 ||
    /HTTP status 401|\b401\b|unauthorized|invalid.*token/i.test(
      `${message} ${code} ${causeMsg}`
    )
  );
}

export async function getDb(): Promise<DbAdapter> {
  if (dbInstance) return dbInstance;

  // Serialise database initialization across concurrent requests within a
  // serverless instance so only one caller runs schema migration + seeding at
  // a time. On failure the lock is cleared so a subsequent call can retry.
  const initLock = dbInitLock ?? (dbInitLock = (async () => {
    const { url, authToken } = resolveDatabaseTarget();
    const client = createClient(authToken ? { url, authToken } : { url });
    const db = new DbAdapter(client);

    // SQLite-dialect setup (supported by libSQL / Turso)
    await db.run('PRAGMA foreign_keys = ON');

    // Auto-migrate schema (CREATE TABLE IF NOT EXISTS). Idempotent — safe to
    // run on every cold start; concurrent instances are handled safely.
    await autoMigrateSchema(db);

    // Seed/reconcile demo data. This is a convenience, never a hard
    // dependency: a seeding problem must not take the whole workspace down
    // (for example when a Turso cold start is slow or the disk is read-only).
    // All seeders are idempotent (check-before-insert / INSERT OR IGNORE).
    try {
      // Seeding order matters: sample employees are inserted before the
      // canonical accounts so the demo roster is never skipped just because
      // the seeded manager employee records already exist.
      await ensureSampleData(db);
      await ensureSeededAccountsOnce(db);
      await ensureAttendanceSampleData(db);
    } catch (seedErr) {
      console.error('[Database] Seeding skipped (continuing with existing data):', seedErr);
    }

    dbInstance = db;
    return db;
  })());

  try {
    const initialized = await initLock;
    dbInstance = initialized;
    return initialized;
  } catch (err) {
    dbInitLock = null;
    if (isTursoAuthError(err)) {
      console.error(
        '[Database] Turso authentication failed (HTTP 401). TURSO_AUTH_TOKEN is likely invalid, expired, or mismatched with TURSO_DATABASE_URL. Verify both values in your Vercel environment variables (do not print the token itself).'
      );
    }
    console.error('[Database] Failed to connect or initialize database:', err);
    throw err;
  }
}

export async function autoMigrateSchema(db: Database): Promise<void> {
  // 1. Ensure users table exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('super_admin', 'admin', 'hr', 'manager', 'employee')),
      full_name TEXT NOT NULL,
      employee_code TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      password_changed_at TEXT,
      manager_user_id TEXT,
      department TEXT,
      mfa_enabled INTEGER NOT NULL DEFAULT 0,
      deactivated_at TEXT,
      last_login_at TEXT,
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
    if (!colNames.has('manager_user_id')) {
      await db.run('ALTER TABLE users ADD COLUMN manager_user_id TEXT');
    }
    if (!colNames.has('department')) {
      await db.run('ALTER TABLE users ADD COLUMN department TEXT');
    }
    if (!colNames.has('mfa_enabled')) {
      await db.run('ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0');
    }
    if (!colNames.has('deactivated_at')) {
      await db.run('ALTER TABLE users ADD COLUMN deactivated_at TEXT');
    }
    if (!colNames.has('last_login_at')) {
      await db.run('ALTER TABLE users ADD COLUMN last_login_at TEXT');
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

  // 1b. SQLite cannot alter a CHECK constraint. Rebuild the users table when
  //     an older deployment still lacks newer roles (manager, super_admin) or
  //     the IT-admin org columns.
  try {
    const usersDefinition = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
    );
    const definition = usersDefinition?.sql ?? '';
    const needsRoleRebuild =
      Boolean(definition) && (!definition.includes("'manager'") || !definition.includes("'super_admin'"));
    const needsColumnRebuild =
      Boolean(definition) &&
      (!definition.includes('manager_user_id') || !definition.includes('deactivated_at'));

    if (needsRoleRebuild || needsColumnRebuild) {
      const info = await db.all<{ name: string }[]>('PRAGMA table_info(users)');
      const existing = new Set(info.map((column) => column.name));
      const targetColumns = [
        'id',
        'email',
        'password_hash',
        'role',
        'full_name',
        'employee_code',
        'is_active',
        'password_changed_at',
        'manager_user_id',
        'department',
        'mfa_enabled',
        'deactivated_at',
        'last_login_at',
        'created_at',
        'updated_at',
      ];
      const available = targetColumns.filter((column) => existing.has(column));
      const columnList = available.map((column) => `"${column}"`).join(', ');

      await db.run('PRAGMA foreign_keys = OFF');
      await db.run('DROP TABLE IF EXISTS users_role_migration');
      await db.run(`
        CREATE TABLE users_role_migration (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('super_admin', 'admin', 'hr', 'manager', 'employee')),
          full_name TEXT NOT NULL,
          employee_code TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          password_changed_at TEXT,
          manager_user_id TEXT,
          department TEXT,
          mfa_enabled INTEGER NOT NULL DEFAULT 0,
          deactivated_at TEXT,
          last_login_at TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await db.run(
        `INSERT INTO users_role_migration (${columnList}) SELECT ${columnList} FROM users`
      );
      await db.run('DROP TABLE users');
      await db.run('ALTER TABLE users_role_migration RENAME TO users');
      await db.run('PRAGMA foreign_keys = ON');
      console.log('[Database] Rebuilt users table for super_admin/manager roles and org columns');
    }
  } catch (roleMigErr) {
    console.error('[Database] users role migration notice:', roleMigErr);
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

  // 7 & 8. Attendance + leave requests. Kept in a dedicated helper so the
  // attendance API can repair the schema on demand if a deployment starts
  // against a partially migrated database.
  try {
    await ensureAttendanceTables(db);
  } catch (attendanceMigErr) {
    console.error('[Database] Attendance schema migration failed:', attendanceMigErr);
  }

  // 9. Department task assignments. Same repair-on-demand pattern: the tasks
  // API also calls ensureTasksTable so a fresh Turso database is usable on
  // the first request even if startup migration was interrupted.
  try {
    await ensureTasksTable(db);
  } catch (tasksMigErr) {
    console.error('[Database] Tasks schema migration failed:', tasksMigErr);
  }

  try {
    await ensureSystemTables(db);
  } catch (systemMigErr) {
    console.error('[Database] System tables migration failed:', systemMigErr);
  }

  try {
    await ensureRecruitmentTables(db);
  } catch (recruitmentMigErr) {
    console.error('[Database] Recruitment schema migration failed:', recruitmentMigErr);
  }

  // 10. Review-cycle governance (templates, participants, entries, audits).
  try {
    await ensureReviewGovernanceSchema(db);
  } catch (reviewMigErr) {
    console.error('[Database] Review governance schema migration failed:', reviewMigErr);
  }

  // 11. Seed default review scores (idempotent: only sets where admin_score IS NULL).
  try {
    await seedDefaultReviewScores(db);
  } catch (seedMigErr) {
    console.error('[Database] Default review score seeding failed:', seedMigErr);
  }

  // 12. Inbound task notifications table (task assignment alerts).
  try {
    await ensureNotificationsTable(db);
  } catch (notifMigErr) {
    console.error('[Database] Notifications schema migration failed:', notifMigErr);
  }

  await migrateEmployeeRoster(db);
}

/**
 * Create (or repair) the inbound task notifications table.
 * Safe to call repeatedly (`IF NOT EXISTS` + column repair).
 */
export async function ensureNotificationsTable(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS task_notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'task_assigned',
      task_id TEXT,
      task_title TEXT,
      recipient_user_id TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      sender_user_id TEXT,
      sender_name TEXT,
      message TEXT NOT NULL,
      link TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      read_at TEXT
    )
  `);

  await ensureColumns(db, 'task_notifications', {
    id: 'TEXT',
    type: "TEXT DEFAULT 'task_assigned'",
    task_id: 'TEXT',
    task_title: 'TEXT',
    recipient_user_id: 'TEXT',
    recipient_role: 'TEXT',
    sender_user_id: 'TEXT',
    sender_name: 'TEXT',
    message: 'TEXT',
    link: 'TEXT',
    is_read: "INTEGER DEFAULT 0",
    created_at: 'TEXT',
    read_at: 'TEXT',
  });

  const indexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_task_notifications_recipient ON task_notifications(recipient_user_id)',
    'CREATE INDEX IF NOT EXISTS idx_task_notifications_recipient_unread ON task_notifications(recipient_user_id, is_read)',
    'CREATE INDEX IF NOT EXISTS idx_task_notifications_created_at ON task_notifications(created_at DESC)',
  ];
  for (const statement of indexStatements) {
    try {
      await db.run(statement);
    } catch (indexErr) {
      console.error('[Database] Notification index notice:', indexErr);
    }
  }
}

/**
 * Seed default review scores (65-95) for every participant who doesn't
 * already have an admin_score. Idempotent: only sets where admin_score IS NULL,
 * so scores saved by an Admin are never overwritten.
 */
async function seedDefaultReviewScores(db: Database): Promise<void> {
  await db.run(
    `UPDATE review_participants 
     SET admin_score = (ABS(RANDOM()) % 31 + 65),
         updated_at = CURRENT_TIMESTAMP
     WHERE admin_score IS NULL`
  );
}

const EMPLOYEE_ROSTER_TARGET = 300;
const EMPLOYEE_ROSTER_LIMIT = 399;
const EMPLOYEE_ROSTER_MIGRATION = 'employee-roster-v1';

async function migrateEmployeeRoster(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS workpulse_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const migration = await db.get<{ migration_key: string }>(
    'SELECT migration_key FROM workpulse_migrations WHERE migration_key = ?',
    EMPLOYEE_ROSTER_MIGRATION
  );
  if (migration) return;

  await db.transaction(async (tx) => {
    const appliedInTx = await tx.get<{ migration_key: string }>(
      'SELECT migration_key FROM workpulse_migrations WHERE migration_key = ?',
      EMPLOYEE_ROSTER_MIGRATION
    );
    if (appliedInTx) return;

    const employeeRows = await tx.all<Record<string, unknown>[]>(
      'SELECT * FROM employees'
    );
    const orderedRows = employeeRows
      .filter((row) => String(row.employee_id ?? '').trim() && String(row.employee_code ?? '').trim() && String(row.employee_name ?? '').trim())
      .sort((left, right) => {
        const leftCode = String(left.employee_code ?? '');
        const rightCode = String(right.employee_code ?? '');
        const leftPriority = leftCode === 'WP-DEMO-001' ? 0 : leftCode.startsWith('WP-') ? 1 : 2;
        const rightPriority = rightCode === 'WP-DEMO-001' ? 0 : rightCode.startsWith('WP-') ? 1 : 2;
        return leftPriority - rightPriority || leftCode.localeCompare(rightCode, 'en', { numeric: true });
      });

    const managerNames = new Set([
      SEEDED_ACCOUNTS.employee.fullName.toLocaleLowerCase(),
      ...SEEDED_MANAGER_ACCOUNTS.map((account) => account.fullName.toLocaleLowerCase()),
    ]);
    const employeeIds = new Set<string>();
    const employeeCodes = new Set<string>();
    const employeeNames = new Set<string>();
    const employeeEmails = new Set<string>();
    const retainedIds: string[] = [];

    for (const row of orderedRows) {
      if (retainedIds.length >= EMPLOYEE_ROSTER_TARGET) break;
      const id = String(row.employee_id).trim();
      const code = String(row.employee_code).trim();
      const name = String(row.employee_name).trim();
      const email = String(row.email ?? '').trim();
      const normalizedId = id.toLocaleLowerCase();
      const normalizedCode = code.toLocaleLowerCase();
      const normalizedName = name.normalize('NFKC').toLocaleLowerCase();
      const normalizedEmail = email.toLocaleLowerCase();
      const isSeedAccount = SEEDED_ACCOUNTS.employee.employeeCode === code ||
        SEEDED_MANAGER_ACCOUNTS.some((account) => account.employeeCode === code);

      if (
        employeeIds.has(normalizedId) ||
        employeeCodes.has(normalizedCode) ||
        employeeNames.has(normalizedName) ||
        (normalizedEmail && employeeEmails.has(normalizedEmail)) ||
        (managerNames.has(normalizedName) && !isSeedAccount)
      ) {
        continue;
      }

      employeeIds.add(normalizedId);
      employeeCodes.add(normalizedCode);
      employeeNames.add(normalizedName);
      if (normalizedEmail) employeeEmails.add(normalizedEmail);
      retainedIds.push(id);
    }

    if (retainedIds.length) {
      const placeholders = retainedIds.map(() => '?').join(', ');
      const columns = await tx.all<{ name: string }[]>('PRAGMA table_info(employees)');
      const columnNames = new Set(columns.map((column) => column.name));
      const designationFallback = columnNames.has('designation')
        ? "NULLIF(TRIM(designation), ''), "
        : '';
      const joiningDateFallback = columnNames.has('joining_date')
        ? 'WHEN date(joining_date) IS NOT NULL THEN date(joining_date) '
        : '';
      const hireDateExpression = `CASE
        WHEN date(hire_date) IS NOT NULL THEN date(hire_date)
        ${joiningDateFallback}
        ELSE date('now', printf('-%d years', CASE
          WHEN experience_years >= 1 AND experience_years <= 20 THEN CAST(experience_years AS INTEGER)
          ELSE 3
        END))
      END`;

      await tx.run(
        `UPDATE employees
            SET employee_name = TRIM(employee_name),
                employee_code = TRIM(employee_code),
                department = COALESCE(NULLIF(TRIM(department), ''), 'Operations'),
                job_title = COALESCE(NULLIF(TRIM(job_title), ''), ${designationFallback}
                  CASE lower(trim(COALESCE(department, '')))
                    WHEN 'engineering' THEN 'Software Engineer'
                    WHEN 'product management' THEN 'Product Manager'
                    WHEN 'finance' THEN 'Financial Analyst'
                    WHEN 'operations' THEN 'Operations Analyst'
                    WHEN 'customer support' THEN 'Customer Support Specialist'
                    WHEN 'human resources' THEN 'People Operations Specialist'
                    WHEN 'marketing' THEN 'Marketing Specialist'
                    WHEN 'sales' THEN 'Sales Representative'
                    ELSE 'Team Member'
                  END),
                email = COALESCE(NULLIF(TRIM(email), ''),
                  lower(replace(trim(employee_name), ' ', '-')) || '.' ||
                  lower(replace(trim(employee_code), '-', '')) || '@workpulse.example'),
                hire_date = ${hireDateExpression},
                status = CASE
                  WHEN status IN ('Active', 'On leave', 'Inactive') THEN status
                  ELSE 'Active'
                END
          WHERE employee_id IN (${placeholders})`,
        ...retainedIds
      );

      const compatibilityUpdates: string[] = [];
      if (columnNames.has('designation')) compatibilityUpdates.push('designation = job_title');
      if (columnNames.has('joining_date')) compatibilityUpdates.push('joining_date = hire_date');
      if (columnNames.has('data_origin')) compatibilityUpdates.push("data_origin = 'demo'");
      if (compatibilityUpdates.length) {
        await tx.run(
          `UPDATE employees SET ${compatibilityUpdates.join(', ')} WHERE employee_id IN (${placeholders})`,
          ...retainedIds
        );
      }
    } else if (employeeRows.length) {
      // No valid rows to retain; leave the table as-is rather than deleting
      // user-added employees. Seeding will add sample rows idempotently.
    }

    await tx.run(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_code_normalized ON employees(lower(trim(employee_code)))'
    );
    await tx.run(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_name_normalized ON employees(lower(trim(employee_name)))'
    );
    await tx.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_email_normalized
      ON employees(lower(trim(email)))
      WHERE email IS NOT NULL AND trim(email) <> ''
    `);
    await tx.run(`
      CREATE TRIGGER IF NOT EXISTS enforce_employee_roster_limit
      BEFORE INSERT ON employees
      WHEN (SELECT COUNT(*) FROM employees) >= ${EMPLOYEE_ROSTER_LIMIT}
      BEGIN
        SELECT RAISE(ABORT, 'Employee roster limit of ${EMPLOYEE_ROSTER_LIMIT} reached');
      END
    `);
    await tx.run(
      'INSERT OR IGNORE INTO workpulse_migrations (migration_key) VALUES (?)',
      EMPLOYEE_ROSTER_MIGRATION
    );
  });
}

/**
 * Create (or repair) the tables the attendance module depends on.
 *
 * Safe to call repeatedly: every statement is `IF NOT EXISTS`, and missing
 * columns are added with `ALTER TABLE`. The attendance read paths call this
 * once per server process so a fresh deployment or a partially migrated Turso
 * database never turns into a 500 for the tracker.
 */
export async function ensureAttendanceTables(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS attendance (
      attendance_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      employee_id TEXT,
      employee_code TEXT,
      employee_name TEXT NOT NULL,
      department TEXT,
      work_date TEXT NOT NULL,
      check_in_at TEXT NOT NULL,
      check_in_time TEXT NOT NULL,
      check_out_at TEXT,
      check_out_time TEXT,
      working_hours REAL,
      shift_flag TEXT,
      status TEXT NOT NULL DEFAULT 'Present' CHECK (status IN ('Present', 'Late', 'Absent', 'On Leave')),
      verification_method TEXT NOT NULL DEFAULT 'face-cam',
      face_confidence REAL,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, work_date)
    )
  `);
  await db.run(`
    CREATE TABLE IF NOT EXISTS leave_requests (
      leave_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      employee_id TEXT,
      employee_code TEXT,
      employee_name TEXT NOT NULL,
      department TEXT,
      leave_type TEXT NOT NULL CHECK (leave_type IN ('Annual', 'Sick', 'Casual', 'Unpaid', 'Parental', 'Bereavement')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      days INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')),
      reviewed_by TEXT,
      reviewed_by_name TEXT,
      reviewer_note TEXT,
      reviewed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Repair column drift from earlier experiments or partial migrations.
  await ensureColumns(db, 'attendance', {
    user_id: 'TEXT',
    employee_id: 'TEXT',
    employee_code: 'TEXT',
    employee_name: 'TEXT',
    department: 'TEXT',
    work_date: 'TEXT',
    check_in_at: 'TEXT',
    check_in_time: 'TEXT',
    check_out_at: 'TEXT',
    check_out_time: 'TEXT',
    working_hours: 'REAL',
    shift_flag: 'TEXT',
    status: "TEXT DEFAULT 'Present'",
    verification_method: "TEXT DEFAULT 'face-cam'",
    face_confidence: 'REAL',
    notes: 'TEXT',
    created_at: 'TEXT',
    updated_at: 'TEXT',
  });
  await ensureColumns(db, 'leave_requests', {
    user_id: 'TEXT',
    employee_id: 'TEXT',
    employee_code: 'TEXT',
    employee_name: 'TEXT',
    department: 'TEXT',
    leave_type: 'TEXT',
    start_date: 'TEXT',
    end_date: 'TEXT',
    days: 'INTEGER DEFAULT 1',
    reason: 'TEXT',
    status: "TEXT DEFAULT 'Pending'",
    reviewed_by: 'TEXT',
    reviewed_by_name: 'TEXT',
    reviewer_note: 'TEXT',
    reviewed_at: 'TEXT',
    created_at: 'TEXT',
    updated_at: 'TEXT',
  });

  const indexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_attendance_work_date ON attendance(work_date)',
    'CREATE INDEX IF NOT EXISTS idx_attendance_employee_id ON attendance(employee_id)',
    'CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance(user_id, work_date)',
    'CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests(status)',
    'CREATE INDEX IF NOT EXISTS idx_leave_requests_user_id ON leave_requests(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_leave_requests_dates ON leave_requests(start_date, end_date)',
  ];
  for (const statement of indexStatements) {
    try {
      await db.run(statement);
    } catch (indexErr) {
      // A pre-existing table with slightly different columns may reject an
      // index. The tables themselves are still usable, so keep going.
      console.error('[Database] Attendance index notice:', indexErr);
    }
  }
}

/**
 * Create (or repair) the table the department tasks module depends on.
 *
 * Safe to call repeatedly (`IF NOT EXISTS` + column repair). Called from
 * startup migration and again from the tasks API so a fresh deployment or a
 * partially migrated Turso database never turns task operations into a 500.
 */
export async function ensureTasksTable(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      department TEXT NOT NULL,
      assigned_to_user_id TEXT NOT NULL,
      assigned_by_manager_id TEXT NOT NULL,
      due_date TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
      employee_note TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await ensureColumns(db, 'tasks', {
    title: 'TEXT',
    description: 'TEXT',
    department: 'TEXT',
    assigned_to_user_id: 'TEXT',
    assigned_to_employee_id: 'TEXT',
    assigned_to_email: 'TEXT',
    assigned_to_name: 'TEXT',
    assigned_by_manager_id: 'TEXT',
    due_date: 'TEXT',
    priority: "TEXT DEFAULT 'medium'",
    status: "TEXT DEFAULT 'pending'",
    employee_note: 'TEXT',
    completed_at: 'TEXT',
    created_at: 'TEXT',
    updated_at: 'TEXT',
  });

  const indexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to_user_id)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to_employee ON tasks(assigned_to_employee_id)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to_email ON tasks(assigned_to_email)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_assigned_by ON tasks(assigned_by_manager_id)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date)',
  ];
  for (const statement of indexStatements) {
    try {
      await db.run(statement);
    } catch (indexErr) {
      console.error('[Database] Tasks index notice:', indexErr);
    }
  }
}

/**
 * System-admin tables: immutable-ish audit trail + system/integration/security
 * configuration. Safe to call repeatedly.
 */

export async function ensureRecruitmentTables(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS job_applications (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      preferred_department TEXT NOT NULL,
      preferred_role TEXT NOT NULL,
      qualification TEXT,
      graduation_year TEXT,
      skills TEXT,
      portfolio_url TEXT,
      cover_note TEXT,
      cv_file_name TEXT,
      cv_file_data TEXT,
      cv_mime_type TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'shortlisted', 'interview_scheduled', 'selected', 'rejected')),
      hr_notes TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.run(`
    CREATE TABLE IF NOT EXISTS interviews (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL,
      candidate_name TEXT NOT NULL,
      candidate_email TEXT NOT NULL,
      role TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'google_meet' CHECK (mode IN ('google_meet', 'online', 'in_office')),
      meeting_link TEXT,
      location TEXT,
      interviewer_name TEXT,
      interviewer_email TEXT,
      round TEXT NOT NULL DEFAULT 'hr_screening' CHECK (round IN ('hr_screening', 'technical', 'final')),
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
      outcome TEXT NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'selected', 'hold', 'rejected')),
      feedback TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_job_applications_status ON job_applications(status)',
    'CREATE INDEX IF NOT EXISTS idx_job_applications_created_at ON job_applications(created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_interviews_application_id ON interviews(application_id)',
    'CREATE INDEX IF NOT EXISTS idx_interviews_scheduled_at ON interviews(scheduled_at)',
  ];
  for (const statement of indexes) {
    try { await db.run(statement); } catch (e) { console.error('[Database] Recruitment index notice:', e); }
  }
}
export async function ensureSystemTables(db: Database): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_email TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      summary TEXT NOT NULL,
      metadata_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const auditIndexes = [
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id)',
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action)',
  ];
  for (const statement of auditIndexes) {
    try {
      await db.run(statement);
    } catch (indexErr) {
      console.error('[Database] Audit log index notice:', indexErr);
    }
  }

  await db.run(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

async function ensureColumns(
  db: Database,
  table: 'attendance' | 'leave_requests' | 'tasks' | 'task_notifications',
  columns: Record<string, string>
): Promise<void> {
  try {
    const info = await db.all<{ name: string }[]>(`PRAGMA table_info(${table})`);
    const existing = new Set(info.map((column) => column.name));
    for (const [name, definition] of Object.entries(columns)) {
      if (!existing.has(name)) {
        await db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
        console.log(`[Database] Added missing ${table}.${name} column`);
      }
    }
  } catch (columnErr) {
    console.error(`[Database] Could not verify ${table} columns:`, columnErr);
  }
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
 * schemas (INTEGER AUTOINCREMENT id).
 *
 * IMPORTANT: do NOT use INSERT OR IGNORE here — it silently swallows constraint
 * and schema errors and makes the caller believe a row was saved when it wasn't.
 */
export async function insertEmployee(
  db: Database,
  input: NewEmployeeInput
): Promise<Record<string, InValue>> {
  const employeeCode = input.employee_code.trim();
  const employeeName = input.employee_name.trim();
  const department = input.department.trim();
  if (!employeeCode || !employeeName || !department) {
    throw new Error('Employee ID, name, and department are required');
  }

  const existingCode = await db.get<Record<string, InValue>>(
    'SELECT * FROM employees WHERE lower(trim(employee_code)) = lower(trim(?)) LIMIT 1',
    employeeCode
  );
  if (existingCode) return existingCode;

  const jobTitle = input.job_title?.trim() || 'Team Member';
  const email = input.email?.trim() ||
    `${employeeName.toLowerCase().replace(/[^a-z0-9]+/g, '.')}.${employeeCode.toLowerCase().replace(/[^a-z0-9]+/g, '')}@workpulse.example`;
  const hireDate = input.hire_date?.trim() || new Date().toISOString().slice(0, 10);
  const status = input.status?.trim() || 'Active';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('A valid work email is required');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate) || Number.isNaN(Date.parse(`${hireDate}T00:00:00Z`))) {
    throw new Error('A valid employee start date is required');
  }
  if (!['Active', 'On leave', 'Inactive'].includes(status)) {
    throw new Error('Choose a valid employee status');
  }

  const duplicate = await db.get<{ employee_id: string }>(
    `SELECT employee_id FROM employees
      WHERE lower(trim(employee_name)) = lower(trim(?))
         OR lower(trim(COALESCE(email, ''))) = lower(trim(?))
      LIMIT 1`,
    employeeName,
    email
  );
  if (duplicate) {
    throw new Error('An employee with that name or email already exists');
  }

  const roster = await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM employees');
  if (Number(roster?.count ?? 0) >= EMPLOYEE_ROSTER_LIMIT) {
    throw new Error(`Employee roster limit of ${EMPLOYEE_ROSTER_LIMIT} reached`);
  }

  const columns = await db.all<{ name: string; type: string; notnull: number; dflt_value: unknown }[]>(
    'PRAGMA table_info(employees)'
  );
  const columnNames = new Set(columns.map((column) => column.name));
  const idColumn = columns.find((column) => column.name === 'employee_id');
  const isIntegerId = /INT/i.test(idColumn?.type ?? '');
  const now = new Date().toISOString();

  const values = [
    employeeCode,
    employeeName,
    department,
    jobTitle,
    // Legacy schemas declare this NOT NULL without a default.
    0,
    status,
    email,
    hireDate,
    now,
  ];

  if (isIntegerId) {
    await db.run(
      `INSERT INTO employees
         (employee_code, employee_name, department, job_title, experience_years, status, email, hire_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...values
    );
  } else {
    if (!columnNames.has('employee_id')) {
      throw new Error('Employees table is missing employee_id column');
    }
    await db.run(
      `INSERT INTO employees
         (employee_id, employee_code, employee_name, department, job_title, experience_years, status, email, hire_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      ...values
    );
  }

  const inserted = await db.get<Record<string, InValue>>(
    'SELECT * FROM employees WHERE lower(trim(employee_code)) = lower(trim(?))',
    employeeCode
  );
  if (!inserted) {
    throw new Error(`Employee insert did not persist for code ${employeeCode}`);
  }
  return inserted;
}

export interface SeededAccount {
  email: string;
  password: string;
  role: 'admin' | 'hr' | 'manager' | 'employee';
  fullName: string;
  /** Links the user to an employee record for scoped data access. */
  employeeCode?: string;
  department?: string;
  jobTitle?: string;
}

/**
 * Canonical demo accounts. These are documented in DEPLOYMENT.md and seeded
 * automatically so the workspace is usable immediately. The sign-in screen no
 * longer exposes quick-fill buttons; use the credentials from the docs.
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

/**
 * One department manager per seeded department. Each manager gets a linked
 * employee record, and `ensureDepartmentReporting` points the rest of the
 * department at that record so the manager dashboard has a clear team scope.
 */
export const SEEDED_MANAGER_PASSWORD = 'Manager@WorkPulse2024';

export const SEEDED_MANAGER_ACCOUNTS: SeededAccount[] = [
  {
    email: 'manager.engineering@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Morgan Ellis',
    employeeCode: 'WP-MGR-001',
    department: 'Engineering',
    jobTitle: 'Engineering Manager',
  },
  {
    email: 'manager.marketing@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Priya Nair',
    employeeCode: 'WP-MGR-002',
    department: 'Marketing',
    jobTitle: 'Marketing Manager',
  },
  {
    email: 'manager.sales@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Daniel Cole',
    employeeCode: 'WP-MGR-003',
    department: 'Sales',
    jobTitle: 'Sales Manager',
  },
  {
    email: 'manager.hr@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Grace Kim',
    employeeCode: 'WP-MGR-004',
    department: 'Human Resources',
    jobTitle: 'People Manager',
  },
  {
    email: 'manager.product@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Owen Parker',
    employeeCode: 'WP-MGR-005',
    department: 'Product Management',
    jobTitle: 'Product Manager',
  },
  {
    email: 'manager.finance@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Rachel Green',
    employeeCode: 'WP-MGR-006',
    department: 'Finance',
    jobTitle: 'Finance Manager',
  },
  {
    email: 'manager.customer-success@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Isaac Reed',
    employeeCode: 'WP-MGR-007',
    department: 'Customer Support',
    jobTitle: 'Customer Support Manager',
  },
  {
    email: 'manager.operations@workpulse.local',
    password: SEEDED_MANAGER_PASSWORD,
    role: 'manager',
    fullName: 'Nora Bennett',
    employeeCode: 'WP-MGR-008',
    department: 'Operations',
    jobTitle: 'Operations Manager',
  },
];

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

  const department = account.department ?? 'General';
  const jobTitle = account.jobTitle ?? 'Team Member';

  const existing = await db.get<{ department: string | null; job_title: string | null }>(
    'SELECT department, job_title FROM employees WHERE employee_code = ?',
    account.employeeCode
  );

  if (!existing) {
    try {
      await insertEmployee(db, {
        employee_code: account.employeeCode,
        employee_name: account.fullName,
        department,
        job_title: jobTitle,
        status: 'Active',
        email: account.email,
      });
    } catch (insertErr) {
      if (!isUniqueConstraintError(insertErr)) throw insertErr;
    }
    return;
  }

  // Reconcile seed-owned fields so renamed seed data (for example a manager
  // moved from "HR" to "Human Resources") is applied to existing databases.
  // An administrator's employee code link on the user row is never touched.
  if (
    (account.department && existing.department !== account.department) ||
    (account.jobTitle && existing.job_title !== account.jobTitle)
  ) {
    await db.run(
      'UPDATE employees SET department = ?, job_title = ? WHERE employee_code = ?',
      department,
      jobTitle,
      account.employeeCode
    );
    console.log(`[Database] Reconciled seeded employee record (${account.employeeCode})`);
  }
}

/**
 * Idempotently create or reconcile one canonical account.
 *
 * Password strategy:
 *  - New account: hash and store the documented default, remember that hash.
 *  - Existing account with no seed marker (legacy DB): verify the stored hash
 *    against the default. If it differs, repair it â€” this fixes the stale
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

    try {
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
    } catch (insertErr) {
      if (!isUniqueConstraintError(insertErr)) throw insertErr;
      // Another concurrent serverless instance inserted this account first.
      await ensureSeededEmployeeRecord(db, account);
      return;
    }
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
    // with different rounds) â€” remember the new hash so we don't loop.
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
 * Run canonical account seeding once per serverless instance, gated behind an
 * in-memory flag and single-flight lock. If seeding fails transiently, the
 * flag stays false so a later request can retry.
 */
export async function ensureSeededAccountsOnce(db: Database): Promise<void> {
  if (accountsSeeded) return;
  await ensureSeededAccounts(db);
}

/**
 * Seed/reconcile every canonical account. Idempotent and safe under concurrent
 * serverless cold starts.
 */
export async function ensureSeededAccounts(db: Database): Promise<void> {
  if (seedAccountsLock) return seedAccountsLock;

  seedAccountsLock = (async () => {
    // Set SEED_DEFAULT_ADMIN=false when you want the very first visitor to claim
    // the workspace through /auth/sign-up instead of using the documented admin.
    if (process.env.SEED_DEFAULT_ADMIN !== 'false') {
      await seedAccount(db, SEEDED_ACCOUNTS.admin);
    }

    if (process.env.SEED_DEMO_ACCOUNTS !== 'false') {
      for (const account of [SEEDED_ACCOUNTS.hr, SEEDED_ACCOUNTS.employee]) {
        try {
          await seedAccount(db, account);
        } catch (seedErr) {
          // Demo accounts are a convenience; never block startup on one of them.
          console.error(`[Database] Error seeding demo account ${account.email}:`, seedErr);
        }
      }

      for (const account of SEEDED_MANAGER_ACCOUNTS) {
        try {
          await seedAccount(db, account);
        } catch (seedErr) {
          console.error(`[Database] Error seeding manager account ${account.email}:`, seedErr);
        }
      }

      try {
        await ensureDepartmentReporting(db);
      } catch (reportErr) {
        console.error('[Database] Error linking department managers:', reportErr);
      }
    }

    accountsSeeded = true;
  })();

  try {
    await seedAccountsLock;
  } finally {
    seedAccountsLock = null;
  }
}

/**
 * Point each seeded employee at the manager for their department. Only empty
 * links are filled, so an administrator's manual reassignment is preserved.
 */
export async function ensureDepartmentReporting(db: Database): Promise<void> {
  const managers = await db.all<{ employee_id: string; department: string }[]>(
    `SELECT employee_id, department FROM employees
      WHERE employee_code IN (${SEEDED_MANAGER_ACCOUNTS.map(() => '?').join(', ')})`,
    ...SEEDED_MANAGER_ACCOUNTS.map((account) => account.employeeCode ?? '')
  );

  for (const manager of managers) {
    if (!manager.employee_id || !manager.department) continue;
    await db.run(
      `UPDATE employees
          SET manager_employee_id = ?
        WHERE department = ?
          AND employee_id != ?
          AND (manager_employee_id IS NULL OR manager_employee_id = '')`,
      manager.employee_id,
      manager.department,
      manager.employee_id
    );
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

type SampleEmployee = NewEmployeeInput & { experience_years: number };

function createSampleEmployeeRoster(): SampleEmployee[] {
  const firstNames = [
    'Aaron', 'Aisha', 'Alex', 'Amara', 'Arjun', 'Avery', 'Carlos', 'Chloe', 'Devon', 'Elena',
    'Farah', 'Felix', 'Hana', 'Isabel', 'Jamal', 'Jia', 'Jordan', 'Kofi', 'Leah', 'Maya',
    'Naomi', 'Omar', 'Rafael', 'Sofia', 'Talia', 'Theo', 'Yara', 'Zane', 'Nina', 'Samir',
  ];
  const lastNames = [
    'Adams', 'Bennett', 'Chen', 'Cooper', 'Davis', 'Flores', 'Garcia', 'Hall', 'Ibrahim', 'Johnson',
    'Khan', 'Lopez',
  ];
  const departmentRanges = [
    { start: 0, end: 100, department: 'Engineering', titles: ['Software Engineer', 'Senior Software Engineer', 'QA Engineer', 'DevOps Engineer', 'Data Engineer'] },
    { start: 100, end: 150, department: 'Product Management', titles: ['Product Manager', 'Product Analyst', 'UX Researcher', 'Product Operations Manager'] },
    { start: 150, end: 190, department: 'Finance', titles: ['Financial Analyst', 'Accountant', 'Finance Manager', 'Payroll Specialist'] },
    { start: 190, end: 240, department: 'Operations', titles: ['Operations Analyst', 'Operations Coordinator', 'Business Operations Manager'] },
    { start: 240, end: 300, department: 'Customer Support', titles: ['Customer Support Specialist', 'Customer Success Manager', 'Support Operations Analyst'] },
  ];
  const reservedNames = new Set([
    SEEDED_ACCOUNTS.employee.fullName.toLocaleLowerCase(),
    ...SEEDED_MANAGER_ACCOUNTS.map((account) => account.fullName.toLocaleLowerCase()),
  ]);
  const currentYear = new Date().getFullYear();
  const employees: SampleEmployee[] = [];

  for (let nameIndex = 0; employees.length < EMPLOYEE_ROSTER_TARGET; nameIndex += 1) {
    const fullName = `${firstNames[nameIndex % firstNames.length]} ${lastNames[Math.floor(nameIndex / firstNames.length)]}`;
    if (reservedNames.has(fullName.toLocaleLowerCase())) continue;

    const index = employees.length;
    const group = departmentRanges.find((range) => index >= range.start && index < range.end);
    if (!group) break;
    const hireYear = Math.min(currentYear - 1, 2018 + (index % 8));
    const month = (index % 12) + 1;
    const day = (index % 27) + 1;
    const employeeNumber = 1001 + index;
    const emailName = fullName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');

    employees.push({
      employee_code: `WP-${employeeNumber}`,
      employee_name: fullName,
      department: group.department,
      job_title: group.titles[index % group.titles.length],
      experience_years: Math.max(0.5, currentYear - hireYear - (index % 9) / 10),
      status: index % 29 === 0 ? 'On leave' : index % 41 === 0 ? 'Inactive' : 'Active',
      email: `${emailName}.${employeeNumber}@workpulse.example`,
      hire_date: `${hireYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    });
  }

  if (employees.length !== EMPLOYEE_ROSTER_TARGET) {
    throw new Error(`Could not generate ${EMPLOYEE_ROSTER_TARGET} unique sample employees`);
  }
  return employees;
}

async function seedSampleEmployeeRoster(db: Database): Promise<void> {
  const countRow = await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM employees');
  const existingCount = Number(countRow?.count ?? 0);
  if (existingCount >= EMPLOYEE_ROSTER_TARGET) return;

  const existingRows = await db.all<{ employee_code: string; employee_name: string; email: string | null }[]>(
    'SELECT employee_code, employee_name, email FROM employees'
  );
  const usedCodes = new Set(existingRows.map((row) => row.employee_code.trim().toLocaleLowerCase()));
  const usedNames = new Set(existingRows.map((row) => row.employee_name.trim().normalize('NFKC').toLocaleLowerCase()));
  const usedEmails = new Set(existingRows.map((row) => (row.email ?? '').trim().toLocaleLowerCase()).filter(Boolean));
  const candidates = createSampleEmployeeRoster().filter((employee) => {
    const code = employee.employee_code.toLocaleLowerCase();
    const name = employee.employee_name.normalize('NFKC').toLocaleLowerCase();
    const email = employee.email?.toLocaleLowerCase() ?? '';
    if (usedCodes.has(code) || usedNames.has(name) || usedEmails.has(email)) return false;
    usedCodes.add(code);
    usedNames.add(name);
    usedEmails.add(email);
    return true;
  }).slice(0, EMPLOYEE_ROSTER_TARGET - existingCount);

  if (candidates.length < EMPLOYEE_ROSTER_TARGET - existingCount) {
    throw new Error('Not enough unique sample employees remain to complete the roster');
  }

  const columns = await db.all<{ name: string; type: string }[]>('PRAGMA table_info(employees)');
  const columnNames = new Set(columns.map((column) => column.name));
  const isIntegerId = /INT/i.test(columns.find((column) => column.name === 'employee_id')?.type ?? '');
  const insertColumns = [
    ...(!isIntegerId ? ['employee_id'] : []),
    'employee_code',
    'employee_name',
    'department',
    'job_title',
    'experience_years',
    'status',
    'email',
    'hire_date',
    'created_at',
    ...(columnNames.has('designation') ? ['designation'] : []),
    ...(columnNames.has('joining_date') ? ['joining_date'] : []),
    ...(columnNames.has('data_origin') ? ['data_origin'] : []),
  ];
  const now = new Date().toISOString();
  const valuesFor = (employee: SampleEmployee): SqlParam[] => {
    const valueByColumn: Record<string, SqlParam> = {
      employee_id: randomUUID(),
      employee_code: employee.employee_code,
      employee_name: employee.employee_name,
      department: employee.department,
      job_title: employee.job_title,
      experience_years: employee.experience_years,
      status: employee.status,
      email: employee.email,
      hire_date: employee.hire_date,
      created_at: now,
      designation: employee.job_title,
      joining_date: employee.hire_date,
      data_origin: 'demo',
    };
    return insertColumns.map((column) => valueByColumn[column]);
  };
  const chunkSize = 60;

  for (let start = 0; start < candidates.length; start += chunkSize) {
    const chunk = candidates.slice(start, start + chunkSize);
    const placeholders = chunk.map(() => `(${insertColumns.map(() => '?').join(', ')})`).join(', ');
    await db.run(
      `INSERT INTO employees (${insertColumns.map((column) => `"${column}"`).join(', ')})
       VALUES ${placeholders}
       ON CONFLICT(employee_code) DO NOTHING`,
      ...chunk.flatMap(valuesFor)
    );
  }
}

/** Ensure baseline sample data exists so dashboard metrics and review cycles are populated. */
export async function ensureSampleData(db: Database): Promise<void> {
  try {
    await seedSampleEmployeeRoster(db);

    const periodCount = await db.get<{ count: number }>('SELECT count(*) as count FROM performance_periods');
    if (Number(periodCount?.count ?? 0) === 0) {
      await db.run(
        `INSERT INTO performance_periods (period_id, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)`,
        randomUUID(), 'FY2026 \u2013 H1 Mid-Year Review', '2026-01-01', '2026-06-30', 'Active'
      );
      await db.run(
        `INSERT INTO performance_periods (period_id, name, start_date, end_date, status) VALUES (?, ?, ?, ?, ?)`,
        randomUUID(), 'FY2025 \u2013 Q4 Annual Review', '2025-10-01', '2025-12-31', 'Completed'
      );
    }

    // Seed a small set of linked assessments so the dashboard/employees views
    // show real average performance out of the box (idempotent).
    const assessmentCount = await db.get<{ count: number }>('SELECT count(*) as count FROM assessments');
    if (Number(assessmentCount?.count ?? 0) === 0) {
      const employeeRows = await db.all<{ employee_id: string; employee_code: string }[]>(
        'SELECT employee_id, employee_code FROM employees'
      );
      const periodRows = await db.all<{ period_id: string; name: string }[]>(
        'SELECT period_id, name FROM performance_periods'
      );
      const sampleAssessments = [
        { employee_code: 'WP-1001', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 88, comments: 'Excellent delivery and strong ownership across the quarter.' },
        { employee_code: 'WP-1002', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 82, comments: 'Consistent campaign execution with clear growth in outcomes.' },
        { employee_code: 'WP-1003', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 79, comments: 'Solid delivery and reliable follow-through.' },
        { employee_code: 'WP-1004', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 91, comments: 'High quality work and proactive collaboration.' },
        { employee_code: 'WP-1005', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 84, comments: 'Strong product judgement and dependable stakeholder communication.' },
        { employee_code: 'WP-1001', cycle_name: 'FY2026 \u2013 H1 Mid-Year Review', reviewer: 'HR Partner', overall_score: 90, comments: 'Great momentum and mentoring impact this cycle.' },
      ];
      for (const assessment of sampleAssessments) {
        const emp = employeeRows.find((e) => String(e.employee_code ?? '') === assessment.employee_code);
        const cycle = periodRows.find((c) => String(c.name ?? '') === assessment.cycle_name);
        const employeeId = String(emp?.employee_id ?? '');
        const periodId = String(cycle?.period_id ?? '');
        if (!employeeId || !periodId) continue;
        const existing = await db.get<{ assessment_id: string }>(
          'SELECT assessment_id FROM assessments WHERE employee_id = ? AND period_id = ? LIMIT 1',
          employeeId, periodId
        );
        if (existing) continue;
        await db.run(
          `INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
           VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
          randomUUID(), employeeId, periodId, assessment.reviewer, assessment.overall_score, assessment.comments
        );
      }
    }
  } catch (sampleErr) {
    console.error('[Database] Notice initializing sample data:', sampleErr);
    throw sampleErr;
  }
}
/**
 * Seed a realistic attendance + leave history the first time the workspace is
 * opened. The canonical employee account is linked by its real `user_id` so the
 * personal calendar is populated; other demo staff use `employee:<id>` scope
 * keys so the admin tracker has a roster to report on.
 */
export async function ensureAttendanceSampleData(db: Database): Promise<void> {
  try {
    const attendanceCount = await db.get<{ count: number }>('SELECT count(*) AS count FROM attendance');
    if (Number(attendanceCount?.count ?? 0) > 0) return;

    type SeedEmployee = {
      employee_id: string | number;
      employee_code: string;
      employee_name: string;
      department: string;
    };

    // Spotlight roster for history. The canonical demo employee is pinned first
    // so their personal calendar always contains a full month of data.
    const roster = await db.all<SeedEmployee[]>(
      `SELECT employee_id, employee_code, employee_name, department
         FROM employees
        WHERE LOWER(COALESCE(status, 'active')) NOT IN ('inactive', 'terminated')
        ORDER BY CASE WHEN employee_code = 'WP-DEMO-001' THEN 0 ELSE 1 END, employee_code
        LIMIT 8`
    );
    if (roster.length === 0) return;

    const demoUser = await db.get<{ id: string }>(
      "SELECT id FROM users WHERE LOWER(email) = 'employee@workpulse.local'"
    );
    const hrUser = await db.get<{ id: string }>(
      "SELECT id FROM users WHERE LOWER(email) = 'hr@workpulse.local'"
    );

    // Legacy imports stored some employee ids as REAL values ("602.0").
    const normalizeId = (value: unknown): string => {
      const text = String(value ?? '');
      return /^\d+\.0+$/.test(text) ? text.replace(/\.0+$/, '') : text;
    };
    const userIdFor = (person: SeedEmployee): string =>
      person.employee_code === 'WP-DEMO-001' && demoUser?.id
        ? demoUser.id
        : `employee:${normalizeId(person.employee_id)}`;

    const days: string[] = [];
    const cursor = new Date();
    while (days.length < 14) {
      const weekday = cursor.getUTCDay();
      if (weekday !== 0 && weekday !== 6) days.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    days.reverse();

    // Build history in memory, then write it in batches. On Turso every
    // `db.run` is a network round trip, so row-by-row seeding could exceed a
    // serverless function timeout.
    const historyRows: SqlParam[][] = [];
    for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
      const workDate = days[dayIndex];

      for (let personIndex = 0; personIndex < roster.length; personIndex += 1) {
        // Deterministic gaps so the calendar shows realistic absences.
        if ((dayIndex * 7 + personIndex * 13) % 9 === 0) continue;

        const person = roster[personIndex];
        const late = (dayIndex * 3 + personIndex * 5) % 10 === 0;
        const minutes = late
          ? 20 + ((dayIndex + personIndex) % 25)
          : 40 + ((dayIndex * 2 + personIndex) % 19);
        const checkInTime = `${late ? '09' : '08'}:${String(minutes).padStart(2, '0')}`;

        historyRows.push([
          randomUUID(),
          userIdFor(person),
          normalizeId(person.employee_id),
          person.employee_code,
          person.employee_name,
          person.department,
          workDate,
          `${workDate}T${checkInTime}:00`,
          checkInTime,
          late ? 'Late' : 'Present',
          0.92,
        ]);
      }

      // HR partners may not have an employee record; seed their personal view
      // directly against the user account.
      if (hrUser?.id) {
        const late = dayIndex % 6 === 0;
        const checkInTime = late ? '09:22' : '08:52';
        historyRows.push([
          randomUUID(),
          hrUser.id,
          null,
          null,
          SEEDED_ACCOUNTS.hr.fullName,
          'People & Culture',
          workDate,
          `${workDate}T${checkInTime}:00`,
          checkInTime,
          late ? 'Late' : 'Present',
          0.93,
        ]);
      }
    }

    for (let index = 0; index < historyRows.length; index += 50) {
      const chunk = historyRows.slice(index, index + 50);
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'face-cam', ?)")
        .join(', ');
      await db.run(
        `INSERT OR IGNORE INTO attendance
           (attendance_id, user_id, employee_id, employee_code, employee_name, department,
            work_date, check_in_at, check_in_time, status, verification_method, face_confidence)
         VALUES ${placeholders}`,
        ...chunk.flat()
      );
    }

    // Today's organization snapshot. A handful of demo absences keeps the
    // admin tracker realistic without writing a full year of history.
    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);
    const onLeaveTodayCode = roster[2]?.employee_code ?? '';
    const allActive = await db.all<SeedEmployee[]>(
      `SELECT employee_id, employee_code, employee_name, department
         FROM employees
        WHERE LOWER(COALESCE(status, 'active')) NOT IN ('inactive', 'terminated')
        ORDER BY employee_id
        LIMIT 1500`
    );

    const todayRows: SqlParam[][] = [];
    allActive.forEach((person, index) => {
      if (person.employee_code === onLeaveTodayCode) return;
      if (index % 17 === 0) return;

      const late = index % 11 === 0;
      const minutes = late ? 18 + (index % 32) : 32 + (index % 27);
      const checkInTime = `${late ? '09' : '08'}:${String(minutes).padStart(2, '0')}`;
      todayRows.push([
        randomUUID(),
        userIdFor(person),
        normalizeId(person.employee_id),
        person.employee_code,
        person.employee_name,
        person.department,
        todayKey,
        `${todayKey}T${checkInTime}:00`,
        checkInTime,
        late ? 'Late' : 'Present',
        0.93,
      ]);
    });

    if (hrUser?.id) {
      todayRows.push([
        randomUUID(),
        hrUser.id,
        null,
        null,
        SEEDED_ACCOUNTS.hr.fullName,
        'People & Culture',
        todayKey,
        `${todayKey}T08:49:00`,
        '08:49',
        'Present',
        0.94,
      ]);
    }

    for (let index = 0; index < todayRows.length; index += 50) {
      const chunk = todayRows.slice(index, index + 50);
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'face-cam', ?)")
        .join(', ');
      await db.run(
        `INSERT OR IGNORE INTO attendance
           (attendance_id, user_id, employee_id, employee_code, employee_name, department,
            work_date, check_in_at, check_in_time, status, verification_method, face_confidence)
         VALUES ${placeholders}`,
        ...chunk.flat()
      );
    }

    const leaveCount = await db.get<{ count: number }>(
      'SELECT count(*) AS count FROM leave_requests'
    );
    if (Number(leaveCount?.count ?? 0) === 0) {
      const plus = (offset: number) => {
        const date = new Date();
        date.setUTCDate(date.getUTCDate() + offset);
        return date.toISOString().slice(0, 10);
      };

      const demo = roster[0];
      const colleague = roster[1] ?? roster[0];
      const teammate = roster[2] ?? roster[0];

      const samples = [
        {
          person: demo,
          userId: userIdFor(demo),
          type: 'Annual',
          start: plus(14),
          end: plus(15),
          days: 2,
          reason: 'Family celebration out of town.',
          status: 'Pending',
        },
        {
          person: colleague,
          userId: userIdFor(colleague),
          type: 'Sick',
          start: plus(3),
          end: plus(4),
          days: 2,
          reason: 'Recovering from a fever, doctor advised rest.',
          status: 'Pending',
        },
        {
          person: teammate,
          userId: userIdFor(teammate),
          type: 'Annual',
          start: plus(-1),
          end: plus(1),
          days: 3,
          reason: 'Pre-booked annual leave with family.',
          status: 'Approved',
        },
      ];

      for (const sample of samples) {
        await db.run(
          `INSERT OR IGNORE INTO leave_requests
             (leave_id, user_id, employee_id, employee_code, employee_name, department,
              leave_type, start_date, end_date, days, reason, status, reviewed_by_name, reviewed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          sample.userId,
          normalizeId(sample.person.employee_id),
          sample.person.employee_code,
          sample.person.employee_name,
          sample.person.department,
          sample.type,
          sample.start,
          sample.end,
          sample.days,
          sample.reason,
          sample.status,
          sample.status === 'Pending' ? null : SEEDED_ACCOUNTS.admin.fullName,
          sample.status === 'Pending' ? null : new Date().toISOString()
        );
      }
    }
  } catch (seedErr) {
    console.error('[Database] Notice initializing attendance sample data:', seedErr);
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

