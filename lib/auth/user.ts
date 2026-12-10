import { randomUUID } from 'crypto';
import type { User, UserRole } from './types';
import { getDb, initSchema, autoSeedAdmin } from '../db/client';

// Convert SQLite row to User type
function rowToUser(row: any): User {
  return {
    id: String(row.id ?? row.user_id ?? ''),
    email: row.email,
    password_hash: row.password_hash,
    role: row.role,
    full_name: row.full_name,
    employee_code: row.employee_code ?? null,
    is_active: row.is_active === undefined || row.is_active === null ? 1 : Number(row.is_active),
    password_changed_at: row.password_changed_at ?? null,
    manager_user_id: row.manager_user_id ?? null,
    department: row.department ?? null,
    mfa_enabled: row.mfa_enabled === undefined || row.mfa_enabled === null ? 0 : Number(row.mfa_enabled),
    deactivated_at: row.deactivated_at ?? null,
    last_login_at: row.last_login_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.created_at,
  };
}

export async function createUser(
  email: string,
  passwordHash: string,
  role: UserRole,
  fullName: string
): Promise<User> {
  await initSchema();
  const db = await getDb();

  // Check if user already exists
  const existing = await db.get<any>(
    'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
    email.trim()
  );
  if (existing) {
    throw new Error('User with this email already exists');
  }

  const userId = randomUUID();
  const now = new Date().toISOString();

  const columns = await db.all<{ name: string }[]>('PRAGMA table_info(users)');
  const colNames = new Set(columns.map((c) => c.name));

  if (colNames.has('id')) {
    await db.run(
      `INSERT INTO users
         (id, email, password_hash, role, full_name, employee_code, password_changed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      userId,
      email.toLowerCase(),
      passwordHash,
      role,
      fullName,
      now,
      now,
      now
    );
  } else {
    await db.run(
      `INSERT INTO users (email, password_hash, role, full_name, password_changed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      email.toLowerCase(),
      passwordHash,
      role,
      fullName,
      now,
      now
    );
  }

  const dbUser = await getUserByEmail(email);
  if (!dbUser) {
    throw new Error('Failed to retrieve newly created user');
  }
  return dbUser;
}

export async function getUserByEmail(email: string): Promise<User | null> {
  const db = await getDb();
  const dbUser = await db.get<any>(
    'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
    email.trim()
  );
  return dbUser ? rowToUser(dbUser) : null;
}

export async function countUsersWithRole(role: UserRole): Promise<number> {
  const db = await getDb();
  const row = await db.get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM users WHERE role = ?',
    role
  );
  return Number(row?.count ?? 0);
}

export async function getUserById(id: string): Promise<User | null> {
  const db = await getDb();
  // Auto-migration guarantees every row has an `id` column populated.
  const dbUser = await db.get<any>('SELECT * FROM users WHERE id = ?', id);
  return dbUser ? rowToUser(dbUser) : null;
}

export async function updateUserRole(userId: string, role: UserRole): Promise<void> {
  const db = await getDb();
  await db.run(
    'UPDATE users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    role,
    userId
  );
}

export async function updateUser(
  userId: string,
  data: Partial<Omit<User, 'id' | 'password_hash' | 'created_at' | 'updated_at'>>
): Promise<void> {
  const db = await getDb();
  const fields = Object.keys(data).map((key) => `${key} = ?`).join(', ');
  const values = Object.values(data);
  await db.run(
    `UPDATE users SET ${fields}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    ...values,
    userId
  );
}

export async function updateUserPassword(userId: string, passwordHash: string): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.run(
    `UPDATE users
        SET password_hash = ?, password_changed_at = ?, updated_at = ?
      WHERE id = ?`,
    passwordHash,
    now,
    now,
    userId
  );
}

export async function seedDefaultAdmin(): Promise<void> {
  const db = await getDb();
  await autoSeedAdmin(db);
}
