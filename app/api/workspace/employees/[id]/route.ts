import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

export const dynamic = 'force-dynamic';

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const body = await request.json();
    const { full_name, email, department, job_title, status, hire_date } = body;

    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';

    if (!id) {
      return NextResponse.json({ error: 'Employee ID required' }, { status: 400 });
    }
    if ([full_name, email, department, job_title, hire_date].some((value) => typeof value !== 'string' || !value.trim())) {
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

    await db.run(
      `UPDATE employees
       SET employee_name = ?, email = ?, department = ?, job_title = ?, status = ?, hire_date = ?
       WHERE employee_id = ?`,
      full_name, email, department, job_title, status, hire_date, id
    );

    const employee = await db.get('SELECT * FROM employees WHERE employee_id = ?', id);
    return NextResponse.json({ employee });
  } catch (error) {
    console.error('Update employee error:', error);
    if (error instanceof Error && (error.message.includes('UNIQUE constraint') || error.message.includes('already exists'))) {
      return NextResponse.json({ error: 'An employee with that name or email already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Failed to update employee' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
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
