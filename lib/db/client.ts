import { open, type Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { resolve, join, dirname } from 'path';
import { existsSync, mkdirSync } from 'fs';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';

let dbInstance: Database | null = null;
let dbPromise: Promise<Database> | null = null;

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
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Ensure column compatibility for pre-existing tables
  try {
    const columns = await db.all<{ name: string }[]>('PRAGMA table_info(users)');
    const colNames = new Set(columns.map((c) => c.name));

    if (!colNames.has('id')) {
      await db.run('ALTER TABLE users ADD COLUMN id TEXT');
    }

    // Populate any missing 'id' values from user_id or randomUUID
    const missingIdRows = await db.all<{ user_id?: number; id?: string }[]>(
      'SELECT user_id, id FROM users WHERE id IS NULL OR id = ""'
    );
    for (const row of missingIdRows) {
      const generatedId = row.user_id ? String(row.user_id) : randomUUID();
      if (row.user_id) {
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
  } catch (migErr) {
    console.error('[Database] Schema column migration notice:', migErr);
  }

  // 2. Ensure employees table exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT,
      department TEXT NOT NULL,
      job_title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'On leave', 'Inactive')),
      hire_date TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 3. Ensure performance_periods table exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS performance_periods (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      starts_on TEXT NOT NULL,
      ends_on TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Active', 'Completed')),
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 4. Ensure assessments table exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS assessments (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      period_id TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      overall_score REAL NOT NULL,
      feedback TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

export async function autoSeedAdmin(db: Database): Promise<void> {
  const adminEmail = 'admin@workpulse.local';
  const defaultPassword = 'Admin@WorkPulse2024';

  try {
    const existing = await db.get<any>(
      'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
      adminEmail
    );

    if (!existing) {
      const saltRounds = 12;
      const passwordHash = await bcrypt.hash(defaultPassword, saltRounds);
      const id = randomUUID();
      const now = new Date().toISOString();

      const columns = await db.all<{ name: string }[]>('PRAGMA table_info(users)');
      const colNames = new Set(columns.map((c) => c.name));

      if (colNames.has('id')) {
        await db.run(
          `INSERT INTO users (id, email, password_hash, role, full_name, employee_code, created_at, updated_at)
           VALUES (?, ?, ?, 'admin', 'System Administrator', NULL, ?, ?)`,
          id,
          adminEmail.toLowerCase(),
          passwordHash,
          now,
          now
        );
      } else {
        await db.run(
          `INSERT INTO users (email, password_hash, role, full_name, created_at)
           VALUES (?, ?, 'admin', 'System Administrator', ?)`,
          adminEmail.toLowerCase(),
          passwordHash,
          now
        );
      }
      console.log(`[Database] Successfully auto-seeded admin account (${adminEmail})`);
    } else {
      // Admin exists: verify password hash against Admin@WorkPulse2024. If not matching, update it
      let matches = false;
      try {
        matches = await bcrypt.compare(defaultPassword, existing.password_hash);
      } catch (cmpErr) {
        console.warn('[Database] Bcrypt compare check on existing admin failed:', cmpErr);
      }

      if (!matches) {
        console.log(`[Database] Syncing password_hash for ${adminEmail} with default Admin@WorkPulse2024`);
        const saltRounds = 12;
        const newHash = await bcrypt.hash(defaultPassword, saltRounds);
        await db.run(
          'UPDATE users SET password_hash = ?, role = ? WHERE LOWER(email) = LOWER(?)',
          newHash,
          'admin',
          adminEmail
        );
      } else if (existing.role !== 'admin') {
        await db.run(
          'UPDATE users SET role = ? WHERE LOWER(email) = LOWER(?)',
          'admin',
          adminEmail
        );
      }
    }
  } catch (seedErr) {
    console.error('[Database] Error in autoSeedAdmin:', seedErr);
    throw seedErr;
  }
}

export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (dbPromise) return dbPromise;

  dbPromise = (async () => {
    try {
      const rawDbPath = process.env.DATABASE_PATH?.trim();
      const dbPath =
        rawDbPath && rawDbPath.length > 0
          ? resolve(rawDbPath)
          : join(process.cwd(), 'data', 'workpulse.db');

      const dir = dirname(dbPath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }

      const db = await open({
        filename: dbPath,
        driver: sqlite3.Database,
      });

      // Enable foreign keys
      await db.run('PRAGMA foreign_keys = ON');

      // Auto-run schema migration
      await autoMigrateSchema(db);

      // Auto-seed default admin
      await autoSeedAdmin(db);

      dbInstance = db;
      return db;
    } catch (err) {
      console.error('[Database] Failed to connect or initialize SQLite database:', err);
      throw err;
    } finally {
      dbPromise = null;
    }
  })();

  return dbPromise;
}

export async function initializeDb(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}

export async function initSchema(): Promise<void> {
  const db = await getDb();
  await autoMigrateSchema(db);
}
