import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb } from '@/lib/db/client';
import { getSession } from '@/lib/auth/session';

// Admin seed endpoint - restores sample data for dashboard
// Only accessible by admin users (checked via custom session)
export async function POST(request: NextRequest) {
  try {
    // Verify user is authenticated via custom session
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Verify user has admin role from session
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden - Admin access required' }, { status: 403 });
    }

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
  const results: Record<string, any> = {};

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
    const id = randomUUID();
    const existing = await db.get('SELECT employee_id FROM employees WHERE employee_code = ?', emp.employee_code);
    if (!existing) {
      await db.run(`
        INSERT INTO employees (employee_id, employee_code, employee_name, department, job_title, status, hire_date)
        VALUES (?, ?, ?, ?, ?, 'Active', ?)
      `, id, emp.employee_code, emp.employee_name, emp.department, emp.job_title, emp.hire_date);
    }
  }
  results.employees = 'ok';

  // 5. Insert demo review cycles
  const demoCycles = [
    { name: 'Q4 2024 Review', start_date: '2024-10-01', end_date: '2024-12-31', status: 'Active' },
    { name: 'Q3 2024 Review', start_date: '2024-07-01', end_date: '2024-09-30', status: 'Completed' },
    { name: 'Q2 2024 Review', start_date: '2024-04-01', end_date: '2024-06-30', status: 'Completed' },
    { name: 'Q1 2024 Review', start_date: '2024-01-01', end_date: '2024-03-31', status: 'Completed' }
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
  const employeeRows = await db.all('SELECT employee_id, employee_code FROM employees');
  const periodRows = await db.all('SELECT period_id, name FROM performance_periods WHERE status = "Active" OR status = "Completed"');

  // 7. Insert some sample assessments
  const sampleAssessments = [
    { employee_code: 'EMP001', cycle_name: 'Q4 2024 Review', reviewer: 'Admin', overall_score: 85, comments: 'Excellent performance this quarter. Strong leadership qualities demonstrated.' },
    { employee_code: 'EMP002', cycle_name: 'Q4 2024 Review', reviewer: 'Admin', overall_score: 78, comments: 'Good progress on marketing initiatives. Focus on creative output.' },
  ];

  for (const assessment of sampleAssessments) {
    const emp = employeeRows.find(e => e.employee_code === assessment.employee_code);
    const cycle = periodRows.find(c => c.name === assessment.cycle_name);
    if (emp && cycle) {
      const id = randomUUID();
      await db.run(`
        INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `, id, emp.employee_id, cycle.period_id, assessment.reviewer, assessment.overall_score, assessment.comments);
    }
  }
  results.assessments = 'ok';

  return results;
}