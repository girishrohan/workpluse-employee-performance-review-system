import 'server-only';
import { createClient, type Client, type InValue, type Transaction } from '@libsql/client';
import { resolve, join, dirname } from 'path';
import { existsSync, mkdirSync, copyFileSync } from 'fs';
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

      // Seed/reconcile demo data. This is a convenience, never a hard
      // dependency: a seeding problem must not take the whole workspace down
      // (for example when a Turso cold start is slow or the disk is read-only).
      try {
      // Seeding order matters: sample employees are inserted before the
      // canonical accounts so the demo roster is never skipped just because
      // the seeded manager employee records already exist.
        await ensureSampleData(db);
        await ensureSeededAccounts(db);
        await ensureAttendanceSampleData(db);
      } catch (seedErr) {
        console.error('[Database] Seeding skipped (continuing with existing data):', seedErr);
      }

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
      status TEXT NOT NULL DEFAULT 'Present' CHECK (status IN ('Present', 'Late', 'Absent', 'On Leave')),
      verification_method TEXT NOT NULL DEFAULT 'face-cam',
      face_confidence REAL,
      notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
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
    status: "TEXT DEFAULT 'Present'",
    verification_method: "TEXT DEFAULT 'face-cam'",
    face_confidence: 'REAL',
    notes: 'TEXT',
    created_at: 'TEXT',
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
  table: 'attendance' | 'leave_requests' | 'tasks',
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
  const columns = await db.all<{ name: string; type: string; notnull: number; dflt_value: unknown }[]>(
    'PRAGMA table_info(employees)'
  );
  const columnNames = new Set(columns.map((column) => column.name));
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
    'SELECT * FROM employees WHERE employee_code = ?',
    input.employee_code
  );
  if (!inserted) {
    throw new Error(`Employee insert did not persist for code ${input.employee_code}`);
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
    await insertEmployee(db, {
      employee_code: account.employeeCode,
      employee_name: account.fullName,
      department,
      job_title: jobTitle,
      status: 'Active',
      email: account.email,
    });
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
        { employee_code: 'EMP001', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 88, comments: 'Excellent delivery and strong ownership across the quarter.' },
        { employee_code: 'EMP002', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 82, comments: 'Consistent campaign execution with clear growth in outcomes.' },
        { employee_code: 'EMP003', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 79, comments: 'Solid sales performance and reliable follow-through.' },
        { employee_code: 'EMP005', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 91, comments: 'High quality work and proactive collaboration with engineering.' },
        { employee_code: 'EMP006', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 84, comments: 'Strong product judgement and dependable stakeholder communication.' },
        { employee_code: 'EMP001', cycle_name: 'FY2026 \u2013 H1 Mid-Year Review', reviewer: 'HR Partner', overall_score: 90, comments: 'Great momentum and mentoring impact this cycle.' },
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

