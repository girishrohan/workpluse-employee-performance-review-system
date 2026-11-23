import 'server-only';
import { getDb } from './db/client';
import type { UserRole } from './auth/types';
import type {
  ProfileEmployee,
  ProfileFeedback,
  ProfilePerson,
  ProfileSummary,
} from './profile/types';

type Row = Record<string, unknown>;

const EMPTY_SUMMARY: ProfileSummary = {
  employee: null,
  feedback: [],
  averageScore: null,
};

function asString(value: unknown, fallback = ''): string {
  return value === null || value === undefined ? fallback : String(value);
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asId(value: unknown): string | number | null {
  if (typeof value === 'string' || typeof value === 'number') return value;
  return null;
}

function safeDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T00:00:00Z`)
    : new Date(raw);

  return Number.isNaN(date.getTime()) ? null : raw;
}

function toPerson(row: Row): ProfilePerson | null {
  const name = asString(row.employee_name ?? row.full_name).trim();
  const code = asString(row.employee_code).trim();
  if (!name && !code) return null;

  return {
    name: name || code,
    code,
    jobTitle: asString(row.job_title ?? row.designation).trim() || null,
  };
}

/**
 * Build the signed-in user's personal profile view. Employees are linked to an
 * employee record through `users.employee_code`; only that record, its manager
 * and its direct reports are exposed here.
 */
export async function getProfileSummary(session: {
  role: UserRole;
  email: string;
  employeeCode: string | null;
}): Promise<ProfileSummary> {
  if (!session.employeeCode) return EMPTY_SUMMARY;

  try {
    const db = await getDb();
    const row = await db.get<Row>(
      `SELECT
         e.employee_id,
         e.employee_code,
         e.employee_name,
         e.department,
         e.job_title,
         e.status,
         e.hire_date,
         e.email,
         e.experience_years,
         m.employee_name AS manager_name,
         m.employee_code AS manager_code,
         m.job_title AS manager_job_title
       FROM employees e
       LEFT JOIN employees m ON m.employee_id = e.manager_employee_id
       WHERE e.employee_code = ?
       LIMIT 1`,
      session.employeeCode
    );

    if (!row) return EMPTY_SUMMARY;

    const employeeId = asId(row.employee_id);
    if (employeeId === null) return EMPTY_SUMMARY;

    const reportRows = await db.all<Row[]>(
      `SELECT employee_name, employee_code, job_title
       FROM employees
       WHERE manager_employee_id = ?
       ORDER BY employee_name ASC
       LIMIT 6`,
      employeeId
    );

    let assessmentRows: Row[] = [];
    try {
      assessmentRows = await db.all<Row[]>(
        `SELECT
           a.assessment_id,
           a.overall_score,
           a.comments,
           a.created_at,
           a.reviewer,
           p.name AS cycle_name
         FROM assessments a
         LEFT JOIN performance_periods p ON p.period_id = a.period_id
         WHERE a.employee_id = ?
         ORDER BY a.created_at DESC
         LIMIT 6`,
        employeeId
      );
    } catch (error) {
      console.warn('[Profile] Could not load assessment history:', error);
    }

    const feedback: ProfileFeedback[] = assessmentRows.map((item) => ({
      id: asString(item.assessment_id),
      cycleName: asString(item.cycle_name, 'Review cycle'),
      reviewer: asString(item.reviewer, 'Reviewer'),
      score: asNumber(item.overall_score),
      feedback: asString(item.comments).trim(),
      createdAt: safeDate(item.created_at),
    }));

    const scores = feedback.map((item) => item.score).filter((score) => Number.isFinite(score));
    const averageScore = scores.length
      ? Math.round((scores.reduce((total, score) => total + score, 0) / scores.length) * 10) / 10
      : null;

    const manager = row.manager_name || row.manager_code
      ? {
          name: asString(row.manager_name, asString(row.manager_code, 'Manager')),
          code: asString(row.manager_code),
          jobTitle: asString(row.manager_job_title).trim() || null,
        }
      : null;

    const employee: ProfileEmployee = {
      name: asString(row.employee_name, session.email.split('@')[0]),
      code: asString(row.employee_code, session.employeeCode),
      jobTitle: asString(row.job_title ?? row.designation).trim() || null,
      email: row.email ? asString(row.email) : session.email,
      department: asString(row.department, 'Not assigned'),
      status: asString(row.status, 'Active'),
      hireDate: safeDate(row.hire_date),
      experienceYears: asNumber(row.experience_years),
      manager,
      directReports: reportRows
        .map(toPerson)
        .filter((person): person is ProfilePerson => person !== null),
    };

    return { employee, feedback, averageScore };
  } catch (error) {
    console.error('[Profile] Failed to build profile summary:', error);
    return EMPTY_SUMMARY;
  }
}
