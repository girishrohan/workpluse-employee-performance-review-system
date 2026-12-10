import "server-only";
import { randomUUID } from "crypto";
import type { Database } from "@/lib/db/client";
import type { CycleConfig, ReviewAudit, ReviewStage } from "./types";

export function nowIso(): string { return new Date().toISOString(); }

export function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function toJson(value: unknown): string { return JSON.stringify(value ?? null); }

export const DEFAULT_WORKFLOW: ReviewStage[] = ["self", "manager", "skip_level", "hr_signoff"];

export function defaultConfig(): CycleConfig {
  return {
    cycle_type: "annual",
    template_id: null,
    tenure_cutoff_days: 90,
    peer_feedback_anonymous: true,
    workflow: DEFAULT_WORKFLOW,
    eligibility_rule: "Exclude employees hired within the tenure cutoff window.",
  };
}

export function normalizeConfig(input: Partial<CycleConfig> | null | undefined): CycleConfig {
  const d = defaultConfig();
  const workflow = Array.isArray(input?.workflow) && input!.workflow.length
    ? input!.workflow.filter((s): s is ReviewStage => ["self","manager","skip_level","hr_signoff"].includes(String(s)))
    : d.workflow;
  const cutoff = Number(input?.tenure_cutoff_days);
  return {
    cycle_type: (["annual","mid_year","probation","quarterly"].includes(String(input?.cycle_type)) ? input!.cycle_type : d.cycle_type) as CycleConfig["cycle_type"],
    template_id: input?.template_id ? String(input.template_id) : null,
    tenure_cutoff_days: Number.isFinite(cutoff) && cutoff >= 0 ? Math.floor(cutoff) : d.tenure_cutoff_days,
    peer_feedback_anonymous: input?.peer_feedback_anonymous !== false,
    workflow: workflow.length ? workflow : d.workflow,
    eligibility_rule: input?.eligibility_rule ? String(input.eligibility_rule) : d.eligibility_rule,
  };
}

export function getConfigFromRow(row: { config_json?: unknown; cycle_type?: unknown; template_id?: unknown }): CycleConfig {
  const parsed = parseJson<Partial<CycleConfig>>(row.config_json, {});
  if (!parsed.cycle_type && row.cycle_type) parsed.cycle_type = row.cycle_type as CycleConfig["cycle_type"];
  if (parsed.template_id === undefined && row.template_id !== undefined) parsed.template_id = (row.template_id as string | null) ?? null;
  return normalizeConfig(parsed);
}

export async function writeAudit(db: Database, entry: Omit<ReviewAudit, "id" | "created_at"> & { created_at?: string }): Promise<void> {
  await db.run(
    `INSERT INTO review_audit_log (id, entity_type, entity_id, cycle_id, participant_id, actor_user_id, actor_role, action, old_value, new_value, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    entry.entity_type,
    entry.entity_id,
    entry.cycle_id ?? null,
    entry.participant_id ?? null,
    entry.actor_user_id,
    entry.actor_role,
    entry.action,
    entry.old_value ?? null,
    entry.new_value ?? null,
    entry.reason ?? null,
    entry.created_at ?? nowIso()
  );
}

export function stageLabel(stage: string): string {
  const map: Record<string, string> = { self: "Self review", manager: "Manager review", skip_level: "Skip-level / approval", hr_signoff: "HR sign-off", peer: "Peer feedback" };
  return map[stage] ?? stage;
}

export function statusLabel(status: string): string {
  return status.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function clampScore(score: number, max: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(max, score));
}

export function assertReason(reason: unknown): string | null {
  const v = String(reason ?? "").trim();
  return v.length >= 3 ? v : null;
}
