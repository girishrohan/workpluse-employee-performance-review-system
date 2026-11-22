import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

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
