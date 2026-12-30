import { NextRequest, NextResponse } from 'next/server';
import { getUserByEmail } from '@/lib/auth/user';
import { verifyPassword } from '@/lib/auth/password';
import { createToken } from '@/lib/auth/jwt';
import { buildSessionPayload, setSession } from '@/lib/auth/session';
import { getDb, ensureSeededAccountsOnce, isTursoAuthError } from '@/lib/db/client';
import { isUserRole, roleRedirect } from '@/lib/auth/roles';
import { recordAuditEvent } from '@/lib/audit/log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function errorResponse(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, code }, { status });
}

export async function POST(request: NextRequest) {
  try {
    // 1. Connect and initialize the database. Schema migration + seeding run
    //    once per cold start inside getDb() behind a concurrency lock.
    let db;
    try {
      db = await getDb();
    } catch (dbInitError) {
      console.error('[Auth API] Database connection error during login:', dbInitError);
      if (isTursoAuthError(dbInitError)) {
        return errorResponse(
          'Database authentication failed (HTTP 401). TURSO_AUTH_TOKEN is invalid, expired, or mismatched with TURSO_DATABASE_URL. Update the token and redeploy.',
          'TURSO_AUTH_FAILED',
          401
        );
      }
      return errorResponse(
        'The account database is unavailable right now. Please try again in a moment.',
        'DATABASE_UNAVAILABLE',
        503
      );
    }

    // Best-effort retry only if cold-start account seeding has not completed
    // in this instance yet. Never block sign-in on a seeding hiccup when the
    // database itself is reachable.
    try {
      await ensureSeededAccountsOnce(db);
    } catch (seedError) {
      console.error('[Auth API] Auto-seeding error during login (continuing):', seedError);
    }

    // 2. Parse and validate the request body.
    let body: any;
    try {
      body = await request.json();
    } catch (parseError) {
      console.error('[Auth API] Failed to parse JSON request body:', parseError);
      return errorResponse(
        'The sign-in request was malformed. Please try again.',
        'INVALID_JSON',
        400
      );
    }

    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !password) {
      return errorResponse(
        'Enter both your email address and password.',
        'MISSING_FIELDS',
        400
      );
    }

    const normalizedEmail = email.toLowerCase();

    // 3. Retrieve the account.
    let user;
    try {
      user = await getUserByEmail(normalizedEmail);
    } catch (dbError) {
      console.error(`[Auth API] Database query error fetching user (${normalizedEmail}):`, dbError);
      if (isTursoAuthError(dbError)) {
        return errorResponse(
          'Database authentication failed (HTTP 401). TURSO_AUTH_TOKEN is invalid, expired, or mismatched with TURSO_DATABASE_URL. Update the token and redeploy.',
          'TURSO_AUTH_FAILED',
          401
        );
      }
      return errorResponse(
        'We could not reach the account database. Please try again in a moment.',
        'DATABASE_UNAVAILABLE',
        503
      );
    }

    if (!user) {
      console.warn(`[Auth API] Login failed: no account found for ${normalizedEmail}`);
      return errorResponse(
        'No account was found for that email address. Check the spelling or ask your administrator to invite you.',
        'ACCOUNT_NOT_FOUND',
        404
      );
    }

    // 4. Reject inactive or half-configured accounts with a clear reason.
    if (user.is_active === 0) {
      console.warn(`[Auth API] Login blocked: inactive account ${normalizedEmail}`);
      return errorResponse(
        'This account is inactive. Ask a workspace administrator to reactivate it.',
        'ACCOUNT_INACTIVE',
        403
      );
    }

    if (!user.password_hash || !isUserRole(user.role)) {
      console.error(`[Auth API] Login blocked: account ${normalizedEmail} is not configured`);
      return errorResponse(
        'This account has not finished setup. Ask an administrator to reset its password.',
        'ACCOUNT_NOT_CONFIGURED',
        403
      );
    }

    // 5. Verify the submitted password.
    let isPasswordValid = false;
    try {
      isPasswordValid = await verifyPassword(password, user.password_hash);
    } catch (bcryptError) {
      console.error(`[Auth API] Password verification error for ${normalizedEmail}:`, bcryptError);
      return errorResponse(
        'We could not verify your password right now. Please try again.',
        'AUTH_SERVICE_ERROR',
        500
      );
    }

    if (!isPasswordValid) {
      console.warn(`[Auth API] Login failed: password mismatch for ${normalizedEmail}`);
      await recordAuditEvent({
        actor: { userId: user.id, email: user.email, role: user.role },
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: user.id,
        summary: `Failed login (invalid password) for ${user.email}`,
        metadata: { reason: 'INVALID_CREDENTIALS' },
      });
      return errorResponse(
        'That email and password do not match. Check your credentials and try again.',
        'INVALID_CREDENTIALS',
        401
      );
    }

    // 6. Build and sign the session, including the password version so a
    //    reset can invalidate this cookie on every device.
    const sessionPayload = buildSessionPayload(user);

    let token: string;
    try {
      token = await createToken(sessionPayload);
    } catch (jwtError) {
      console.error('[Auth API] JWT signing error during login:', jwtError);
      return errorResponse(
        'We could not create your session. Please try again.',
        'SESSION_ERROR',
        500
      );
    }

    // Persist through the cookie helper when available. The explicit cookie
    // below is still the source of truth for the response.
    try {
      await setSession(sessionPayload);
    } catch (sessionError) {
      console.warn('[Auth API] setSession warning (non-fatal):', sessionError);
    }

    const redirectUrl = roleRedirect(user.role);

    // Best-effort: last-login marker + audit trail (never blocks sign-in).
    try {
      await db.run(`UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, user.id);
    } catch (markErr) {
      console.error('[Auth API] Failed to update last_login_at:', markErr);
    }
    await recordAuditEvent({
      actor: { userId: user.id, email: user.email, role: user.role },
      action: 'auth.login_success',
      targetType: 'user',
      targetId: user.id,
      summary: `User signed in (${user.email})`,
      metadata: { role: user.role },
    });

    const response = NextResponse.json({
      success: true,
      redirectUrl,
      role: user.role,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        full_name: user.full_name,
      },
    });

    response.cookies.set('workpulse_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24, // 24 hours
    });

    console.log(
      `[Auth API] Successfully authenticated: ${normalizedEmail} (Role: ${user.role})`
    );
    return response;
  } catch (unhandledError) {
    console.error('[Auth API] Unexpected unhandled error in login route:', unhandledError);
    return errorResponse(
      'An unexpected error occurred during login. Please try again.',
      'UNEXPECTED_ERROR',
      500
    );
  }
}
