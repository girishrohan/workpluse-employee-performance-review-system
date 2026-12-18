import { NextRequest, NextResponse } from 'next/server';
import { getDb, insertEmployee, type Database } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDataScope, employeeScopeSql } from '@/lib/auth/scope';

export const dynamic = 'force-dynamic';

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

export async function GET() {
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

function mapEmployeeRow(row: Record<string, unknown>) {
  return {
    id: String(row.employee_id ?? row.id ?? ''),
    employee_code: String(row.employee_code ?? ''),
    full_name: String(row.employee_name ?? row.full_name ?? ''),
    email: String(row.email ?? ''),
    department: String(row.department ?? ''),
    job_title: String(row.job_title ?? row.designation ?? 'Team Member'),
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

    if ([employee_code, full_name, email, department, job_title, hire_date].some((value) => typeof value !== 'string' || !value.trim())) {
      return NextResponse.json({ error: 'Employee ID, name, email, department, job title, and start date are required' }, { status: 400 });
    }

    const existing = await db.get(
      `SELECT employee_id FROM employees
        WHERE lower(trim(employee_code)) = lower(trim(?))
           OR lower(trim(employee_name)) = lower(trim(?))
           OR lower(trim(COALESCE(email, ''))) = lower(trim(?))
        LIMIT 1`,
      employee_code,
      full_name,
      email
    );
    if (existing) {
      return NextResponse.json({ error: 'An employee with that ID, name, or email already exists' }, { status: 409 });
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
  } catch (error: unknown) {
    console.error('Create employee error:', error);
    const message = error instanceof Error ? error.message : '';
    if (message.includes('UNIQUE constraint') || message.includes('already exists')) {
      return NextResponse.json({ error: 'An employee with that ID, name, or email already exists' }, { status: 409 });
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
    
    if (!id || [full_name, email, department, job_title, hire_date].some((value) => typeof value !== 'string' || !value.trim())) {
      return NextResponse.json({ error: 'Employee name, email, department, job title, and start date are required' }, { status: 400 });
    }

    const duplicate = await db.get(
      `SELECT employee_id FROM employees
        WHERE employee_id <> ?
          AND (lower(trim(employee_name)) = lower(trim(?))
            OR lower(trim(COALESCE(email, ''))) = lower(trim(?)))
        LIMIT 1`,
      id,
      full_name,
      email
    );
    if (duplicate) {
      return NextResponse.json({ error: 'An employee with that name or email already exists' }, { status: 409 });
    }
    
    await db.run(`
      UPDATE employees 
      SET employee_name = ?, email = ?, department = ?, job_title = ?, status = ?, hire_date = ?
      WHERE employee_id = ?
    `, full_name, email, department, job_title, status, hire_date, id);
    
    const row = await db.get<Record<string, unknown>>('SELECT * FROM employees WHERE employee_id = ?', id);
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