import type { NextRequest } from 'next/server';
import { requestPasswordReset } from '@/lib/auth/password-reset';

export const runtime = 'nodejs';

const NEUTRAL_MESSAGE = 'If an account exists with that email, we have sent a reset link.';
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * Always return the same success shape, status, and headers. Malformed JSON,
 * missing fields, unknown addresses, active accounts, and delivery failures
 * must all be indistinguishable to the caller.
 */
function neutralResponse() {
  return Response.json({ success: true, message: NEUTRAL_MESSAGE }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  let email = '';

  try {
    const body: unknown = await request.json();
    const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    email = typeof payload.email === 'string' ? payload.email.trim() : '';
  } catch {
    // Treat malformed bodies like every other request: continue with no email.
    email = '';
  }

  try {
    // `request.nextUrl.origin` makes local console links match the port the
    // developer is actually using. In production getAppUrl() prefers APP_URL.
    if (email) {
      await requestPasswordReset(email, request.nextUrl.origin);
    }
  } catch (error) {
    // Never turn an internal failure into a different response, which would
    // leak whether the submitted address exists.
    console.error('[Forgot Password API] Unexpected error:', error);
  }

  return neutralResponse();
}
