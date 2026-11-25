import { NextRequest, NextResponse } from 'next/server';
import { requestPasswordReset } from '@/lib/auth/password-reset';

const NEUTRAL_MESSAGE =
  'If an account exists for that email address, a password reset link has been sent. Check your inbox and spam folder.';

function fail(message: string, code: string, status: number) {
  return NextResponse.json({ error: message, code }, { status });
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail('The reset request was malformed. Please try again.', 'INVALID_JSON', 400);
  }

  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const email = typeof payload.email === 'string' ? payload.email.trim() : '';
  if (!email) {
    return fail('Enter your email address.', 'MISSING_FIELDS', 400);
  }
  if (email.length > 254) {
    return fail('Enter your email address.', 'INVALID_EMAIL', 400);
  }

  try {
    const result = await requestPasswordReset(email, request.nextUrl.origin);
    return NextResponse.json({
      success: true,
      message: NEUTRAL_MESSAGE,
      ...(result.preview ? { preview: result.preview } : {}),
    });
  } catch (error) {
    // Preserve the neutral response even for unexpected failures; different
    // errors for existing vs missing accounts would enable enumeration.
    console.error('[Forgot Password API] Unexpected error:', error);
    return NextResponse.json({ success: true, message: NEUTRAL_MESSAGE });
  }
}
