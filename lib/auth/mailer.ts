import 'server-only';

/**
 * SMTP mailer for password-reset emails.
 *
 * All configuration is optional. When `SMTP_HOST` and a from address are
 * present, reset links are delivered by email. Otherwise the reset flow uses
 * the local console/preview fallback in `lib/auth/password-reset.ts`.
 *
 * Nodemailer is pure JavaScript, so this adds no native build step.
 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

function parsePort(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
}

export function isSmtpConfigured(): boolean {
  const host = process.env.SMTP_HOST?.trim();
  const from = getFromAddress();
  return Boolean(host && from);
}

export function getFromAddress(): string | undefined {
  return (
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    undefined
  );
}

export function getAppUrl(requestOrigin?: string): string {
  const candidates = [
    process.env.APP_URL?.trim(),
    process.env.NEXT_PUBLIC_URL?.trim(),
    process.env.VERCEL_URL?.trim() ? `https://${process.env.VERCEL_URL.trim()}` : undefined,
    requestOrigin,
    'http://localhost:3000',
  ];

  const selected = candidates.find((value): value is string => Boolean(value));
  return (selected ?? 'http://localhost:3000').replace(/\/+$/, '');
}

function getSmtpConfig(): SmtpConfig | null {
  if (!isSmtpConfigured()) return null;

  const port = parsePort(process.env.SMTP_PORT, 587);
  const secure =
    process.env.SMTP_SECURE?.toLowerCase() === 'true' ||
    (process.env.SMTP_SECURE === undefined && port === 465);

  return {
    host: process.env.SMTP_HOST!.trim(),
    port,
    secure,
    user: process.env.SMTP_USER?.trim() || undefined,
    pass: process.env.SMTP_PASSWORD?.trim() || undefined,
    from: getFromAddress()!,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  const config = getSmtpConfig();
  if (!config) {
    throw new Error('SMTP is not configured');
  }

  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user
      ? {
          user: config.user,
          pass: config.pass ?? '',
        }
      : undefined,
  });

  const safeUrl = escapeHtml(resetUrl);

  await transport.sendMail({
    from: config.from,
    to,
    subject: 'Reset your WorkPulse password',
    text: [
      'We received a request to reset your WorkPulse password.',
      '',
      `Open this link to choose a new password: ${resetUrl}`,
      '',
      'This link expires soon and can only be used once.',
      'If you did not request it, you can ignore this email.',
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#243746">
        <h2 style="margin:0 0 16px;font-size:20px">Reset your WorkPulse password</h2>
        <p>We received a request to reset your WorkPulse password.</p>
        <p><a href="${safeUrl}" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#168c83;color:#fff;text-decoration:none;font-weight:700">Choose a new password</a></p>
        <p style="font-size:12px;color:#738491">This link expires soon and can only be used once. If you did not request it, you can ignore this email.</p>
      </div>
    `,
  });
}
