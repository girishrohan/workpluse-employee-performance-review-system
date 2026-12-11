import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb, insertEmployee, type Database, type SqlParam } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';
import { isSystemAdmin } from '@/lib/auth/roles';
import { getDataScope, employeeScopeSql } from '@/lib/auth/scope';

/**
 * Normalize a date-like database value into a valid date string or null.
 * - Accepts `YYYY-MM-DD` date-only strings and full ISO timestamps.
 * - Returns null for missing, empty, or unparseable values so the client
 *   never receives a malformed date that would throw "Invalid time value".
 */
function safeDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T00:00:00Z`)
    : new Date(raw);

  return Number.isNaN(parsed.getTime()) ? null : raw;
}

type DbRow = Record<string, unknown>;

type EmployeeView = {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  department: string;
  job_title: string;
  status: "Active" | "On leave" | "Inactive";
  hire_date: string | null;
  created_at: string | null;
  average_score?: number | null;
  review_count?: number;
};

type CycleView = {
  id: string;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
  status: "Draft" | "Active" | "Completed";
  created_at: string | null;
};

type AssessmentView = {
  id: string;
  employee_id: string;
  cycle_id: string;
  reviewer: string;
  overall_score: number;
  feedback: string;
  created_at: string | null;
};

function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function errorMessage(error: unknown): string | null {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return asText((error as { message: unknown }).message);
  }
  return null;
}

// Transform database employee to UI format
function transformEmployee(row: DbRow): EmployeeView {
  return {
    id: asText(row.employee_id) ?? asText(row.id) ?? "",
    employee_code: asText(row.employee_code) ?? "",
    full_name: asText(row.employee_name ?? row.full_name) ?? "Name not available",
    email: asText(row.email) ?? "",
    department: asText(row.department) ?? "",
    job_title: asText(row.designation ?? row.job_title) ?? "",
    status: (asText(row.status) ?? "Active") as EmployeeView["status"],
    hire_date: safeDate(row.hire_date ?? row.joining_date),
    created_at: safeDate(row.created_at),
  };
}

// Transform database cycle to UI format
function transformCycle(row: DbRow): CycleView {
  return {
    id: asText(row.period_id) ?? asText(row.id) ?? "",
    name: asText(row.name) ?? "Review cycle",
    starts_on: safeDate(row.start_date ?? row.starts_on),
    ends_on: safeDate(row.end_date ?? row.ends_on),
    status: (asText(row.status) ?? "Active") as CycleView["status"],
    created_at: safeDate(row.created_at),
  };
}

// Transform database assessment to UI format
function transformAssessment(row: DbRow): AssessmentView {
  return {
    id: asText(row.assessment_id) ?? asText(row.id) ?? "",
    employee_id: asText(row.employee_id) ?? "",
    cycle_id: asText(row.period_id ?? row.cycle_id) ?? "",
    reviewer: asText(row.reviewer) ?? "",
    overall_score: Number(row.overall_score ?? 0),
    feedback: asText(row.comments ?? row.feedback) ?? "",
    created_at: safeDate(row.created_at),
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
    if (auth.response) return auth.response;

    const db = await getDb();
    const scope = await getDataScope(auth.session);
    const searchParams = request.nextUrl.searchParams;
    const type = searchParams.get('type') || 'all';

    let employees: EmployeeView[] = [];
    let cycles: CycleView[] = [];
    let assessments: AssessmentView[] = [];

    // Employees see only their own record (and direct reports), never the
    // whole organisation directory.
    if (type === 'all' || type === 'employees') {
      const employeeScope = employeeScopeSql(scope);
      const rows = await db.all<DbRow[]>(
        `SELECT * FROM employees ${employeeScope.clause} ORDER BY created_at DESC`,
        ...employeeScope.args
      );
      employees = rows.map(transformEmployee);
    }

    // Review cycles are workspace-wide reference data and safe for all roles.
    if (type === 'all' || type === 'cycles') {
      const rows = await db.all<DbRow[]>(`
        SELECT * FROM performance_periods
        ORDER BY start_date DESC
      `);
      cycles = rows.map(transformCycle);
    }

    // Assessments contain private review scores/feedback. IT/Super Admins can
    // manage the system but do not get active review content by default.
    // They still receive an aggregate summary (no individual comments/scores).
    const reviewsRestricted = isSystemAdmin(auth.session.role);
    let performanceSummary: { averageScore: number | null; reviewCount: number } = { averageScore: null, reviewCount: 0 };
    let allAssessments: AssessmentView[] = [];

    if (type === 'all' || type === 'assessments' || type === 'employees') {
      const assessmentScope = employeeScopeSql(scope);
      const rows = await db.all<DbRow[]>(
        `SELECT * FROM assessments ${assessmentScope.clause} ORDER BY created_at DESC`,
        ...assessmentScope.args
      );
      allAssessments = rows.map(transformAssessment);
      const scores = allAssessments
        .map((a) => Number(a.overall_score))
        .filter((n) => Number.isFinite(n));
      performanceSummary = {
        averageScore: scores.length ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) / 10 : null,
        reviewCount: scores.length,
      };
      // Only expose individual review rows (which include feedback) to non-system-admin roles.
      assessments = reviewsRestricted ? [] : allAssessments;
    }

    // Attach aggregate per-employee average (safe summary, no private comments).
    if (employees.length > 0 && allAssessments.length > 0) {
      const byEmployee = new Map<string, number[]>();
      for (const a of allAssessments) {
        const id = String(a.employee_id);
        const score = Number(a.overall_score);
        if (!id || !Number.isFinite(score)) continue;
        const arr = byEmployee.get(id) ?? [];
        arr.push(score);
        byEmployee.set(id, arr);
      }
      employees = employees.map((emp) => {
        const scores = byEmployee.get(String(emp.id)) ?? [];
        const avg = scores.length ? Math.round((scores.reduce((s, n) => s + n, 0) / scores.length) * 10) / 10 : null;
        return { ...emp, average_score: avg, review_count: scores.length };
      });
    } else if (employees.length > 0) {
      employees = employees.map((emp) => ({ ...emp, average_score: null, review_count: 0 }));
    }

    return NextResponse.json({
      employees,
      cycles,
      assessments,
      performanceSummary,
      reviewsRestricted,
      reviewsRestrictionReason: reviewsRestricted
        ? 'Private review scores and evaluation content are restricted for system administrators. HR owns review content.'
        : null,
    });
  } catch (error) {
    console.error('Workspace data error:', error);
    return NextResponse.json({ error: 'Failed to load workspace data' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(['super_admin', 'admin', 'hr']);
    if (auth.response) return auth.response;

    const body = await request.json();
    const { action, data } = body;

    // Separation of duties: HR owns review content/calibration artifacts.
    if (String(action).includes('assessment') && auth.session.role !== 'hr') {
      return NextResponse.json(
        { error: 'Only HR can create or modify review assessments. System admins do not have access to private review content.' },
        { status: 403 }
      );
    }

    const db = await getDb();

    // Seed action is destructive/system-level: admin only.
    if (action === 'seed') {
      if (auth.session.role !== 'admin') {
        return NextResponse.json(
          { error: 'Only administrators can restore sample data.', code: 'FORBIDDEN' },
          { status: 403 }
        );
      }
      return seedDatabase(db);
    }
    
    // Create employee
    if (action === 'create-employee') {
      const { employee_code, full_name, email, department, job_title, status, hire_date } = data;
      if (!employee_code || !full_name || !department) {
        return NextResponse.json({ error: 'Enter an employee ID, full name, and department before saving.' }, { status: 400 });
      }
      
      const existing = await db.get(
        'SELECT employee_id FROM employees WHERE employee_code = ?',
        employee_code
      );
      if (existing) {
        return NextResponse.json({ error: 'Employee code already exists' }, { status: 409 });
      }

      const employee = await insertEmployee(db, {
        employee_code,
        employee_name: full_name,
        department,
        job_title,
        status: status || 'Active',
        email,
        hire_date,
      });
      return NextResponse.json({ employee }, { status: 201 });
    }
    
    // Create cycle
    if (action === 'create-cycle') {
      const { name, starts_on, ends_on, status } = data;
      if (!name || !starts_on || !ends_on) {
        return NextResponse.json({ error: 'Enter a cycle name, start date, and end date before saving.' }, { status: 400 });
      }
      if (ends_on < starts_on) {
        return NextResponse.json({ error: 'The end date must be on or after the start date.' }, { status: 400 });
      }

      const id = randomUUID();
      const createdAt = new Date().toISOString();
      
      await db.run(`
        INSERT INTO performance_periods (period_id, name, start_date, end_date, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `, id, name, starts_on, ends_on, status || 'Draft', createdAt);
      
      const cycle = await db.get('SELECT * FROM performance_periods WHERE period_id = ?', id);
      return NextResponse.json({ cycle });
    }
    
    // Create assessment
    if (action === 'create-assessment') {
      const { employee_id, cycle_id, reviewer, overall_score, feedback } = data;
      if (!employee_id || !cycle_id || !reviewer) {
        return NextResponse.json({ error: 'Choose an employee and cycle, and enter a reviewer before saving.' }, { status: 400 });
      }
      const score = Number(overall_score);
      if (!Number.isFinite(score) || score < 0 || score > 100) {
        return NextResponse.json({ error: 'Score must be between 0 and 100.' }, { status: 400 });
      }

      const id = randomUUID();
      const createdAt = new Date().toISOString();
      
      await db.run(`
        INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, id, employee_id, cycle_id, reviewer, score, feedback, createdAt);

      const assessment = await db.get('SELECT * FROM assessments WHERE assessment_id = ?', id);
      return NextResponse.json({ assessment });
    }
    
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error: unknown) {
    console.error('Workspace action error:', error);
    const message = errorMessage(error);
    if (message?.includes('UNIQUE constraint') || message?.includes('already exists')) {
      return NextResponse.json({ error: 'Employee ID or code already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: "The workspace couldn't complete that change. Please try again." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireApiUser(['super_admin', 'admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    const body = await request.json();
    const { type, id, ...rest } = body;

    if (type === 'assessment' && auth.session.role !== 'hr') {
      return NextResponse.json(
        { error: 'Only HR can modify review assessments.' },
        { status: 403 }
      );
    }
    
    if (type === 'employee') {
      const { full_name, email, department, job_title, status, hire_date } = rest;
      
      await db.run(`
        UPDATE employees 
        SET employee_name = ?, email = ?, department = ?, job_title = ?, status = ?, hire_date = ?
        WHERE employee_id = ?
      `, full_name, email, department, job_title, status, hire_date, id);
      
      const employee = await db.get('SELECT * FROM employees WHERE employee_id = ?', id);
      return NextResponse.json({ employee });
    }
    
    if (type === 'cycle') {
      const { status, name, starts_on, ends_on } = rest;
      
      const updates: string[] = [];
      const values: SqlParam[] = [];
      
      if (status !== undefined) {
        updates.push('status = ?');
        values.push(status);
      }
      if (name !== undefined) {
        updates.push('name = ?');
        values.push(name);
      }
      if (starts_on !== undefined) {
        updates.push('start_date = ?');
        values.push(starts_on);
      }
      if (ends_on !== undefined) {
        updates.push('end_date = ?');
        values.push(ends_on);
      }
      
      if (updates.length === 0) {
        return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
      }
      
      values.push(id);
      await db.run(
        `UPDATE performance_periods SET ${updates.join(', ')} WHERE period_id = ?`,
        ...values
      );
      
      const cycle = await db.get('SELECT * FROM performance_periods WHERE period_id = ?', id);
      return NextResponse.json({ cycle });
    }
    
    if (type === 'assessment') {
      const { employee_id, cycle_id, reviewer, overall_score, feedback } = rest;
      
      await db.run(`
        UPDATE assessments 
        SET employee_id = ?, period_id = ?, reviewer = ?, overall_score = ?, comments = ?
        WHERE assessment_id = ?
      `, employee_id, cycle_id, reviewer, overall_score, feedback, id);
      
      const assessment = await db.get('SELECT * FROM assessments WHERE assessment_id = ?', id);
      return NextResponse.json({ assessment });
    }
    
    return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
  } catch (error) {
    console.error('Update error:', error);
    return NextResponse.json({ error: 'Failed to update' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireApiUser(['super_admin', 'admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');
    const id = searchParams.get('id');

    if (type === 'assessment' && auth.session.role !== 'hr') {
      return NextResponse.json(
        { error: 'Only HR can delete review assessments.' },
        { status: 403 }
      );
    }
    
    if (!type || !id) {
      return NextResponse.json({ error: 'Missing type or id' }, { status: 400 });
    }
    
    if (type === 'employee') {
      await db.run('DELETE FROM employees WHERE employee_id = ?', id);
      return NextResponse.json({ success: true });
    }
    
    if (type === 'cycle') {
      // Delete cycle and its assessments
      await db.run('DELETE FROM assessments WHERE period_id = ?', id);
      await db.run('DELETE FROM performance_periods WHERE period_id = ?', id);
      return NextResponse.json({ success: true });
    }
    
    if (type === 'assessment') {
      await db.run('DELETE FROM assessments WHERE assessment_id = ?', id);
      return NextResponse.json({ success: true });
    }
    
    return NextResponse.json({ error: 'Invalid type' }, { status: 400 });
  } catch (error) {
    console.error('Delete error:', error);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}

async function seedDatabase(db: Database) {
  // Create employees table if not exists with correct schema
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

  // Create performance_periods table if not exists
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

  // Create assessments table if not exists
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

  // Insert demo employees with proper UUIDs and column names
  const demoEmployees = [
    { employee_code: 'EMP001', employee_name: 'John Smith', department: 'Engineering', job_title: 'Senior Developer', hire_date: '2020-01-15' },
    { employee_code: 'EMP002', employee_name: 'Sarah Johnson', department: 'Marketing', job_title: 'Marketing Specialist', hire_date: '2021-03-10' },
    { employee_code: 'EMP003', employee_name: 'Michael Chen', department: 'Sales', job_title: 'Sales Executive', hire_date: '2019-06-01' },
    { employee_code: 'EMP004', employee_name: 'Emily Davis', department: 'HR', job_title: 'HR Coordinator', hire_date: '2022-01-20' },
    { employee_code: 'EMP005', employee_name: 'David Wilson', department: 'Engineering', job_title: 'QA Engineer', hire_date: '2020-08-12' },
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

  // Insert demo review cycles
  const demoCycles = [
    { name: 'Q4 2024 Review', start_date: '2024-10-01', end_date: '2024-12-31', status: 'Active' },
    { name: 'Q3 2024 Review', start_date: '2024-07-01', end_date: '2024-09-30', status: 'Completed' },
    { name: 'Q2 2024 Review', start_date: '2024-04-01', end_date: '2024-06-30', status: 'Completed' },
    { name: 'Q1 2024 Review', start_date: '2024-01-01', end_date: '2024-03-31', status: 'Completed' }
  ];

  for (const cycle of demoCycles) {
    await db.run(`
      INSERT OR IGNORE INTO performance_periods (period_id, name, start_date, end_date, status)
      VALUES (?, ?, ?, ?, ?)
    `, randomUUID(), cycle.name, cycle.start_date, cycle.end_date, cycle.status);
  }

  // Get employee IDs for assessments
  const employeeRows = await db.all<DbRow[]>('SELECT employee_id, employee_code FROM employees');
  const periodRows = await db.all<DbRow[]>('SELECT period_id, name FROM performance_periods WHERE status = "Active" OR status = "Completed"');

  // Insert some sample assessments
  const sampleAssessments = [
    { employee_code: 'EMP001', cycle_name: 'Q4 2024 Review', reviewer: 'Admin', overall_score: 85, comments: 'Excellent performance this quarter. Strong leadership qualities demonstrated.' },
    { employee_code: 'EMP002', cycle_name: 'Q4 2024 Review', reviewer: 'Admin', overall_score: 78, comments: 'Good progress on marketing initiatives. Focus on creative output.' },
  ];

  for (const assessment of sampleAssessments) {
    const emp = employeeRows.find((e) => asText(e.employee_code) === assessment.employee_code);
    const cycle = periodRows.find((c) => asText(c.name) === assessment.cycle_name);
    const employeeId = asText(emp?.employee_id);
    const periodId = asText(cycle?.period_id);
    if (employeeId && periodId) {
      await db.run(`
        INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      `, randomUUID(), employeeId, periodId, assessment.reviewer, assessment.overall_score, assessment.comments);
    }
  }

  return NextResponse.json({ success: true, message: 'Sample data seeded' });
}