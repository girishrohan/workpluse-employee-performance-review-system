import { NextRequest, NextResponse } from 'next/server';
import { open, type Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { join, resolve } from 'path';
import { randomUUID } from 'crypto';

let dbInstance: Database | null = null;

async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  
  const dbPath = process.env.DATABASE_PATH 
    ? resolve(process.env.DATABASE_PATH)
    : join(process.cwd(), 'data', 'workpulse.db');
  
  dbInstance = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });
  
  return dbInstance;
}

// Ensure employees table exists
async function ensureTable(db: Database) {
  await db.run(`
    CREATE TABLE IF NOT EXISTS employees (
      employee_id TEXT PRIMARY KEY,
      employee_code TEXT NOT NULL UNIQUE,
      employee_name TEXT NOT NULL,
      department TEXT NOT NULL,
      job_title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      hire_date TEXT,
      email TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

export async function GET(request: NextRequest) {
  try {
    const db = await getDb();
    await ensureTable(db);
    
    const employees = await db.all(`
      SELECT 
        employee_id as id,
        employee_code,
        employee_name as full_name,
        email,
        department,
        job_title,
        status,
        hire_date,
        created_at
      FROM employees
      ORDER BY created_at DESC
    `);
    
    return NextResponse.json({ employees });
  } catch (error) {
    console.error('Get employees error:', error);
    return NextResponse.json({ error: 'Failed to get employees' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { employee_code, full_name, email, department, job_title, status, hire_date } = body;
    
    if (!employee_code || !full_name || !department) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    
    await db.run(`
      INSERT INTO employees (employee_id, employee_code, employee_name, department, job_title, status, hire_date, email, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, employee_code, full_name, department, job_title || 'Team Member', status || 'Active', hire_date, email, createdAt);
    
    const employee = await db.get('SELECT * FROM employees WHERE employee_id = ?', id);
    return NextResponse.json({ employee }, { status: 201 });
  } catch (error: any) {
    console.error('Create employee error:', error);
    if (error.message?.includes('UNIQUE constraint') || error.message?.includes('already exists')) {
      return NextResponse.json({ error: 'Employee ID or code already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to create employee' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { id, full_name, email, department, job_title, status, hire_date } = body;
    
    if (!id) {
      return NextResponse.json({ error: 'Employee ID required' }, { status: 400 });
    }
    
    await db.run(`
      UPDATE employees 
      SET employee_name = ?, email = ?, department = ?, job_title = ?, status = ?, hire_date = ?
      WHERE employee_id = ?
    `, full_name, email, department, job_title, status, hire_date, id);
    
    const employee = await db.get('SELECT * FROM employees WHERE employee_id = ?', id);
    return NextResponse.json({ employee });
  } catch (error) {
    console.error('Update employee error:', error);
    return NextResponse.json({ error: 'Failed to update employee' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const db = await getDb();
    await ensureTable(db);
    
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'Employee ID required' }, { status: 400 });
    }
    
    await db.run('DELETE FROM employees WHERE employee_id = ?', id);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete employee error:', error);
    return NextResponse.json({ error: 'Failed to delete employee' }, { status: 500 });
  }
}