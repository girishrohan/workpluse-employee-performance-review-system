/**
 * Single source of truth for the session signing secret.
 *
 * `session.ts`, `jwt.ts` and `proxy.ts` MUST agree on this value; previously
 * the proxy read `AUTH_SECRET` directly while the session helper silently
 * fell back to a default, which could make cookies verify in one place and
 * not the other.
 */

const DEV_FALLBACK = 'workpulse-fallback-secret-2026-min-32-characters-long';

/** Returns the configured secret, or a safe fallback when not configured. */
export function getOptionalAuthSecret(): string | undefined {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) return secret;
  return DEV_FALLBACK;
}

/** Returns a usable secret. */
export function getAuthSecret(): string {
  const secret = getOptionalAuthSecret();
  return secret || DEV_FALLBACK;
}
