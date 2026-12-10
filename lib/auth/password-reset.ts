import 'server-only';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { getDb } from '../db/client';
import { hashPassword, validatePasswordStrength } from './password';
import { loadSystemSettings } from '@/lib/system/settings';
import { getUserByEmail } from './user';
import { getAppUrl, getMailProvider, sendPasswordResetEmail } from './mailer';

const DEFAULT_TTL_MINUTES = 30;
const MIN_TTL_MINUTES = 15;
const MAX_TTL_MINUTES = 30;

function getTtlMinutes(): number {
  const parsed = Number.parseInt(process.env.PASSWORD_RESET_EXPIRES_MINUTES ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TTL_MINUTES;
  return Math.min(MAX_TTL_MINUTES, Math.max(MIN_TTL_MINUTES, parsed));
}

export const PASSWORD_RESET_TTL_MINUTES = getTtlMinutes();

export interface ForgotPasswordResult {
  /** Always true so callers never expose whether an account exists. */
  accepted: boolean;
}

export type ResetPasswordResult =
  | { ok: true }
  | { ok: false; code: 'INVALID_TOKEN' | 'EXPIRED_TOKEN' | 'WEAK_PASSWORD' | 'DATABASE_UNAVAILABLE' };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createResetToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function resetUrlFor(token: string, requestOrigin?: string): string {
  const url = new URL('/auth/reset-password', getAppUrl(requestOrigin));
  url.searchParams.set('token', token);
  return url.toString();
}

function logResetLink(resetUrl: string): void {
  console.log('\n[Password Reset] Reset link (copy this URL into your browser):');
  console.log(resetUrl);
  console.log(
    `[Password Reset] This link expires in ${PASSWORD_RESET_TTL_MINUTES} minutes and can be used once.\n`
  );
}

/**
 * Create a one-time reset token for a known, active account.
 *
 * The API response is intentionally neutral: the same message, status, and
 * shape are returned whether or not the email exists. The raw token is never
 * returned by the API. When running locally, or when no mailer is configured,
 * the exact reset URL is printed to the server terminal with `console.log`.
 */
export async function requestPasswordReset(
  emailInput: string,
  requestOrigin?: string
): Promise<ForgotPasswordResult> {
  const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
  const rawToken = createResetToken();
  const tokenHash = hashResetToken(rawToken);
  const resetUrl = resetUrlFor(rawToken, requestOrigin);
  const provider = getMailProvider();
  const mailerConfigured = provider !== 'none';
  const shouldPrintLink = process.env.NODE_ENV !== 'production' || !mailerConfigured;

  let canDeliver = false;
  let recipient: { id: string; email: string } | null = null;

  if (EMAIL_PATTERN.test(email)) {
    try {
      const user = await getUserByEmail(email);
      if (user && Number(user.is_active ?? 1) !== 0 && user.password_hash) {
        recipient = { id: String(user.id), email: user.email };
      }
    } catch (error) {
      console.error('[Password Reset] Account lookup failed:', error);
    }
  }

  if (recipient) {
    try {
      const db = await getDb();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000);

      // A new request invalidates every earlier unused token for this user.
      await db.run(
        'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL',
        now.toISOString(),
        recipient.id
      );
      await db.run(
        `INSERT INTO password_reset_tokens
           (id, user_id, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`,
        randomUUID(),
        recipient.id,
        tokenHash,
        expiresAt.toISOString(),
        now.toISOString()
      );

      // Best-effort housekeeping; failures here must not block the request.
      await db.run('DELETE FROM password_reset_tokens WHERE expires_at < ?', now.toISOString());
      canDeliver = true;
    } catch (error) {
      console.error('[Password Reset] Could not persist reset token:', error);
    }
  }

  if (recipient && canDeliver) {
    if (!mailerConfigured) {
      console.log(
        '[Password Reset] No email provider configured (RESEND_API_KEY or SMTP_HOST missing). Using console fallback.'
      );
    }

    if (mailerConfigured) {
      try {
        await sendPasswordResetEmail(recipient.email, resetUrl, PASSWORD_RESET_TTL_MINUTES);
      } catch (error) {
        // Never turn a mail failure into a different API response; that would
        // reveal that the submitted address exists.
        console.error('[Password Reset] Could not deliver reset email:', error);
      }
    }

    if (shouldPrintLink) {
      logResetLink(resetUrl);
    }
  }

  return { accepted: true };
}

/**
 * Redeem a reset token exactly once and update the account password.
 *
 * Token claiming and password update happen in one write transaction so two
 * simultaneous submissions cannot both succeed.
 */
export async function resetPasswordWithToken(
  tokenInput: string,
  password: string
): Promise<ResetPasswordResult> {
  const token = typeof tokenInput === 'string' ? tokenInput.trim() : '';
  const system = await loadSystemSettings().catch(() => null);
  const strength = validatePasswordStrength(password, system?.passwordMinLength ?? 8);
  if (!token || !strength.valid) {
    return { ok: false, code: token ? 'WEAK_PASSWORD' : 'INVALID_TOKEN' };
  }

  // Hash before opening the transaction to keep the write lock short. Doing it
  // even for an invalid token also avoids a fast timing oracle.
  const passwordHash = await hashPassword(password);
  const tokenHash = hashResetToken(token);
  const nowIso = new Date().toISOString();

  try {
    const db = await getDb();

    return await db.transaction(async (tx) => {
      const resetRow = await tx.get<{
        id: string;
        user_id: string;
        expires_at: string;
        used_at: string | null;
      }>('SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?', tokenHash);

      if (!resetRow || resetRow.used_at) {
        return { ok: false as const, code: 'INVALID_TOKEN' as const };
      }

      if (Date.parse(resetRow.expires_at) <= Date.now()) {
        return { ok: false as const, code: 'EXPIRED_TOKEN' as const };
      }

      const userRow = await tx.get<{ id: string; is_active: number | null }>(
        'SELECT id, is_active FROM users WHERE id = ?',
        resetRow.user_id
      );
      if (!userRow || Number(userRow.is_active ?? 1) === 0) {
        return { ok: false as const, code: 'INVALID_TOKEN' as const };
      }

      const claimed = await tx.run(
        'UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL',
        nowIso,
        resetRow.id
      );
      if (claimed.changes !== 1) {
        return { ok: false as const, code: 'INVALID_TOKEN' as const };
      }

      await tx.run(
        `UPDATE users
            SET password_hash = ?, password_changed_at = ?, updated_at = ?
          WHERE id = ?`,
        passwordHash,
        nowIso,
        nowIso,
        resetRow.user_id
      );

      return { ok: true as const };
    });
  } catch (error) {
    console.error('[Password Reset] Failed to redeem token:', error);
    return { ok: false, code: 'DATABASE_UNAVAILABLE' };
  }
}
