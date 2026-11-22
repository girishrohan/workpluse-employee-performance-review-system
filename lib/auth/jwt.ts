import { SignJWT, jwtVerify } from 'jose';
import { getAuthSecret } from './secret';
import { SESSION_COOKIE } from './constants';
import type { SessionPayload } from './types';

const ALGORITHM = 'HS256';
const TOKEN_EXPIRY = '24h';

function getSecretKey(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function createToken(payload: SessionPayload, secret: string = getAuthSecret()): Promise<string> {
  const key = getSecretKey(secret);
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: ALGORITHM })
    .setIssuedAt()
    .setExpirationTime(TOKEN_EXPIRY)
    .sign(key);
}

export async function verifyToken(token: string, secret: string = getAuthSecret()): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(secret), {
      algorithms: [ALGORITHM],
    });
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

export function extractTokenFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map((c) => c.trim());
  const sessionCookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!sessionCookie) return null;
  return sessionCookie.slice(SESSION_COOKIE.length + 1);
}
