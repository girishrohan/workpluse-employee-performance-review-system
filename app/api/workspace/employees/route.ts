import { NextRequest, NextResponse } from 'next/server';
import { getDb, insertEmployee, type Database } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDataScope, employeeScopeSql } from '@/lib/auth/scope';

// Ensure employees table exists
async function ensureTable(db: Database) {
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
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);

    const scope = await getDataScope(auth.session);
    const employeeScope = employeeScopeSql(scope);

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
      ${employeeScope.clause}
      ORDER BY created_at DESC
    `, ...employeeScope.args);

    return NextResponse.json({ employees });
  } catch (error) {
    console.error('Get employees error:', error);
    return NextResponse.json({ error: 'Failed to get employees' }, { status: 500 });
  }
}

function mapEmployeeRow(row: any) {
  return {
    id: String(row.employee_id ?? row.id ?? ''),
    employee_code: String(row.employee_code ?? ''),
    full_name: String(row.employee_name ?? row.full_name ?? ''),
    email: String(row.email ?? ''),
    department: String(row.department ?? ''),
    job_title: String(row.job_title ?? ''),
    status: row.status ?? 'Active',
    hire_date: row.hire_date ?? null,
    created_at: row.created_at ?? null,
  };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);

    const body = await request.json();
    const { employee_code, full_name, email, department, job_title, status, hire_date } = body;

    if (!employee_code || !full_name || !department) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const existing = await db.get(
      'SELECT employee_id FROM employees WHERE employee_code = ?',
      employee_code
    );
    if (existing) {
      return NextResponse.json({ error: 'Employee code already exists' }, { status: 409 });
    }

    const inserted = await insertEmployee(db, {
      employee_code,
      employee_name: full_name,
      department,
      job_title,
      status: status || 'Active',
      email,
      hire_date,
    });

    const employee = mapEmployeeRow(inserted);
    if (!employee.id || !employee.employee_code) {
      throw new Error('Employee insert returned an invalid record');
    }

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
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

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
    
    const row = await db.get('SELECT * FROM employees WHERE employee_id = ?', id);
    if (!row) return NextResponse.json({ error: 'Employee not found after update' }, { status: 404 });
    return NextResponse.json({ employee: mapEmployeeRow(row) });
  } catch (error) {
    console.error('Update employee error:', error);
    return NextResponse.json({ error: 'Failed to update employee' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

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