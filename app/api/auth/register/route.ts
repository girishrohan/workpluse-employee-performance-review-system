import { NextRequest, NextResponse } from 'next/server';
import { createUser, getUserByEmail, countUsersWithRole } from '@/lib/auth/user';
import { hashPassword, validatePasswordStrength } from '@/lib/auth/password';
import { buildSessionPayload, setSession } from '@/lib/auth/session';
import { createToken } from '@/lib/auth/jwt';
import { ensureSeededAccounts, getDb } from '@/lib/db/client';
import { roleRedirect } from '@/lib/auth/roles';
import { loadSystemSettings } from '@/lib/system/settings';
import { recordAuditEvent } from '@/lib/audit/log';
import type { UserRole } from '@/lib/auth/types';

function fail(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

export async function POST(request: NextRequest) {
  try {
    // Keep canonical accounts correct before checking "is there an admin?".
    // A self-service workspace-owner signup is only allowed on a fresh install
    // where no administrator exists at all.
    try {
      await ensureSeededAccounts(await getDb());
    } catch (seedError) {
      console.error('[Register API] Database unavailable during sign-up:', seedError);
      return fail(
        'We can\'t reach the account database right now. Please try again in a moment.',
        'DATABASE_UNAVAILABLE',
        503
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return fail('The sign-up request was malformed. Please try again.', 'INVALID_JSON', 400);
    }

    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const requestedRole = typeof body?.role === 'string' ? body.role.trim() : 'employee';

    if (!email || !password || !name) {
      return fail('Email, password, and name are required', 'MISSING_FIELDS', 400);
    }
    if (name.length < 2) {
      return fail('Please enter your full name.', 'INVALID_NAME', 400);
    }
    if (password.length > 128) {
      return fail('Password is too long.', 'WEAK_PASSWORD', 400);
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return fail('Please enter a valid email address', 'INVALID_EMAIL', 400);
    }

    const system = await loadSystemSettings().catch(() => null);
    const passwordValidation = validatePasswordStrength(password, system?.passwordMinLength ?? 8);
    if (!passwordValidation.valid) {
      return fail(passwordValidation.message ?? 'Choose a stronger password.', 'WEAK_PASSWORD', 400);
    }

    // HR accounts are assigned by an administrator; only "employee" and the
    // first-run "admin" bootstrap can be requested from the public form.
    if (requestedRole !== 'employee' && requestedRole !== 'admin') {
      return fail(
        'Choose either a team member account or, on a fresh install, a workspace owner account.',
        'INVALID_ROLE',
        400
      );
    }

    let role: UserRole = 'employee';
    if (requestedRole === 'admin') {
      const adminCount = await countUsersWithRole('admin');
      if (adminCount > 0) {
        return fail(
          'This workspace already has an administrator. Ask them to create your account, or sign in instead.',
          'ADMIN_ALREADY_EXISTS',
          409
        );
      }
      role = 'admin';
    }

    if (await getUserByEmail(email)) {
      return fail('An account with this email already exists', 'EMAIL_IN_USE', 409);
    }

    const user = await createUser(email, await hashPassword(password), role, name);

    const sessionPayload = buildSessionPayload(user);
    let token: string;
    try {
      token = await createToken(sessionPayload);
    } catch {
      return fail('We could not create your session. Please try again.', 'SESSION_ERROR', 500);
    }

    try {
      await setSession(sessionPayload);
    } catch (sessionError) {
      console.warn('[Register API] setSession warning (non-fatal):', sessionError);
    }

    try {
      const db = await getDb();
      await db.run(`UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, user.id);
    } catch (markErr) {
      console.error('[Register API] Failed to update last_login_at:', markErr);
    }
    await recordAuditEvent({
      actor: { userId: user.id, email: user.email, role: user.role },
      action: 'auth.register_success',
      targetType: 'user',
      targetId: user.id,
      summary: `User registered (${user.email})`,
      metadata: { role: user.role },
    });

    const response = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          full_name: user.full_name,
          employee_code: user.employee_code,
        },
        role: user.role,
        redirectUrl: roleRedirect(user.role),
      },
      { status: 201 }
    );

    response.cookies.set('workpulse_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24,
    });

    return response;
  } catch (error) {
    console.error('Registration error:', error);
    if (error instanceof Error && error.message.includes('already exists')) {
      return fail('An account with this email already exists', 'EMAIL_IN_USE', 409);
    }
    return fail(
      'We couldn\'t create your account. Please check your details and try again.',
      'UNEXPECTED_ERROR',
      500
    );
  }
}
