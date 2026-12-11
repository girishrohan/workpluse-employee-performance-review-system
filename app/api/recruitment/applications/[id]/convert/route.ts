import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDb, ensureRecruitmentTables } from '@/lib/db/client';
import { getApplicationById, updateApplication } from '@/lib/recruitment/service';

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  const { id } = await params;

  try {
    const app = await getApplicationById(id);
    if (!app) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    if (app.status !== 'selected') {
      return NextResponse.json({ error: 'Mark the candidate as selected before converting to an employee.' }, { status: 400 });
    }

    const db = await getDb();
    await ensureRecruitmentTables(db);

    const existing = await db.get<{ employee_id: string }>('SELECT employee_id FROM employees WHERE lower(email) = lower(?) LIMIT 1', app.email);
    if (existing?.employee_id) {
      return NextResponse.json({ ok: true, employee_id: existing.employee_id, alreadyExists: true });
    }

    const countRow = await db.get<{ c: number }>('SELECT count(*) as c FROM employees');
    const nextNum = Number(countRow?.c ?? 0) + 1;
    const employee_code = `EMP${String(nextNum).padStart(3, '0')}`;
    // ensure uniqueness
    let code = employee_code;
    const codeExists = await db.get<{ employee_id: string }>('SELECT employee_id FROM employees WHERE employee_code = ? LIMIT 1', code);
    if (codeExists) code = `EMP${randomUUID().slice(0, 6).toUpperCase()}`;

    const employee_id = randomUUID();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO employees (employee_id, employee_code, employee_name, department, job_title, experience_years, status, hire_date, email, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 'Active', ?, ?, ?)`,
      employee_id,
      code,
      app.full_name,
      app.preferred_department || 'General',
      app.preferred_role || 'Fresher',
      now.slice(0, 10),
      app.email,
      now
    );

    await updateApplication(id, { hr_notes: [app.hr_notes, `Converted to employee ${code} on ${now.slice(0,10)}.`].filter(Boolean).join('\n') });

    return NextResponse.json({ ok: true, employee_id, employee_code: code, alreadyExists: false });
  } catch (error) {
    console.error('[Recruitment Convert] error', error);
    return NextResponse.json({ error: 'Failed to convert candidate to employee.' }, { status: 500 });
  }
}
