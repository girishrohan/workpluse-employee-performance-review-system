/**
 * Single source of truth for the session signing secret.
 *
 * `session.ts`, `jwt.ts` and `proxy.ts` MUST agree on this value; previously
 * the proxy read `AUTH_SECRET` directly while the session helper silently
 * fell back to a default, which could make cookies verify in one place and
 * not the other.
 */

const DEV_FALLBACK = 'workpulse-dev-only-secret-change-me-32chars';

/** Returns the configured secret, or undefined when production is misconfigured. */
export function getOptionalAuthSecret(): string | undefined {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') return undefined;
  return DEV_FALLBACK;
}

/** Returns a usable secret. Throws in production if AUTH_SECRET is missing. */
export function getAuthSecret(): string {
  const secret = getOptionalAuthSecret();
  if (!secret) {
    throw new Error(
      'AUTH_SECRET is not configured. Set a strong AUTH_SECRET environment variable ' +
        '(at least 32 characters) before starting WorkPulse.'
    );
  }
  return secret;
}
