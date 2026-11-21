import { cookies } from 'next/headers';
import { createToken, verifyToken } from './jwt';
import type { SessionPayload } from './types';

const COOKIE_NAME = 'workpulse_session';
const DEFAULT_SECRET = 'workpulse-super-secret-jwt-key-minimum-32-chars!';

function getSecret(): string {
  return process.env.AUTH_SECRET || DEFAULT_SECRET;
}

export async function getSession(): Promise<SessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;
    return await verifyToken(token, getSecret());
  } catch (error: any) {
    if (error?.digest === 'DYNAMIC_SERVER_USAGE') {
      throw error;
    }
    console.error('[Session] Error reading or verifying session:', error);
    return null;
  }
}

export async function setSession(payload: SessionPayload): Promise<void> {
  const cookieStore = await cookies();
  const secret = getSecret();
  const token = await createToken(payload, secret);
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24, // 24 hours
  });
}

export async function clearSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export async function updateSession(payload: Partial<SessionPayload>): Promise<void> {
  const current = await getSession();
  if (current) {
    await setSession({ ...current, ...payload });
  }
}
