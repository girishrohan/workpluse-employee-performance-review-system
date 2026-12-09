import 'server-only';
import { getDb } from '@/lib/db/client';
import type { VerifiedSession } from '@/lib/auth/dal';
import { ATTENDANCE_TIMEZONE, getAdminAttendance, officeNow } from '@/lib/attendance/service';
import type {
  ManagerCycle,
  ManagerDashboardPayload,
  ManagerPendingReview,
  ManagerReview,
  ManagerRoleCounts,
  ManagerRosterRow,
} from './types';

type ManagerEmployeeRow = {
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
  job_title: string | null;
  status: string | null;
};

type DepartmentEmployeeRow = {
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
  job_title: string | null;
  status: string | null;
};

type RoleCountRow = { role: string | null; count: number | string | null };

type CycleRow = {
  period_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
};

type AssessmentRow = {
  assessment_id: string;
  employee_id: string;
  period_id: string | null;
  reviewer: string | null;
  overall_score: number | string | null;
  comments: string | null;
  created_at: string | null;
  employee_name: string | null;
  employee_code: string | null;
  cycle_name: string | null;
};

type StatusCountRow = { status: string | null; count: number | string | null };

function asNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function statusBucket(status: unknown): 'active' | 'onLeave' | 'inactive' {
  const value = String(status ?? '').trim().toLowerCase();
  if (!value) return 'active';
  if (value.includes('leave')) return 'onLeave';
  if (value.includes('inactive') || value.includes('terminated')) return 'inactive';
  return 'active';
}

async function resolveManagerEmployee(
  db: Awaited<ReturnType<typeof getDb>>,
  session: VerifiedSession
): Promise<ManagerEmployeeRow | undefined> {
  if (session.employeeCode) {
    const byCode = await db.get<ManagerEmployeeRow>(
      `SELECT employee_id, employee_code, employee_name, department, job_title, status
         FROM employees
        WHERE employee_code = ?`,
      session.employeeCode
    );
    if (byCode) return byCode;
  }

  return db.get<ManagerEmployeeRow>(
    `SELECT employee_id, employee_code, employee_name, department, job_title, status
       FROM employees
      WHERE LOWER(email) = LOWER(?)
      ORDER BY created_at ASC
      LIMIT 1`,
    session.email
  );
}

function emptyPayload(department: string | null, managerName: string): ManagerDashboardPayload {
  const now = officeNow();
  return {
    department,
    managerName,
    timezone: ATTENDANCE_TIMEZONE,
    generatedAt: new Date().toISOString(),
    headcount: {
      total: 0,
      active: 0,
      onLeave: 0,
      inactive: 0,
      byRole: { admin: 0, hr: 0, manager: 0, employee: 0 },
    },
    performance: {
      averageScore: null,
      reviewCount: 0,
      reviewedEmployees: 0,
      pendingReviews: 0,
      activeCycle: null,
    },
    attendance: {
      date: now.date,
      present: 0,
      late: 0,
      absent: 0,
      onLeave: 0,
      total: 0,
      rate: 0,
      monthPresent: 0,
      monthLate: 0,
      monthRecords: 0,
    },
    leave: { pending: 0, approved: 0, rejected: 0 },
    roster: [],
    recentReviews: [],
    pendingReviewList: [],
  };
}

/**
 * Department-scoped metrics for a manager's dashboard.
 *
 * The manager's own employee record (linked through `users.employee_code`)
 * determines the department. Every query below is filtered to that department
 * so a manager never sees another team's headcount, reviews, or attendance.
 */
export async function getManagerDashboard(
  session: VerifiedSession
): Promise<ManagerDashboardPayload> {
  const db = await getDb();
  const manager = await resolveManagerEmployee(db, session);
  const managerName = manager?.employee_name ?? session.fullName;

  if (!manager?.department) {
    return emptyPayload(null, managerName);
  }

  const department = manager.department;
  const now = officeNow();
  const monthStart = `${now.date.slice(0, 7)}-01`;

  try {
    const [employees, roleRows, cycle, assessments, monthStatusRows, tracker] = await Promise.all([
      db.all<DepartmentEmployeeRow[]>(
        `SELECT employee_id, employee_code, employee_name, department, job_title, status
           FROM employees
          WHERE department = ?
          ORDER BY employee_name ASC`,
        department
      ),
      db.all<RoleCountRow[]>(
        `SELECT LOWER(u.role) AS role, COUNT(DISTINCT e.employee_id) AS count
           FROM employees e
           JOIN users u
             ON u.employee_code = e.employee_code
             OR LOWER(u.email) = LOWER(e.email)
          WHERE e.department = ?
          GROUP BY LOWER(u.role)`,
        department
      ),
      db.get<CycleRow>(
        `SELECT period_id, name, start_date, end_date
           FROM performance_periods
          WHERE status = 'Active'
          ORDER BY start_date DESC
          LIMIT 1`
      ),
      db.all<AssessmentRow[]>(
        `SELECT a.assessment_id, a.employee_id, a.period_id, a.reviewer,
                a.overall_score, a.comments, a.created_at,
                e.employee_name, e.employee_code, p.name AS cycle_name
           FROM assessments a
           JOIN employees e ON e.employee_id = a.employee_id
           LEFT JOIN performance_periods p ON p.period_id = a.period_id
          WHERE e.department = ?
          ORDER BY a.created_at DESC
          LIMIT 200`,
        department
      ),
      db.all<StatusCountRow[]>(
        `SELECT status, COUNT(*) AS count
           FROM attendance
          WHERE department = ? AND work_date >= ? AND work_date <= ?
          GROUP BY status`,
        department,
        monthStart,
        now.date
      ),
      getAdminAttendance({ department }),
    ]);

    const byRole: ManagerRoleCounts = { admin: 0, hr: 0, manager: 0, employee: 0 };
    let linked = 0;
    for (const row of roleRows) {
      const role = String(row.role ?? '').toLowerCase();
      const count = asNumber(row.count);
      if (role === 'admin' || role === 'hr' || role === 'manager' || role === 'employee') {
        byRole[role] += count;
        linked += count;
      }
    }
    // Employees without a linked login still belong to the department roster.
    byRole.employee += Math.max(0, employees.length - linked);

    let active = 0;
    let onLeave = 0;
    let inactive = 0;
    for (const employee of employees) {
      const bucket = statusBucket(employee.status);
      if (bucket === 'onLeave') onLeave += 1;
      else if (bucket === 'inactive') inactive += 1;
      else active += 1;
    }

    const scored = assessments
      .map((row) => asNumber(row.overall_score, Number.NaN))
      .filter((score) => Number.isFinite(score));
    const averageScore = scored.length
      ? Math.round(scored.reduce((sum, score) => sum + score, 0) / scored.length)
      : null;

    const reviewedEmployees = new Set(
      assessments.map((row) => String(row.employee_id)).filter(Boolean)
    ).size;

    const activeCycle: ManagerCycle | null = cycle
      ? {
          id: cycle.period_id,
          name: cycle.name,
          startsOn: cycle.start_date,
          endsOn: cycle.end_date,
        }
      : null;

    const activeEmployees = employees.filter(
      (employee) => statusBucket(employee.status) === 'active'
    );
    const assessedThisCycle = new Set(
      (cycle
        ? assessments.filter((row) => row.period_id === cycle.period_id)
        : []
      ).map((row) => String(row.employee_id))
    );

    const pendingReviewList: ManagerPendingReview[] = activeCycle
      ? activeEmployees
          .filter((employee) => !assessedThisCycle.has(String(employee.employee_id)))
          .map((employee) => ({
            employeeId: String(employee.employee_id),
            employeeName: employee.employee_name,
            employeeCode: employee.employee_code,
            jobTitle: employee.job_title ?? '',
          }))
      : [];

    const recentReviews: ManagerReview[] = assessments.slice(0, 6).map((row) => ({
      id: String(row.assessment_id),
      employeeId: String(row.employee_id),
      employeeName: row.employee_name ?? 'Employee removed',
      employeeCode: row.employee_code ?? '—',
      reviewer: row.reviewer ?? '—',
      score: asNumber(row.overall_score),
      cycleName: row.cycle_name,
      createdAt: row.created_at,
    }));

    let monthPresent = 0;
    let monthLate = 0;
    let monthRecords = 0;
    for (const row of monthStatusRows) {
      const count = asNumber(row.count);
      monthRecords += count;
      const status = String(row.status ?? '').toLowerCase();
      if (status === 'present') monthPresent += count;
      else if (status === 'late') monthLate += count;
    }

    const employeeById = new Map(
      employees.map((employee) => [String(employee.employee_id), employee])
    );
    const roster: ManagerRosterRow[] = tracker.roster.map((row) => ({
      employeeId: row.employeeId,
      employeeCode: row.employeeCode,
      employeeName: row.employeeName,
      jobTitle: employeeById.get(String(row.employeeId))?.job_title ?? '',
      status: row.status,
      checkInTime: row.checkInTime,
    }));

    const departmentLeaves = tracker.leaves;

    return {
      department,
      managerName,
      timezone: ATTENDANCE_TIMEZONE,
      generatedAt: new Date().toISOString(),
      headcount: {
        total: employees.length,
        active,
        onLeave,
        inactive,
        byRole,
      },
      performance: {
        averageScore,
        reviewCount: assessments.length,
        reviewedEmployees,
        pendingReviews: pendingReviewList.length,
        activeCycle,
      },
      attendance: {
        date: tracker.date,
        present: tracker.counts.present,
        late: tracker.counts.late,
        absent: tracker.counts.absent,
        onLeave: tracker.counts.onLeave,
        total: tracker.counts.total,
        rate: tracker.counts.rate,
        monthPresent,
        monthLate,
        monthRecords,
      },
      leave: {
        pending: departmentLeaves.filter((leave) => leave.status === 'Pending').length,
        approved: departmentLeaves.filter((leave) => leave.status === 'Approved').length,
        rejected: departmentLeaves.filter((leave) => leave.status === 'Rejected').length,
      },
      roster,
      recentReviews,
      pendingReviewList,
    };
  } catch (error) {
    console.error('[Manager Dashboard] Failed to build department metrics:', error);
    return emptyPayload(department, managerName);
  }
}
