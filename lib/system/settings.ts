import 'server-only';
import { ensureSystemTables, getDb, type Database } from '@/lib/db/client';

export interface SystemSettings {
  companyName: string;
  logoUrl: string;
  globalTimezone: string;
  passwordMinLength: number;
  sessionTimeoutHours: number;
  mfaRequiredForPrivileged: boolean;
  ssoEnabled: boolean;
  ssoProvider: string;
  ssoDomain: string;
  slackWebhookUrl: string;
  teamsWebhookUrl: string;
  emailProvider: 'env' | 'resend' | 'smtp';
  hrisSyncEnabled: boolean;
  hrisEndpoint: string;
  retentionMonths: number;
  archiveReviewsAfterRetention: boolean;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  companyName: 'WorkPulse',
  logoUrl: '',
  globalTimezone: process.env.ATTENDANCE_TIMEZONE || 'UTC',
  passwordMinLength: 8,
  sessionTimeoutHours: 24,
  mfaRequiredForPrivileged: false,
  ssoEnabled: false,
  ssoProvider: '',
  ssoDomain: '',
  slackWebhookUrl: '',
  teamsWebhookUrl: '',
  emailProvider: 'env',
  hrisSyncEnabled: false,
  hrisEndpoint: '',
  retentionMonths: 24,
  archiveReviewsAfterRetention: false,
};

const KEYS: Record<keyof SystemSettings, string> = {
  companyName: 'company_name',
  logoUrl: 'logo_url',
  globalTimezone: 'global_timezone',
  passwordMinLength: 'password_min_length',
  sessionTimeoutHours: 'session_timeout_hours',
  mfaRequiredForPrivileged: 'mfa_required_for_privileged',
  ssoEnabled: 'sso_enabled',
  ssoProvider: 'sso_provider',
  ssoDomain: 'sso_domain',
  slackWebhookUrl: 'slack_webhook_url',
  teamsWebhookUrl: 'teams_webhook_url',
  emailProvider: 'email_provider',
  hrisSyncEnabled: 'hris_sync_enabled',
  hrisEndpoint: 'hris_endpoint',
  retentionMonths: 'retention_months',
  archiveReviewsAfterRetention: 'archive_reviews_after_retention',
};

function asBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}

function asInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export async function loadSystemSettings(db?: Database): Promise<SystemSettings> {
  const database = db ?? (await getDb());
  await ensureSystemTables(database);
  const rows = await database.all<{ key: string; value: string }[]>(
    'SELECT key, value FROM system_settings'
  );
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const get = (k: keyof SystemSettings) => map.get(KEYS[k]);

  return {
    companyName: (get('companyName') ?? DEFAULT_SYSTEM_SETTINGS.companyName).slice(0, 120),
    logoUrl: (get('logoUrl') ?? '').slice(0, 500),
    globalTimezone: (get('globalTimezone') ?? DEFAULT_SYSTEM_SETTINGS.globalTimezone).slice(0, 80),
    passwordMinLength: asInt(get('passwordMinLength'), DEFAULT_SYSTEM_SETTINGS.passwordMinLength, 8, 128),
    sessionTimeoutHours: asInt(get('sessionTimeoutHours'), DEFAULT_SYSTEM_SETTINGS.sessionTimeoutHours, 1, 168),
    mfaRequiredForPrivileged: asBool(get('mfaRequiredForPrivileged'), DEFAULT_SYSTEM_SETTINGS.mfaRequiredForPrivileged),
    ssoEnabled: asBool(get('ssoEnabled'), DEFAULT_SYSTEM_SETTINGS.ssoEnabled),
    ssoProvider: (get('ssoProvider') ?? '').slice(0, 80),
    ssoDomain: (get('ssoDomain') ?? '').slice(0, 120),
    slackWebhookUrl: (get('slackWebhookUrl') ?? '').slice(0, 500),
    teamsWebhookUrl: (get('teamsWebhookUrl') ?? '').slice(0, 500),
    emailProvider: ((): SystemSettings['emailProvider'] => {
      const v = get('emailProvider');
      return v === 'resend' || v === 'smtp' || v === 'env' ? v : 'env';
    })(),
    hrisSyncEnabled: asBool(get('hrisSyncEnabled'), DEFAULT_SYSTEM_SETTINGS.hrisSyncEnabled),
    hrisEndpoint: (get('hrisEndpoint') ?? '').slice(0, 500),
    retentionMonths: asInt(get('retentionMonths'), DEFAULT_SYSTEM_SETTINGS.retentionMonths, 1, 240),
    archiveReviewsAfterRetention: asBool(get('archiveReviewsAfterRetention'), DEFAULT_SYSTEM_SETTINGS.archiveReviewsAfterRetention),
  };
}

export async function saveSystemSettings(
  patch: Partial<SystemSettings>,
  actorUserId: string,
  db?: Database
): Promise<SystemSettings> {
  const database = db ?? (await getDb());
  await ensureSystemTables(database);
  const current = await loadSystemSettings(database);
  const next: SystemSettings = { ...current, ...patch };

  // Normalize / clamp.
  next.companyName = next.companyName.trim().slice(0, 120) || DEFAULT_SYSTEM_SETTINGS.companyName;
  next.logoUrl = next.logoUrl.trim().slice(0, 500);
  next.globalTimezone = next.globalTimezone.trim().slice(0, 80) || 'UTC';
  next.passwordMinLength = Math.max(8, Math.min(128, Math.round(next.passwordMinLength)));
  next.sessionTimeoutHours = Math.max(1, Math.min(168, Math.round(next.sessionTimeoutHours)));
  next.ssoProvider = next.ssoProvider.trim().slice(0, 80);
  next.ssoDomain = next.ssoDomain.trim().slice(0, 120);
  next.slackWebhookUrl = next.slackWebhookUrl.trim().slice(0, 500);
  next.teamsWebhookUrl = next.teamsWebhookUrl.trim().slice(0, 500);
  next.hrisEndpoint = next.hrisEndpoint.trim().slice(0, 500);
  next.retentionMonths = Math.max(1, Math.min(240, Math.round(next.retentionMonths)));
  if (!['env', 'resend', 'smtp'].includes(next.emailProvider)) next.emailProvider = 'env';

  const entries = Object.entries(KEYS) as Array<[keyof SystemSettings, string]>;
  for (const [field, key] of entries) {
    const value = String(next[field]);
    await database.run(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      key,
      value,
      actorUserId
    );
  }

  return next;
}
