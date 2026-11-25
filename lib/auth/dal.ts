import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { getSession } from './session';
import { getUserById } from './user';
import { isUserRole, roleRedirect } from './roles';
import type { UserRole } from './types';

/** Session data that has been re-validated against the user table. */
export interface VerifiedSession {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
  employeeCode: string | null;
  iat: number;
  exp: number;
}

/**
 * Authoritative session check. Reads the signed cookie, validates its shape,
 * then re-checks the account in the database so deactivated users and role
 * changes take effect immediately (not only after the token expires).
 *
 * Memoized per React render pass; route handlers call it once per request.
 */
export const verifySession = cache(async (): Promise<VerifiedSession | null> => {
  const session = await getSession();
  if (!session?.userId || !isUserRole(session.role)) return null;

  try {
    const user = await getUserById(session.userId);
    if (!user || Number(user.is_active ?? 1) === 0) return null;
    if (user.role !== session.role) return null;

    // A password reset (or change) bumps this version, which rejects every
    // session cookie issued before the change — including on other devices.
    if (user.password_changed_at && session.passwordVersion !== user.password_changed_at) {
      return null;
    }

    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      fullName: user.full_name,
      employeeCode: user.employee_code ?? null,
      iat: session.iat,
      exp: session.exp,
    };
  } catch (error) {
    console.error('[DAL] Failed to verify session against the database:', error);
    return null;
  }
});

/** Server Component / page guard. Redirects unauthenticated visitors. */
export async function requireSession(): Promise<VerifiedSession> {
  const session = await verifySession();
  if (!session) redirect('/auth/login');
  return session;
}

/** Server Component guard for role-restricted pages. */
export async function requirePageRole(roles: readonly UserRole[]): Promise<VerifiedSession> {
  const session = await requireSession();
  if (!roles.includes(session.role)) redirect(roleRedirect(session.role));
  return session;
}
