import { NextRequest, NextResponse } from 'next/server';
import { clearSession } from '@/lib/auth/session';
import { resetPasswordWithToken } from '@/lib/auth/password-reset';

function fail(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, code }, { status });
}

const ERROR_RESPONSES: Record<
  string,
  { message: string; code: string; status: number }
> = {
  INVALID_TOKEN: {
    message: 'This reset link is invalid or has already been used. Request a new one.',
    code: 'INVALID_TOKEN',
    status: 400,
  },
  EXPIRED_TOKEN: {
    message: 'This reset link has expired. Request a new one.',
    code: 'EXPIRED_TOKEN',
    status: 400,
  },
  WEAK_PASSWORD: {
    message: 'Password must be at least 8 characters long.',
    code: 'WEAK_PASSWORD',
    status: 400,
  },
  DATABASE_UNAVAILABLE: {
    message: 'We cannot update your password right now. Please try again in a moment.',
    code: 'DATABASE_UNAVAILABLE',
    status: 503,
  },
};

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('The reset request was malformed. Please try again.', 'INVALID_JSON', 400);
  }

  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const token = typeof payload.token === 'string' ? payload.token.trim() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  const confirmPassword =
    typeof payload.confirmPassword === 'string' ? payload.confirmPassword : undefined;

  if (!token || !password) {
    return fail('Enter the reset token and a new password.', 'MISSING_FIELDS', 400);
  }
  if (confirmPassword !== undefined && password !== confirmPassword) {
    return fail('The passwords do not match.', 'PASSWORD_MISMATCH', 400);
  }

  const result = await resetPasswordWithToken(token, password);
  if (!result.ok) {
    const error = ERROR_RESPONSES[result.code] ?? ERROR_RESPONSES.INVALID_TOKEN;
    return fail(error.message, error.code, error.status);
  }

  // All previously issued session cookies carry an older password version and
  // are rejected by the DAL. Clear any cookie in this browser as well.
  try {
    await clearSession();
  } catch (sessionError) {
    console.warn('[Reset Password API] Could not clear local session:', sessionError);
  }

  return NextResponse.json({
    success: true,
    message: 'Your password has been reset. You can now sign in with your new password.',
  });
}
