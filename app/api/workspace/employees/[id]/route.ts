import { NextRequest, NextResponse } from 'next/server';
import { open, type Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { join, resolve } from 'path';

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

export async function PUT(request: NextRequest) {
  try {
    const db = await getDb();
    
    const body = await request.json();
    const { full_name, email, department, job_title, status, hire_date } = body;
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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