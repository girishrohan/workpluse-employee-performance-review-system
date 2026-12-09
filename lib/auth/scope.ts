import 'server-only';
import { getDb } from '../db/client';
import type { UserRole } from './types';

export interface DataScope {
  /** Admin/HR see the whole workspace; employees see only their record + direct reports. */
  isWide: boolean;
  /** Empty when isWide is true. */
  employeeIds: string[];
  ownEmployeeId: string | null;
  /** Department a manager leads; null for other roles. */
  department: string | null;
}

/**
 * Resolve which employee records a session may read.
 * Admin and HR are workspace-wide. Managers see every employee in the
 * department they lead. Employees are linked to their employee record through
 * `users.employee_code` and may also see direct reports via
 * `employees.manager_employee_id` (team hierarchy).
 */
export async function getDataScope(session: {
  role: UserRole;
  employeeCode: string | null;
}): Promise<DataScope> {
  if (session.role === 'admin' || session.role === 'hr') {
    return { isWide: true, employeeIds: [], ownEmployeeId: null, department: null };
  }

  const scope: DataScope = {
    isWide: false,
    employeeIds: [],
    ownEmployeeId: null,
    department: null,
  };
  if (!session.employeeCode) return scope;

  try {
    const db = await getDb();
    const own = await db.get<{ employee_id: string; department: string | null }>(
      'SELECT employee_id, department FROM employees WHERE employee_code = ?',
      session.employeeCode
    );
    if (!own) return scope;

    scope.ownEmployeeId = own.employee_id;

    if (session.role === 'manager') {
      scope.department = own.department ?? null;
      if (!scope.department) return scope;

      const members = await db.all<{ employee_id: string }[]>(
        'SELECT employee_id FROM employees WHERE department = ?',
        scope.department
      );
      scope.employeeIds = members
        .map((row) => row.employee_id)
        .filter((id): id is string => Boolean(id));
      if (!scope.employeeIds.includes(own.employee_id)) {
        scope.employeeIds.push(own.employee_id);
      }
      return scope;
    }

    scope.employeeIds.push(own.employee_id);

    const reports = await db.all<{ employee_id: string }[]>(
      'SELECT employee_id FROM employees WHERE manager_employee_id = ?',
      own.employee_id
    );
    for (const report of reports) {
      if (report.employee_id && !scope.employeeIds.includes(report.employee_id)) {
        scope.employeeIds.push(report.employee_id);
      }
    }
  } catch (error) {
    // If hierarchy columns are not available yet, fail closed to own record.
    console.error('[Scope] Failed to resolve employee data scope:', error);
  }

  return scope;
}

/** Build a `WHERE` clause + args for employee-scoped queries. */
export function employeeScopeSql(scope: DataScope, column = 'employee_id'): {
  clause: string;
  args: string[];
} {
  if (scope.isWide) return { clause: '', args: [] };
  if (scope.employeeIds.length === 0) return { clause: ' WHERE 1 = 0', args: [] };
  const placeholders = scope.employeeIds.map(() => '?').join(', ');
  return { clause: ` WHERE ${column} IN (${placeholders})`, args: scope.employeeIds };
}
