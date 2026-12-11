import 'server-only';

/**
 * Password-reset email delivery.
 *
 * Provider precedence:
 *   1. Resend  â€” when RESEND_API_KEY and a from address are configured.
 *   2. SMTP    â€” when SMTP_HOST and a from address are configured.
 *   3. Fallback â€” no mailer; the reset flow logs the exact link to the console.
 *
 * Both providers are pure HTTP/JS, so this adds no native build step.
 */

export interface ResendConfig {
  apiKey: string;
  from: string;
}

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

export function getFromAddress(): string | undefined {
  return (
    process.env.RESEND_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    undefined
  );
}

function getResendConfig(): ResendConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return null;

  // Resend requires a verified sender. Its onboarding address is a usable
  // fallback so RESEND_API_KEY alone is enough for a local smoke test.
  const from =
    process.env.RESEND_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_FROM?.trim() ||
    'WorkPulse <onboarding@resend.dev>';
  return { apiKey, from };
}

function getSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const from =
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_USER?.trim();
  if (!host || !from) return null;

  const port = parsePort(process.env.SMTP_PORT, 587);
  const secure =
    process.env.SMTP_SECURE?.toLowerCase() === 'true' ||
    (process.env.SMTP_SECURE === undefined && port === 465);

  return {
    host,
    port,
    secure,
    user: process.env.SMTP_USER?.trim() || undefined,
    pass: process.env.SMTP_PASS?.trim() || process.env.SMTP_PASSWORD?.trim() || undefined,
    from,
  };
}

export function getMailProvider(): 'resend' | 'smtp' | 'none' {
  if (getResendConfig()) return 'resend';
  if (getSmtpConfig()) return 'smtp';
  return 'none';
}

export function isMailConfigured(): boolean {
  return getMailProvider() !== 'none';
}

function normalizeOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Build the absolute base URL used in reset links.
 *
 * In development the incoming request origin wins, so a server started on
 * port 3100 prints `http://localhost:3100/...` instead of a stale value from
 * `.env`. In production the explicitly configured public URL wins.
 */
export function getAppUrl(requestOrigin?: string): string {
  const requestBase = normalizeOrigin(requestOrigin);
  const configuredBase = normalizeOrigin(
    process.env.APP_URL?.trim() ||
      process.env.NEXT_PUBLIC_URL?.trim() ||
      (process.env.VERCEL_URL?.trim() ? `https://${process.env.VERCEL_URL.trim()}` : undefined)
  );
  const fallback = 'http://localhost:3000';

  const candidates =
    process.env.NODE_ENV === 'production'
      ? [configuredBase, requestBase, fallback]
      : [requestBase, configuredBase, fallback];

  return (candidates.find((value): value is string => Boolean(value)) ?? fallback).replace(
    /\/+$/,
    ''
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export { escapeHtml };

/** Provider-agnostic email payload: subject + plain-text + HTML body. */
export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

function buildEmailContent(resetUrl: string, expiresInMinutes: number) {
  const expiry = `This link expires in ${expiresInMinutes} minutes and can only be used once.`;

  return {
    subject: 'Reset your WorkPulse password',
    text: [
      'We received a request to reset your WorkPulse password.',
      '',
      `Open this link to choose a new password: ${resetUrl}`,
      '',
      expiry,
      'If you did not request it, you can ignore this email.',
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#243746">
        <h2 style="margin:0 0 16px;font-size:20px">Reset your WorkPulse password</h2>
        <p>We received a request to reset your WorkPulse password.</p>
        <p>
          <a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#168c83;color:#fff;text-decoration:none;font-weight:700">
            Choose a new password
          </a>
        </p>
        <p style="font-size:12px;color:#738491">${escapeHtml(expiry)} If you did not request it, you can ignore this email.</p>
        <p style="font-size:11px;color:#99a5ad">If the button does not work, copy and paste this URL into your browser:<br />${escapeHtml(resetUrl)}</p>
      </div>
    `,
  };
}

async function sendWithResend(
  config: ResendConfig,
  to: string,
  content: EmailContent
): Promise<void> {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: config.from,
      to: [to],
      subject: content.subject,
      text: content.text,
      html: content.html,
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Resend email request failed (${response.status}): ${body.slice(0, 300)}`);
  }
}

async function sendWithSmtp(
  config: SmtpConfig,
  to: string,
  content: EmailContent
): Promise<void> {
  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    // Bounded timeouts so a firewalled SMTP host can never hang a request.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: config.user
      ? {
          user: config.user,
          pass: config.pass ?? '',
        }
      : undefined,
  });

  await transport.sendMail({
    from: config.from,
    to,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
}

/**
 * Send any email through Resend or SMTP.
 * Throws on configuration/delivery failure; callers decide whether a failure
 * should block the user action (password reset) or degrade to a log entry
 * (task notifications).
 */
export async function sendEmail(to: string, content: EmailContent): Promise<void> {
  const provider = getMailProvider();

  if (provider === 'resend') {
    const config = getResendConfig();
    if (!config) throw new Error('Resend is not configured');
    await sendWithResend(config, to, content);
    return;
  }

  if (provider === 'smtp') {
    const config = getSmtpConfig();
    if (!config) throw new Error('SMTP is not configured');
    await sendWithSmtp(config, to, content);
    return;
  }

  throw new Error('No email provider is configured');
}

/**
 * Send a reset email through Resend or SMTP.
 * Throws on configuration/delivery failure; the caller keeps the API response
 * neutral and logs the exact link for local debugging.
 */
export async function sendPasswordResetEmail(
  to: string,
  resetUrl: string,
  expiresInMinutes: number
): Promise<void> {
  await sendEmail(to, buildEmailContent(resetUrl, expiresInMinutes));
}

