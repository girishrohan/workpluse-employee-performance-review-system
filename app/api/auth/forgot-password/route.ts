import type { NextRequest } from 'next/server';
import { requestPasswordReset } from '@/lib/auth/password-reset';

export const runtime = 'nodejs';

const NEUTRAL_MESSAGE = 'If an account exists with that email, we have sent a reset link.';
const NO_STORE = { 'Cache-Control': 'no-store' };

function neutralResponse() {
  return Response.json({ success: true, message: NEUTRAL_MESSAGE }, { headers: NO_STORE });
}

function fail(message: string, code: string, status: number) {
  return Response.json({ error: message, code }, { status, headers: NO_STORE });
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
    // Origin is only used to build the emailed/console link. The response below
    // is identical for existing and unknown addresses.
    await requestPasswordReset(email, request.nextUrl.origin);
    return neutralResponse();
  } catch (error) {
    // Preserve the neutral response even for unexpected failures; different
    // errors for existing vs missing accounts would enable enumeration.
    console.error('[Forgot Password API] Unexpected error:', error);
    return neutralResponse();
  }
}
