import 'server-only';
import { NextResponse } from 'next/server';
import { verifySession, type VerifiedSession } from './dal';
import type { UserRole } from './types';

export type ApiAuthResult =
  | { session: VerifiedSession; response?: undefined }
  | { session?: undefined; response: NextResponse };

function deny(message: string, code: string, status: number): ApiAuthResult {
  return { response: NextResponse.json({ error: message, code }, { status }) };
}

/**
 * Guard for every protected Route Handler.
 *
 * Usage:
 *   const auth = await requireApiUser(['admin', 'hr']);
 *   if (auth.response) return auth.response;
 *   const { session } = auth;
 */
export async function requireApiUser(roles?: readonly UserRole[]): Promise<ApiAuthResult> {
  const session = await verifySession();
  if (!session) {
    return deny('You need to sign in to continue.', 'UNAUTHENTICATED', 401);
  }
  if (roles && !roles.includes(session.role)) {
    return deny('Your role does not have access to this action.', 'FORBIDDEN', 403);
  }
  return { session };
}
