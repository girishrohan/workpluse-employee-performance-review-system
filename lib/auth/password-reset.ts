import 'server-only';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { getDb } from '../db/client';
import { hashPassword, validatePasswordStrength } from './password';
import { getUserByEmail } from './user';
import { getAppUrl, isSmtpConfigured, sendPasswordResetEmail } from './mailer';

const DEFAULT_TTL_MINUTES = 30;

function getTtlMinutes(): number {
  const parsed = Number.parseInt(process.env.PASSWORD_RESET_EXPIRES_MINUTES ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TTL_MINUTES;
  return Math.min(180, Math.max(5, parsed));
}

export const PASSWORD_RESET_TTL_MINUTES = getTtlMinutes();

export interface PasswordResetPreview {
  token: string;
  url: string;
}

export interface ForgotPasswordResult {
  /** Always true so callers never expose whether an account exists. */
  accepted: boolean;
  /** Only populated in non-production local/dev environments without SMTP. */
  preview?: PasswordResetPreview;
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

/**
 * Create a one-time reset token for a known, active account.
 *
 * The response is intentionally neutral: the same message, status and dev
 * preview shape is returned whether or not the email exists. The raw token is
 * only ever returned in non-production environments when SMTP is not
 * configured, which makes local end-to-end testing possible.
 */
export async function requestPasswordReset(
  emailInput: string,
  requestOrigin?: string
): Promise<ForgotPasswordResult> {
  const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '';
  const rawToken = createResetToken();
  const tokenHash = hashResetToken(rawToken);
  const resetUrl = resetUrlFor(rawToken, requestOrigin);
  const smtpConfigured = isSmtpConfigured();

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
    if (smtpConfigured) {
      try {
        await sendPasswordResetEmail(recipient.email, resetUrl);
      } catch (error) {
        // Never turn a mail failure into a different API response; that would
        // reveal that the submitted address exists.
        console.error('[Password Reset] Could not deliver reset email:', error);
      }
    } else {
      console.info('[Password Reset] Local/dev reset link:', resetUrl);
    }
  }

  const previewEnabled =
    process.env.NODE_ENV !== 'production' &&
    !smtpConfigured &&
    process.env.PASSWORD_RESET_DISABLE_PREVIEW !== 'true';

  return {
    accepted: true,
    ...(previewEnabled ? { preview: { token: rawToken, url: resetUrl } } : {}),
  };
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
  const strength = validatePasswordStrength(password);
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
