import type { UserRole } from './types';

export const ROLES: readonly UserRole[] = ['super_admin', 'admin', 'hr', 'manager', 'employee'] as const;

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin (IT)',
  admin: 'Administrator',
  hr: 'HR partner',
  manager: 'Department manager',
  employee: 'Employee',
};

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Where a user lands after a successful sign-in or sign-up. */
export function roleRedirect(role: UserRole): string {
  return role === 'hr' ? '/employees' : '/dashboard';
}

/** System/IT admin: manages identity, access, security, integrations, audit. */
export function isSystemAdmin(role: UserRole): boolean {
  return role === 'super_admin' || role === 'admin';
}

/** People directory / employee records. System admins and HR are org-wide;
 *  managers are limited to the department they lead (see `lib/auth/scope.ts`). */
export function canViewDirectory(role: UserRole): boolean {
  return isSystemAdmin(role) || role === 'hr' || role === 'manager';
}

/** Create, edit and delete employees / cycles / assessments. */
export function canWriteWorkspaceData(role: UserRole): boolean {
  return role === 'admin' || role === 'hr';
}

/**
 * Review/workspace defaults (name, cycle defaults, KPI weights). Owned by HR.
 * System admins can view but do not own review policy.
 */
export function canManageWorkspaceSettings(role: UserRole): boolean {
  return role === 'hr';
}

/** System configuration: security, integrations, branding, retention. */
export function canManageSystemSettings(role: UserRole): boolean {
  return isSystemAdmin(role);
}

/** Privileged audit log visibility. System admins only. */
export function canViewAuditLogs(role: UserRole): boolean {
  return isSystemAdmin(role);
}

/**
 * Private review scores/evaluation content. Restricted from IT/Super Admin by
 * default; HR owns review content and employees/managers see only their scoped data.
 */
export function canViewReviewContent(role: UserRole): boolean {
  return role === 'hr' || role === 'manager' || role === 'employee';
}

/** User accounts, role assignment, org hierarchy, activation. System admins. */
export function canManageUsers(role: UserRole): boolean {
  return isSystemAdmin(role);
}

/** Restore sample / seed data. System admins only. */
export function canSeedWorkspace(role: UserRole): boolean {
  return isSystemAdmin(role);
}

/**
 * Attendance is self-service for employees, HR partners, and department
 * managers. Administrators review organization-wide attendance instead of
 * checking themselves in.
 */
export function canMarkAttendance(role: UserRole): boolean {
  return role === 'employee' || role === 'hr' || role === 'manager';
}

/** Leave applications are submitted by employees, HR partners, and managers. */
export function canApplyLeave(role: UserRole): boolean {
  return role === 'employee' || role === 'hr' || role === 'manager';
}

/** Only an administrator reviews and approves leave requests. */
export function canReviewLeave(role: UserRole): boolean {
  return role === 'admin';
}

/** Organization-wide attendance tracker. System admins only. */
export function canViewOrgAttendance(role: UserRole): boolean {
  return isSystemAdmin(role);
}

/** Department-scoped manager dashboard (headcount, performance, attendance). */
export function canViewManagerDashboard(role: UserRole): boolean {
  return role === 'manager';
}

/**
 * Department task assignment is a manager-only capability. Administrators and
 * HR partners are deliberately excluded from this module: they keep their own
 * org-wide tooling, while task assignment stays with the person who leads the
 * team day to day.
 */
export function canAssignDepartmentTasks(role: UserRole): boolean {
  return role === 'manager';
}

/** The Tasks module is visible to department managers, employees, and administrators. */
export function canViewTasksModule(role: UserRole): boolean {
  return role === 'manager' || role === 'employee' || role === 'admin';
}

/**
 * Route access used by the optimistic proxy check. The authoritative checks
 * still live in the DAL (pages) and route handlers.
 */
export const PROTECTED_ROUTES: ReadonlyArray<{ prefix: string; roles: readonly UserRole[] }> = [
  { prefix: '/dashboard', roles: ROLES },
  { prefix: '/employees', roles: ['admin', 'hr', 'manager'] },
  { prefix: '/recruitment', roles: ['hr'] },
  { prefix: '/cycles', roles: ROLES },
  { prefix: '/assessments', roles: ROLES },
  { prefix: '/attendance', roles: ROLES },
  { prefix: '/tasks', roles: ['admin', 'manager', 'employee'] },
  { prefix: '/settings', roles: ROLES },
  { prefix: '/profile', roles: ROLES },
];

export function rolesForPath(pathname: string): readonly UserRole[] | null {
  const match = PROTECTED_ROUTES.find(
    (route) => pathname === route.prefix || pathname.startsWith(`${route.prefix}/`)
  );
  return match?.roles ?? null;
}
