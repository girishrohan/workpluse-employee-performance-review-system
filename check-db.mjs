import Database from 'better-sqlite3';
import { join } from 'path';

const dbPath = join(process.cwd(), 'data', 'workpulse.db');
const db = new Database(dbPath);

const tables = db.prepare('SELECT name FROM sqlite_master WHERE type="table"').all();
console.log('Tables:', tables.map(t => t.name).join(', '));

// Check if users table exists
const usersTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
if (usersTable) {
  console.log('\nUsers table exists!');
  const columns = db.prepare('PRAGMA table_info(users)').all();
  console.log('Users columns:', columns.map(c => c.name).join(', '));
} else {
  console.log('\nUsers table does NOT exist');
}

db.close();