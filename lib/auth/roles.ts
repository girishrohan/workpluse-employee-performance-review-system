import type { UserRole } from './types';

export const ROLES: readonly UserRole[] = ['admin', 'hr', 'employee'] as const;

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrator',
  hr: 'HR partner',
  employee: 'Employee',
};

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Where a user lands after a successful sign-in or sign-up. */
export function roleRedirect(role: UserRole): string {
  return role === 'hr' ? '/employees' : '/dashboard';
}

/** People directory / employee records are org-wide: admin + HR only. */
export function canViewDirectory(role: UserRole): boolean {
  return role === 'admin' || role === 'hr';
}

/** Create, edit and delete employees / cycles / assessments. */
export function canWriteWorkspaceData(role: UserRole): boolean {
  return role === 'admin' || role === 'hr';
}

/** Workspace name, review defaults and KPI weights. */
export function canManageWorkspaceSettings(role: UserRole): boolean {
  return role === 'admin' || role === 'hr';
}

/** User accounts, role assignment and activation. Admin only. */
export function canManageUsers(role: UserRole): boolean {
  return role === 'admin';
}

/** Restore sample / seed data. Admin only. */
export function canSeedWorkspace(role: UserRole): boolean {
  return role === 'admin';
}

/**
 * Attendance is self-service for employees and HR partners. Administrators
 * review organization-wide attendance instead of checking themselves in.
 */
export function canMarkAttendance(role: UserRole): boolean {
  return role === 'employee' || role === 'hr';
}

/** Leave applications are submitted by employees and HR partners. */
export function canApplyLeave(role: UserRole): boolean {
  return role === 'employee' || role === 'hr';
}

/** Only an administrator reviews and approves leave requests. */
export function canReviewLeave(role: UserRole): boolean {
  return role === 'admin';
}

/** Organization-wide attendance tracker. Admin only. */
export function canViewOrgAttendance(role: UserRole): boolean {
  return role === 'admin';
}

/**
 * Route access used by the optimistic proxy check. The authoritative checks
 * still live in the DAL (pages) and route handlers.
 */
export const PROTECTED_ROUTES: ReadonlyArray<{ prefix: string; roles: readonly UserRole[] }> = [
  { prefix: '/dashboard', roles: ROLES },
  { prefix: '/employees', roles: ['admin', 'hr'] },
  { prefix: '/cycles', roles: ROLES },
  { prefix: '/assessments', roles: ROLES },
  { prefix: '/attendance', roles: ROLES },
  { prefix: '/settings', roles: ROLES },
  { prefix: '/profile', roles: ROLES },
];

export function rolesForPath(pathname: string): readonly UserRole[] | null {
  const match = PROTECTED_ROUTES.find(
    (route) => pathname === route.prefix || pathname.startsWith(`${route.prefix}/`)
  );
  return match?.roles ?? null;
}
