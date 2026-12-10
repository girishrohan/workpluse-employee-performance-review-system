import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { recordAuditEvent } from '@/lib/audit/log';
import { loadSystemSettings, saveSystemSettings } from '@/lib/system/settings';

function fail(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

export async function GET() {
  const auth = await requireApiUser(['super_admin', 'admin']);
  if (auth.response) return auth.response;

  try {
    const settings = await loadSystemSettings();
    return NextResponse.json({
      settings,
      // Never expose secrets; report presence/config source only.
      env: {
        resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
        smtpConfigured: Boolean(process.env.SMTP_HOST?.trim()),
        appUrl: process.env.APP_URL?.trim() || null,
      },
    });
  } catch (error) {
    console.error('[System Settings API] Failed to load:', error);
    return fail('We could not load system settings.', 'SYSTEM_SETTINGS_LOAD_FAILED', 500);
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin']);
  if (auth.response) return auth.response;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return fail('The request was malformed.', 'INVALID_JSON', 400);
  }

  const patch = {
    companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
    logoUrl: typeof body.logoUrl === 'string' ? body.logoUrl : undefined,
    globalTimezone: typeof body.globalTimezone === 'string' ? body.globalTimezone : undefined,
    passwordMinLength: body.passwordMinLength !== undefined ? Number(body.passwordMinLength) : undefined,
    sessionTimeoutHours: body.sessionTimeoutHours !== undefined ? Number(body.sessionTimeoutHours) : undefined,
    mfaRequiredForPrivileged: typeof body.mfaRequiredForPrivileged === 'boolean' ? body.mfaRequiredForPrivileged : undefined,
    ssoEnabled: typeof body.ssoEnabled === 'boolean' ? body.ssoEnabled : undefined,
    ssoProvider: typeof body.ssoProvider === 'string' ? body.ssoProvider : undefined,
    ssoDomain: typeof body.ssoDomain === 'string' ? body.ssoDomain : undefined,
    slackWebhookUrl: typeof body.slackWebhookUrl === 'string' ? body.slackWebhookUrl : undefined,
    teamsWebhookUrl: typeof body.teamsWebhookUrl === 'string' ? body.teamsWebhookUrl : undefined,
    emailProvider: body.emailProvider === 'env' || body.emailProvider === 'resend' || body.emailProvider === 'smtp' ? body.emailProvider : undefined,
    hrisSyncEnabled: typeof body.hrisSyncEnabled === 'boolean' ? body.hrisSyncEnabled : undefined,
    hrisEndpoint: typeof body.hrisEndpoint === 'string' ? body.hrisEndpoint : undefined,
    retentionMonths: body.retentionMonths !== undefined ? Number(body.retentionMonths) : undefined,
    archiveReviewsAfterRetention: typeof body.archiveReviewsAfterRetention === 'boolean' ? body.archiveReviewsAfterRetention : undefined,
  };

  try {
    const settings = await saveSystemSettings(patch as any, auth.session.userId);

    await recordAuditEvent({
      actor: auth.session,
      action: 'settings.system_updated',
      targetType: 'system_settings',
      summary: 'Updated system/security/integration settings',
      metadata: {
        keys: Object.keys(patch).filter((k) => (patch as any)[k] !== undefined),
        ssoEnabled: settings.ssoEnabled,
        retentionMonths: settings.retentionMonths,
      },
    });

    return NextResponse.json({ success: true, settings });
  } catch (error) {
    console.error('[System Settings API] Failed to save:', error);
    return fail('We could not save system settings.', 'SYSTEM_SETTINGS_SAVE_FAILED', 500);
  }
}
