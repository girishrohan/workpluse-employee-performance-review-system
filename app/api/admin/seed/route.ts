import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb, insertEmployee } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

// Admin seed endpoint - restores sample data for dashboard
// Only accessible by admin users (checked via custom session)
export async function POST() {
  try {
    // Fresh DB-backed admin check; a stale/deactivated admin cookie is rejected.
    const auth = await requireApiUser(['admin']);
    if (auth.response) return auth.response;

    // Execute seed operations
    const results = await seedDatabase();

    return NextResponse.json({
      success: true,
      message: 'Sample data restored successfully',
      results
    });

  } catch (error) {
    console.error('Seed error:', error);
    return NextResponse.json(
      { error: 'Failed to seed database', details: String(error) },
      { status: 500 }
    );
  }
}

async function seedDatabase() {
  const db = await getDb();
  const results: Record<string, string> = {};

  // 1. Create employees table if not exists with correct schema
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

  // 2. Create performance_periods table if not exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS performance_periods (
      period_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 3. Create assessments table if not exists
  await db.run(`
    CREATE TABLE IF NOT EXISTS assessments (
      assessment_id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      period_id TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      overall_score REAL NOT NULL,
      comments TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 4. Insert demo employees with proper UUIDs and column names
  const demoEmployees = [
    { employee_code: 'EMP001', employee_name: 'John Smith', department: 'Engineering', job_title: 'Senior Developer', hire_date: '2020-01-15' },
    { employee_code: 'EMP002', employee_name: 'Sarah Johnson', department: 'Marketing', job_title: 'Marketing Specialist', hire_date: '2021-03-10' },
    { employee_code: 'EMP003', employee_name: 'Michael Chen', department: 'Sales', job_title: 'Sales Executive', hire_date: '2019-06-01' },
    { employee_code: 'EMP004', employee_name: 'Emily Davis', department: 'HR', job_title: 'HR Coordinator', hire_date: '2022-01-20' },
    { employee_code: 'EMP005', employee_name: 'David Wilson', department: 'Engineering', job_title: 'QA Engineer', hire_date: '2020-08-12' },
    { employee_code: 'EMP006', employee_name: 'Lisa Anderson', department: 'Product', job_title: 'Product Manager', hire_date: '2018-11-05' },
    { employee_code: 'EMP007', employee_name: 'Robert Martinez', department: 'Finance', job_title: 'Accountant', hire_date: '2021-09-15' },
    { employee_code: 'EMP008', employee_name: 'Jennifer Lee', department: 'Customer Success', job_title: 'Support Specialist', hire_date: '2022-04-01' },
    { employee_code: 'EMP009', employee_name: 'Chris Thompson', department: 'Engineering', job_title: 'DevOps Engineer', hire_date: '2019-04-20' },
    { employee_code: 'EMP010', employee_name: 'Amanda White', department: 'Operations', job_title: 'Operations Analyst', hire_date: '2020-12-01' },
  ];

  for (const emp of demoEmployees) {
    await insertEmployee(db, {
      employee_code: emp.employee_code,
      employee_name: emp.employee_name,
      department: emp.department,
      job_title: emp.job_title,
      status: 'Active',
      hire_date: emp.hire_date,
    });
  }
  results.employees = 'ok';

  // 5. Insert demo review cycles
  // 5. Insert demo review cycles
  const demoCycles = [
    { name: 'FY2026 \u2013 H1 Mid-Year Review', start_date: '2026-01-01', end_date: '2026-06-30', status: 'Active' },
    { name: 'FY2025 \u2013 Q4 Annual Review', start_date: '2025-10-01', end_date: '2025-12-31', status: 'Completed' },
  ];

  for (const cycle of demoCycles) {
    const id = randomUUID();
    const existing = await db.get('SELECT period_id FROM performance_periods WHERE name = ?', cycle.name);
    if (!existing) {
      await db.run(`
        INSERT INTO performance_periods (period_id, name, start_date, end_date, status)
        VALUES (?, ?, ?, ?, ?)
      `, id, cycle.name, cycle.start_date, cycle.end_date, cycle.status);
    }
  }
  results.cycles = 'ok';

  // 6. Get employee IDs for assessments
  type LookupRow = {
    employee_id?: unknown;
    employee_code?: unknown;
    period_id?: unknown;
    name?: unknown;
  };
  const employeeRows = await db.all<LookupRow[]>('SELECT employee_id, employee_code FROM employees');
  const periodRows = await db.all<LookupRow[]>('SELECT period_id, name FROM performance_periods WHERE status = "Active" OR status = "Completed"');

  // 7. Insert some sample assessments (idempotent)
  const sampleAssessments = [
    { employee_code: 'EMP001', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 88, comments: 'Excellent delivery and strong ownership across the quarter.' },
    { employee_code: 'EMP002', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 82, comments: 'Consistent campaign execution with clear growth in outcomes.' },
    { employee_code: 'EMP003', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 79, comments: 'Solid sales performance and reliable follow-through.' },
    { employee_code: 'EMP005', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 91, comments: 'High quality work and proactive collaboration with engineering.' },
    { employee_code: 'EMP006', cycle_name: 'FY2025 \u2013 Q4 Annual Review', reviewer: 'HR Partner', overall_score: 84, comments: 'Strong product judgement and dependable stakeholder communication.' },
    { employee_code: 'EMP001', cycle_name: 'FY2026 \u2013 H1 Mid-Year Review', reviewer: 'HR Partner', overall_score: 90, comments: 'Great momentum and mentoring impact this cycle.' },
  ];

  for (const assessment of sampleAssessments) {
    const emp = employeeRows.find((e) => String(e.employee_code ?? '') === assessment.employee_code);
    const cycle = periodRows.find((c) => String(c.name ?? '') === assessment.cycle_name);
    const employeeId = String(emp?.employee_id ?? '');
    const periodId = String(cycle?.period_id ?? '');
    if (!employeeId || !periodId) continue;
    const existing = await db.get<{ assessment_id: string }>(
      'SELECT assessment_id FROM assessments WHERE employee_id = ? AND period_id = ? LIMIT 1',
      employeeId, periodId
    );
    if (existing) continue;
    const id = randomUUID();
    await db.run(
      `INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
    , id, employeeId, periodId, assessment.reviewer, assessment.overall_score, assessment.comments);
  }
  results.assessments = 'ok';

  return results;
}