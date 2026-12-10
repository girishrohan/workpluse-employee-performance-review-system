import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { canManageWorkspaceSettings } from '@/lib/auth/roles';
import { getDb, type Database } from '@/lib/db/client';
import { recordAuditEvent } from '@/lib/audit/log';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  type KpiDefinition,
  type WorkspaceSettings,
} from '@/lib/settings/defaults';

const KEYS = {
  workspaceName: 'workspace_name',
  defaultCycleWeeks: 'default_cycle_weeks',
  reminderLeadDays: 'reminder_lead_days',
  kpis: 'kpis',
} as const;

function cloneDefaults(): WorkspaceSettings {
  return {
    ...DEFAULT_WORKSPACE_SETTINGS,
    kpis: DEFAULT_WORKSPACE_SETTINGS.kpis.map((kpi) => ({ ...kpi })),
  };
}

function normalizeKpis(input: unknown): KpiDefinition[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) return null;

  const kpis: KpiDefinition[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const item = input[index];
    if (!item || typeof item !== 'object') return null;

    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const weight = Number(record.weight);
    if (!name || name.length > 60) return null;
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) return null;

    const rawId = typeof record.id === 'string' ? record.id.trim() : '';
    kpis.push({
      id: (rawId || `kpi-${index + 1}`).slice(0, 40),
      name,
      weight: Math.round(weight * 100) / 100,
    });
  }

  const total = kpis.reduce((sum, kpi) => sum + kpi.weight, 0);
  if (Math.abs(total - 100) > 0.01) return null;
  return kpis;
}

async function loadSettings(db: Database): Promise<WorkspaceSettings> {
  const settings = cloneDefaults();
  const rows = await db.all<{ key: string; value: string }[]>(
    'SELECT key, value FROM workspace_settings'
  );
  const stored = new Map(rows.map((row) => [row.key, row.value]));

  const workspaceName = stored.get(KEYS.workspaceName)?.trim();
  if (workspaceName) settings.workspaceName = workspaceName.slice(0, 80);

  const weeks = Number(stored.get(KEYS.defaultCycleWeeks));
  if (Number.isFinite(weeks) && weeks >= 1 && weeks <= 52) {
    settings.defaultCycleWeeks = Math.round(weeks);
  }

  const leadDays = Number(stored.get(KEYS.reminderLeadDays));
  if (Number.isFinite(leadDays) && leadDays >= 0 && leadDays <= 30) {
    settings.reminderLeadDays = Math.round(leadDays);
  }

  const rawKpis = stored.get(KEYS.kpis);
  if (rawKpis) {
    try {
      const kpis = normalizeKpis(JSON.parse(rawKpis));
      if (kpis) settings.kpis = kpis;
    } catch {
      // Ignore malformed stored values and fall back to defaults.
    }
  }

  return settings;
}

function parsePayload(body: any): { value: WorkspaceSettings } | { error: string } {
  const workspaceName = typeof body?.workspaceName === 'string' ? body.workspaceName.trim() : '';
  if (!workspaceName || workspaceName.length > 80) {
    return { error: 'Workspace name must be between 1 and 80 characters.' };
  }

  const defaultCycleWeeks = Number(body?.defaultCycleWeeks);
  if (!Number.isInteger(defaultCycleWeeks) || defaultCycleWeeks < 1 || defaultCycleWeeks > 52) {
    return { error: 'Default review cycle length must be a whole number between 1 and 52 weeks.' };
  }

  const reminderLeadDays = Number(body?.reminderLeadDays);
  if (!Number.isInteger(reminderLeadDays) || reminderLeadDays < 0 || reminderLeadDays > 30) {
    return { error: 'Reminder lead time must be a whole number between 0 and 30 days.' };
  }

  if (!Array.isArray(body?.kpis) || body.kpis.length < 1 || body.kpis.length > 8) {
    return { error: 'Add between 1 and 8 KPI areas.' };
  }

  const kpis: KpiDefinition[] = [];
  for (let index = 0; index < body.kpis.length; index += 1) {
    const item = body.kpis[index];
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const weight = Number(item?.weight);

    if (!name || name.length > 60) {
      return { error: `KPI ${index + 1} needs a name of 60 characters or fewer.` };
    }
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      return { error: `KPI ${index + 1} needs a weight between 0 and 100.` };
    }

    const rawId = typeof item?.id === 'string' ? item.id.trim() : '';
    kpis.push({
      id: (rawId || `kpi-${index + 1}`).slice(0, 40),
      name,
      weight: Math.round(weight * 100) / 100,
    });
  }

  const total = kpis.reduce((sum, kpi) => sum + kpi.weight, 0);
  if (Math.abs(total - 100) > 0.01) {
    return {
      error: `KPI weights must add up to 100 (currently ${Math.round(total * 100) / 100}).`,
    };
  }

  return { value: { workspaceName, defaultCycleWeeks, reminderLeadDays, kpis } };
}

async function saveSetting(db: Database, key: string, value: string): Promise<void> {
  await db.run(
    `INSERT OR REPLACE INTO workspace_settings (key, value, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)`,
    key,
    value
  );
}

export async function GET() {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const settings = await loadSettings(db);
    return NextResponse.json({
      settings,
      canConfigure: canManageWorkspaceSettings(auth.session.role),
    });
  } catch (error) {
    console.error('[Settings API] Failed to load settings:', error);
    return NextResponse.json(
      { error: 'We could not load workspace settings right now.', code: 'SETTINGS_LOAD_FAILED' },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  if (!canManageWorkspaceSettings(auth.session.role)) {
    return NextResponse.json(
      {
        error: 'Only HR partners can change review/workspace policy settings. System admins manage security and integrations separately.',
        code: 'FORBIDDEN',
      },
      { status: 403 }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'The settings request was malformed. Please try again.', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const parsed = parsePayload(body);
  if ('error' in parsed) {
    return NextResponse.json({ error: parsed.error, code: 'INVALID_SETTINGS' }, { status: 400 });
  }

  try {
    const db = await getDb();
    await saveSetting(db, KEYS.workspaceName, parsed.value.workspaceName);
    await saveSetting(db, KEYS.defaultCycleWeeks, String(parsed.value.defaultCycleWeeks));
    await saveSetting(db, KEYS.reminderLeadDays, String(parsed.value.reminderLeadDays));
    await saveSetting(db, KEYS.kpis, JSON.stringify(parsed.value.kpis));

    await recordAuditEvent({
      actor: auth.session,
      action: 'settings.workspace_updated',
      targetType: 'workspace_settings',
      summary: 'Updated workspace review defaults/KPI settings',
      metadata: { workspaceName: parsed.value.workspaceName },
    });

    return NextResponse.json({
      success: true,
      settings: parsed.value,
      canConfigure: true,
    });
  } catch (error) {
    console.error('[Settings API] Failed to save settings:', error);
    return NextResponse.json(
      { error: 'We could not save workspace settings right now.', code: 'SETTINGS_SAVE_FAILED' },
      { status: 500 }
    );
  }
}
