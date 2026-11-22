import { NextResponse, type NextRequest } from 'next/server';
import { jwtVerify } from 'jose';
import { SESSION_COOKIE } from './lib/auth/constants';
import { getOptionalAuthSecret } from './lib/auth/secret';
import { isUserRole, rolesForPath, roleRedirect } from './lib/auth/roles';
import type { UserRole } from './lib/auth/types';

const ALGORITHM = 'HS256';

interface ProxyUser {
  userId: string;
  email: string;
  role: UserRole;
}

function parseCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === SESSION_COOKIE) return decodeURIComponent(value.join('='));
  }
  return null;
}

async function readSession(request: NextRequest): Promise<ProxyUser | null> {
  const secret = getOptionalAuthSecret();
  if (!secret) return null;

  const token = parseCookie(request.headers.get('cookie'));
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: [ALGORITHM],
    });
    if (!payload.userId || !payload.email || !isUserRole(payload.role)) return null;
    return {
      userId: String(payload.userId),
      email: String(payload.email),
      role: payload.role,
    };
  } catch {
    return null;
  }
}

function forbiddenRedirect(request: NextRequest, role: UserRole, pathname: string) {
  const url = request.nextUrl.clone();
  // Employees do not have a workspace-settings page; send them to their own
  // account page instead of the general dashboard.
  url.pathname = pathname === '/settings' && role === 'employee' ? '/profile' : roleRedirect(role);
  url.search = '';
  url.searchParams.set('error', 'FORBIDDEN');
  url.searchParams.set(
    'message',
    'Your role does not have access to that page. You were redirected to your workspace.'
  );
  return NextResponse.redirect(url);
}

/**
 * Optimistic routing guard. The authoritative checks live in the server DAL
 * (`lib/auth/dal.ts`) and in each Route Handler, because a JWT can be valid
 * even after an account was deactivated or its role changed.
 */
export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const user = await readSession(request);
  const allowedRoles = rolesForPath(pathname);

  if (allowedRoles && !user) {
    const url = request.nextUrl.clone();
    url.pathname = '/auth/login';
    url.search = '';
    if (pathname !== '/' && !pathname.startsWith('/auth')) {
      url.searchParams.set('next', `${pathname}${request.nextUrl.search}`);
    }
    return NextResponse.redirect(url);
  }

  if (allowedRoles && user && !allowedRoles.includes(user.role)) {
    return forbiddenRedirect(request, user.role, pathname);
  }

  if ((pathname === '/auth/login' || pathname === '/auth/sign-up') && user) {
    const url = request.nextUrl.clone();
    url.pathname = roleRedirect(user.role);
    url.search = '';
    return NextResponse.redirect(url);
  }

  // Pass identity downstream only from the verified token. Never trust an
  // x-user-* header supplied by the browser.
  const requestHeaders = new Headers(request.headers);
  for (const header of ['x-user-id', 'x-user-email', 'x-user-role']) {
    requestHeaders.delete(header);
  }
  if (user) {
    requestHeaders.set('x-user-id', user.userId);
    requestHeaders.set('x-user-email', user.email);
    requestHeaders.set('x-user-role', user.role);
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: [
    /*
     * Match application routes only. API routes enforce their own auth in
     * Route Handlers so they can return JSON 401/403 instead of a redirect.
     */
    '/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
