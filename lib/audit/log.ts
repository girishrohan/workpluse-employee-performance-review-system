import 'server-only';
import { randomUUID } from 'crypto';
import { ensureSystemTables, getDb, type Database } from '@/lib/db/client';
import type { VerifiedSession } from '@/lib/auth/dal';

export type AuditActor = Pick<VerifiedSession, 'userId' | 'email' | 'role'> | null;

export interface AuditEventInput {
  actor: AuditActor;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  summary: string;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

function safeMetadata(value: Record<string, unknown> | null | undefined): string | null {
  if (!value) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify({ note: 'metadata_unserializable' });
  }
}

export async function recordAuditEvent(
  input: AuditEventInput,
  db?: Database
): Promise<void> {
  try {
    const database = db ?? (await getDb());
    await ensureSystemTables(database);
    await database.run(
      `INSERT INTO audit_logs
         (id, actor_user_id, actor_email, actor_role, action, target_type, target_id, summary, metadata_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
      randomUUID(),
      input.actor?.userId ?? null,
      input.actor?.email ?? null,
      input.actor?.role ?? null,
      input.action,
      input.targetType ?? null,
      input.targetId ?? null,
      input.summary,
      safeMetadata(input.metadata),
      input.ipAddress ?? null
    );
  } catch (error) {
    // Audit logging must never break the main flow, but must be visible.
    console.error('[Audit] Failed to record event:', input.action, error);
  }
}

export async function listAuditLogs(limit = 100): Promise<AuditLogRecord[]> {
  const db = await getDb();
  await ensureSystemTables(db);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = await db.all<any[]>(
    `SELECT id, actor_user_id, actor_email, actor_role, action, target_type, target_id,
            summary, metadata_json, ip_address, created_at
       FROM audit_logs
      ORDER BY datetime(created_at) DESC
      LIMIT ?`,
    safeLimit
  );

  return rows.map((row) => {
    let metadata: Record<string, unknown> | null = null;
    if (row.metadata_json) {
      try {
        metadata = JSON.parse(String(row.metadata_json));
      } catch {
        metadata = null;
      }
    }
    return {
      id: String(row.id),
      actorUserId: row.actor_user_id ?? null,
      actorEmail: row.actor_email ?? null,
      actorRole: row.actor_role ?? null,
      action: String(row.action),
      targetType: row.target_type ?? null,
      targetId: row.target_id ?? null,
      summary: String(row.summary ?? ''),
      metadata,
      ipAddress: row.ip_address ?? null,
      createdAt: String(row.created_at ?? ''),
    };
  });
}
