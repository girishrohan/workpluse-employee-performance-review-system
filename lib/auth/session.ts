import { cookies } from 'next/headers';
import { createToken, verifyToken } from './jwt';
import { getAuthSecret } from './secret';
import { SESSION_COOKIE, SESSION_MAX_AGE } from './constants';
import type { SessionPayload } from './types';

export { SESSION_COOKIE } from './constants';

export async function getSession(): Promise<SessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    return await verifyToken(token, getAuthSecret());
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
  const token = await createToken(payload, getAuthSecret());
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE,
  });
}

export async function clearSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function updateSession(payload: Partial<SessionPayload>): Promise<void> {
  const current = await getSession();
  if (current) {
    await setSession({ ...current, ...payload });
  }
}
