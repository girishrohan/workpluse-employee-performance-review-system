import "server-only";
import { randomUUID } from "crypto";
import type { Database, SqlParam } from "@/lib/db/client";
import { ensureReviewGovernanceSchema } from "./schema";
import { defaultConfig, getConfigFromRow, normalizeConfig, nowIso, parseJson, toJson, writeAudit, clampScore } from "./service";
import type { CycleConfig, OutcomeTag, ReviewParticipant, ReviewStage, ReviewStatus, ReviewTemplate } from "./types";

type DbRow = Record<string, unknown>;
const asText = (v: unknown) => (v === null || v === undefined ? null : String(v));
const asNum = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export async function ensureReviewsReady(db: Database) {
  await ensureReviewGovernanceSchema(db);
}

export function mapTemplate(row: DbRow): ReviewTemplate {
  return {
    id: String(row.id),
    name: String(row.name ?? "Template"),
    department: asText(row.department),
    level: asText(row.level),
    rating_scale_max: Number(row.rating_scale_max ?? 5) || 5,
    competencies: parseJson<string[]>(row.competencies_json, []),
    questions: parseJson<string[]>(row.questions_json, []),
    created_by: String(row.created_by ?? ""),
    created_at: asText(row.created_at),
  };
}

export function mapParticipant(row: DbRow): ReviewParticipant {
  const resolvedId = row.participant_id ?? row.id;
  return {
    id: resolvedId ? String(resolvedId) : '',
    cycle_id: row.cycle_id ? String(row.cycle_id) : "",
    employee_id: String(row.employee_id),
    employee_name: String(row.employee_name ?? row.full_name ?? "Employee"),
    employee_code: String(row.employee_code ?? ""),
    department: String(row.department ?? ""),
    manager_employee_id: asText(row.manager_employee_id),
    status: row.status ? (String(row.status ?? "pending") as ReviewStatus) : "pending",
    current_stage: row.current_stage ? (String(row.current_stage ?? "self") as ReviewStage) : "self",
    self_submitted_at: asText(row.self_submitted_at),
    peer_submitted_at: asText(row.peer_submitted_at),
    manager_submitted_at: asText(row.manager_submitted_at),
    skip_level_submitted_at: asText(row.skip_level_submitted_at),
    hr_signed_off_at: asText(row.hr_signed_off_at),
    released_at: asText(row.released_at),
    acknowledged_at: asText(row.acknowledged_at),
    final_score: asNum(row.final_score),
    outcome_tag: (String(row.outcome_tag ?? "none") as OutcomeTag),
    outcome_note: asText(row.outcome_note),
    admin_score: asNum(row.admin_score),
    admin_advice: asText(row.admin_advice),
    promotion_decision: asText(row.promotion_decision),
    promoted_role: asText(row.promoted_role),
    promoted_title: asText(row.promoted_title),
    manager_score: asNum(row.manager_score),
    manager_advice: asText(row.manager_advice),
    role: asText(row.role),
    award: asText(row.award) ?? 'none',
    created_at: asText(row.created_at),
    updated_at: asText(row.updated_at),
  };
}

export async function listTemplates(db: Database): Promise<ReviewTemplate[]> {
  const rows = await db.all<DbRow[]>("SELECT * FROM review_templates ORDER BY created_at DESC");
  return rows.map(mapTemplate);
}

export async function createTemplate(db: Database, actorUserId: string, input: any): Promise<ReviewTemplate> {
  const id = randomUUID();
  const name = String(input?.name ?? "").trim();
  if (!name) throw new Error("Template name is required.");
  const rating = Math.max(2, Math.min(10, Number(input?.rating_scale_max ?? 5) || 5));
  const competencies = Array.isArray(input?.competencies) ? input.competencies.map((s: any) => String(s).trim()).filter(Boolean) : [];
  const questions = Array.isArray(input?.questions) ? input.questions.map((s: any) => String(s).trim()).filter(Boolean) : [];
  await db.run(
    `INSERT INTO review_templates (id, name, department, level, rating_scale_max, competencies_json, questions_json, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, name, input?.department ? String(input.department).trim() : null, input?.level ? String(input.level).trim() : null,
    rating, toJson(competencies), toJson(questions), actorUserId, nowIso(), nowIso()
  );
  const row = await db.get<DbRow>("SELECT * FROM review_templates WHERE id = ?", id);
  return mapTemplate(row as DbRow);
}

export async function getCycleConfig(db: Database, cycleId: string): Promise<CycleConfig> {
  const row = await db.get<DbRow>("SELECT period_id, config_json, cycle_type, template_id FROM performance_periods WHERE period_id = ?", cycleId);
  if (!row) return defaultConfig();
  return getConfigFromRow(row);
}

export async function saveCycleConfig(db: Database, cycleId: string, config: Partial<CycleConfig>, actor: { id: string; role: string }) {
  const existing = await db.get<DbRow>("SELECT period_id, config_json, cycle_type, template_id, name FROM performance_periods WHERE period_id = ?", cycleId);
  if (!existing) throw new Error("Cycle not found.");
  const before = getConfigFromRow(existing);
  const next = normalizeConfig({ ...before, ...config });
  await db.run(
    `UPDATE performance_periods SET config_json = ?, cycle_type = ?, template_id = ? WHERE period_id = ?`,
    toJson(next), next.cycle_type, next.template_id, cycleId
  );
  await writeAudit(db, { entity_type: "cycle", entity_id: cycleId, cycle_id: cycleId, participant_id: null, actor_user_id: actor.id, actor_role: actor.role, action: "cycle_config_updated", old_value: toJson(before), new_value: toJson(next), reason: null });
  return next;
}

function eligibleByTenure(hireDate: unknown, cutoffDays: number): boolean {
  if (!cutoffDays) return true;
  const raw = String(hireDate ?? "").trim();
  if (!raw) return true; // if unknown, do not exclude silently
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00Z`) : new Date(raw);
  if (Number.isNaN(d.getTime())) return true;
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  return days >= cutoffDays;
}

export async function seedDefaultScores(db: Database, cycleId: string): Promise<{ created: number }> {
  // Insert participant records for all active employees who don't have one in this cycle,
  // with a realistic default admin_score (68-94) if they don't already have one.
  const employees = await db.all<DbRow[]>(`SELECT employee_id, employee_name, employee_code, department, hire_date, manager_employee_id, status FROM employees WHERE LOWER(status) NOT IN ('inactive', 'terminated')`);
  let created = 0;
  for (const e of employees) {
    const existing = await db.get<{ id: string; admin_score: number | null }>(`SELECT id, admin_score FROM review_participants WHERE cycle_id = ? AND employee_id = ?`, cycleId as any, String(e.employee_id) as any);
    if (existing) {
      // Only set default admin_score if it's NULL (never overwrite an admin-saved score)
      if (existing.admin_score == null) {
        const defaultScore = 68 + Math.floor(Math.random() * 27); // 68-94
        await db.run(
          `UPDATE review_participants SET admin_score = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          defaultScore as any, existing.id as any
        );
      }
      continue;
    }
    const id = randomUUID();
    const defaultScore = 68 + Math.floor(Math.random() * 27); // 68-94
    await db.run(
      `INSERT INTO review_participants (id, cycle_id, employee_id, status, current_stage, outcome_tag, admin_score, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', 'self', 'none', ?, ?, ?)`,
      id as any, cycleId as any, String(e.employee_id) as any, defaultScore as any, nowIso() as any, nowIso() as any
    );
    created++;
  }
  if (created > 0) {
    await writeAudit(db, { entity_type: "cycle", entity_id: cycleId, cycle_id: cycleId, participant_id: null, actor_user_id: "system", actor_role: "system", action: "default_scores_seeded", old_value: null, new_value: toJson({ created }), reason: null });
  }
  return { created };
}

export async function syncParticipants(db: Database, cycleId: string, actor: { id: string; role: string }) {
  const config = await getCycleConfig(db, cycleId);
  const employees = await db.all<DbRow[]>(`SELECT employee_id, employee_name, employee_code, department, hire_date, manager_employee_id, status FROM employees`);
  let created = 0;
  for (const e of employees) {
    const status = String(e.status ?? "Active").toLowerCase();
    if (status.includes("inactive") || status.includes("terminated")) continue;
    if (!eligibleByTenure(e.hire_date, config.tenure_cutoff_days)) continue;
    const existing = await db.get<{ id: string }>(`SELECT id FROM review_participants WHERE cycle_id = ? AND employee_id = ?`, cycleId as any, String(e.employee_id) as any);
    if (existing) continue;
    const id = randomUUID();
    await db.run(
      `INSERT INTO review_participants (id, cycle_id, employee_id, status, current_stage, outcome_tag, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', 'self', 'none', ?, ?)`,
      id as any, cycleId as any, String(e.employee_id) as any, nowIso() as any, nowIso() as any
    );
    created++;
  }
  await seedDefaultScores(db, cycleId);
  await writeAudit(db, { entity_type: "cycle", entity_id: cycleId, cycle_id: cycleId, participant_id: null, actor_user_id: actor.id, actor_role: actor.role, action: "participants_synced", old_value: null, new_value: toJson({ created }), reason: null });
  return { created };
}

export async function listParticipants(db: Database, cycleId: string, scope?: { isWide: boolean; employeeIds: string[] }) {
  const args: SqlParam[] = [String(cycleId)];
  let where = "WHERE LOWER(COALESCE(e.status, 'active')) NOT IN ('inactive', 'terminated')";
  if (scope && !scope.isWide) {
    if (!scope.employeeIds.length) return [];
    where += ` AND CAST(e.employee_id AS TEXT) IN (${scope.employeeIds.map(() => "?").join(",")})`;
    args.push(...scope.employeeIds.map(String));
  }
  const rows = await db.all<DbRow[]>(
    `SELECT e.employee_id, e.employee_name, e.employee_code, e.department, e.manager_employee_id, e.email as employee_email, e.job_title, u.role,
       p.id as participant_id, p.cycle_id, p.status, p.current_stage, p.self_submitted_at, p.peer_submitted_at, p.manager_submitted_at, p.skip_level_submitted_at, p.hr_signed_off_at, p.released_at, p.acknowledged_at, p.final_score, p.outcome_tag, p.outcome_note, p.admin_score, p.admin_advice, p.promotion_decision, p.promoted_role, p.promoted_title, p.manager_score, p.manager_advice, p.award, p.created_at, p.updated_at
       FROM employees e
       LEFT JOIN users u ON u.employee_code = e.employee_code
       LEFT JOIN review_participants p
         ON CAST(p.employee_id AS TEXT) = CAST(e.employee_id AS TEXT)
        AND CAST(p.cycle_id AS TEXT) = CAST(? AS TEXT)
      ${where}
      ORDER BY e.department ASC, e.employee_name ASC`, ...args
  );
  return rows.map((r) => ({ ...mapParticipant(r), employee_email: asText(r.employee_email), job_title: asText(r.job_title), role: asText(r.role) }));
}

export async function getParticipant(db: Database, participantId: string) {
  const row = await db.get<DbRow>(
    `SELECT p.*, e.employee_name, e.employee_code, e.department, e.manager_employee_id
       FROM review_participants p
       LEFT JOIN employees e ON CAST(e.employee_id AS TEXT) = CAST(p.employee_id AS TEXT)
      WHERE p.id = ?`, participantId
  );
  return row ? mapParticipant(row) : null;
}

export async function listEntries(db: Database, participantId: string) {
  return db.all<DbRow[]>(`SELECT * FROM review_entries WHERE participant_id = ? ORDER BY created_at ASC`, participantId);
}

export async function upsertEntry(db: Database, input: { participantId: string; cycleId: string; employeeId: string; authorUserId: string; authorRole: string; stage: string; rating: number | null; comment: string; responses: any; submit: boolean; }) {
  const existing = await db.get<DbRow>(`SELECT * FROM review_entries WHERE participant_id = ? AND author_user_id = ? AND stage = ?`, input.participantId, input.authorUserId, input.stage);
  const now = nowIso();
  const status = input.submit ? "submitted" : "draft";
  if (existing) {
    await db.run(`UPDATE review_entries SET rating=?, comment=?, responses_json=?, status=?, submitted_at=?, updated_at=? WHERE id=?`,
      input.rating as any, input.comment as any, toJson(input.responses ?? {}) as any, status as any, (input.submit ? now : null) as any, now as any, String(existing.id) as any);
    return String(existing.id);
  }
  const id = randomUUID();
  await db.run(`INSERT INTO review_entries (id, participant_id, cycle_id, employee_id, author_user_id, author_role, stage, status, rating, responses_json, comment, submitted_at, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, input.participantId, input.cycleId, input.employeeId, input.authorUserId, input.authorRole, input.stage, status, input.rating, toJson(input.responses ?? {}), input.comment, input.submit ? now : null, now, now);
  return id;
}

export async function markStageSubmitted(db: Database, participantId: string, stage: string) {
  const now = nowIso();
  const col = stage === "self" ? "self_submitted_at" : stage === "manager" ? "manager_submitted_at" : stage === "skip_level" ? "skip_level_submitted_at" : stage === "hr_signoff" ? "hr_signed_off_at" : null;
  const nextStage = stage === "self" ? "manager" : stage === "manager" ? "skip_level" : stage === "skip_level" ? "hr_signoff" : "hr_signoff";
  const nextStatus = stage === "hr_signoff" ? "approved" : "in_progress";
  if (col) await db.run(`UPDATE review_participants SET ${col} = ?, current_stage = ?, status = ?, updated_at = ? WHERE id = ?`, now, nextStage, nextStatus, now, participantId);
  else await db.run(`UPDATE review_participants SET current_stage=?, status=?, updated_at=? WHERE id=?`, nextStage, nextStatus, now, participantId);
}

export async function reopenParticipant(db: Database, participantId: string, stage: ReviewStage, actor: {id:string;role:string}, reason: string) {
  const row = await db.get<DbRow>("SELECT * FROM review_participants WHERE id=?", participantId);
  if (!row) throw new Error("Participant not found.");
  const before = { status: row.status, current_stage: row.current_stage };
  const now = nowIso();
  // clear downstream timestamps for the reopened stage
  const clears: string[] = ["updated_at = ?", "status = 'reopened'", "current_stage = ?"];
  const args: SqlParam[] = [now, stage];
  const stageCols: Record<string,string> = { self:"self_submitted_at", manager:"manager_submitted_at", skip_level:"skip_level_submitted_at", hr_signoff:"hr_signed_off_at" };
  const order = ["self","manager","skip_level","hr_signoff"];
  const start = order.indexOf(stage);
  for (let i=start;i<order.length;i++){ const c = stageCols[order[i]]; if(c){ clears.push(`${c} = NULL`); } }
  if (start <= order.indexOf("hr_signoff")) { clears.push("released_at = NULL", "acknowledged_at = NULL"); }
  args.push(participantId);
  await db.run(`UPDATE review_participants SET ${clears.join(", ")} WHERE id = ?`, ...args);
  await db.run(`UPDATE review_entries SET status='draft', submitted_at=NULL, updated_at=? WHERE participant_id=? AND stage=?`, now, participantId, stage);
  await writeAudit(db, { entity_type:"participant", entity_id: participantId, cycle_id: String(row.cycle_id), participant_id: participantId, actor_user_id: actor.id, actor_role: actor.role, action:"reopened", old_value: toJson(before), new_value: toJson({status:"reopened", current_stage: stage}), reason });
}

export async function reassignManager(db: Database, employeeId: string, newManagerEmployeeId: string | null, actor:{id:string;role:string}, reason: string) {
  const row = await db.get<DbRow>("SELECT employee_id, manager_employee_id, employee_name FROM employees WHERE employee_id=?", employeeId);
  if (!row) throw new Error("Employee not found.");
  const before = row.manager_employee_id ?? null;
  await db.run("UPDATE employees SET manager_employee_id = ? WHERE employee_id = ?", newManagerEmployeeId, employeeId);
  await writeAudit(db, { entity_type:"employee", entity_id: employeeId, cycle_id: null, participant_id: null, actor_user_id: actor.id, actor_role: actor.role, action:"manager_reassigned", old_value: toJson(before), new_value: toJson(newManagerEmployeeId), reason });
  return { employeeId, before, after: newManagerEmployeeId };
}

export async function setFinalScore(db: Database, participantId: string, newScore: number, actor:{id:string;role:string}, reason: string) {
  const row = await db.get<DbRow>("SELECT * FROM review_participants WHERE id=?", participantId);
  if (!row) throw new Error("Participant not found.");
  const config = await getCycleConfig(db, String(row.cycle_id));
  // rating scale max is on template; fallback 5. We'll cap at 100 for overall score semantics.
  const template = config.template_id ? await db.get<DbRow>("SELECT rating_scale_max FROM review_templates WHERE id=?", config.template_id) : null;
  const max = template?.rating_scale_max ? Number(template.rating_scale_max) : 100;
  // allow 0-100 overall or 0-max; accept as given but clamp 0-100 for this system's score model
  const score = clampScore(newScore, 100);
  const before = row.final_score ?? null;
  await db.run("UPDATE review_participants SET final_score=?, updated_at=? WHERE id=?", score, nowIso(), participantId);
  await writeAudit(db, { entity_type:"participant", entity_id: participantId, cycle_id: String(row.cycle_id), participant_id: participantId, actor_user_id: actor.id, actor_role: actor.role, action:"rating_adjusted", old_value: toJson(before), new_value: toJson(score), reason });
  return { before, after: score, scaleMax: max };
}

export async function releaseParticipant(db: Database, participantId: string, actor:{id:string;role:string}) {
  const row = await db.get<DbRow>("SELECT * FROM review_participants WHERE id=?", participantId);
  if (!row) throw new Error("Participant not found.");
  if (row.status !== "approved" && row.status !== "released") throw new Error("Participant must be HR-signed-off/approved before release.");
  await db.run("UPDATE review_participants SET status='released', released_at=?, updated_at=? WHERE id=?", nowIso(), nowIso(), participantId);
  await writeAudit(db, { entity_type:"participant", entity_id: participantId, cycle_id: String(row.cycle_id), participant_id: participantId, actor_user_id: actor.id, actor_role: actor.role, action:"released", old_value: toJson(row.status), new_value: toJson("released"), reason: null });
}

export async function acknowledgeParticipant(db: Database, participantId: string, actor:{id:string;role:string}) {
  const row = await db.get<DbRow>("SELECT * FROM review_participants WHERE id=?", participantId);
  if (!row) throw new Error("Participant not found.");
  if (row.status !== "released" && row.status !== "acknowledged") throw new Error("Review is not released yet.");
  await db.run("UPDATE review_participants SET status='acknowledged', acknowledged_at=?, updated_at=? WHERE id=?", nowIso(), nowIso(), participantId);
  await writeAudit(db, { entity_type:"participant", entity_id: participantId, cycle_id: String(row.cycle_id), participant_id: participantId, actor_user_id: actor.id, actor_role: actor.role, action:"acknowledged", old_value: toJson(row.status), new_value: toJson("acknowledged"), reason: null });
}

export async function setOutcome(db: Database, participantId: string, tag: OutcomeTag, note: string | null, actor:{id:string;role:string}) {
  const row = await db.get<DbRow>("SELECT * FROM review_participants WHERE id=?", participantId);
  if (!row) throw new Error("Participant not found.");
  const before = { outcome_tag: row.outcome_tag, outcome_note: row.outcome_note };
  await db.run("UPDATE review_participants SET outcome_tag=?, outcome_note=?, updated_at=? WHERE id=?", tag, note, nowIso(), participantId);
  await writeAudit(db, { entity_type:"participant", entity_id: participantId, cycle_id: String(row.cycle_id), participant_id: participantId, actor_user_id: actor.id, actor_role: actor.role, action:"outcome_updated", old_value: toJson(before), new_value: toJson({outcome_tag:tag,outcome_note:note}), reason: null });
}

export async function listAudit(db: Database, cycleId: string, limit = 200) {
  return db.all<DbRow[]>(`SELECT a.*, u.full_name as actor_name FROM review_audit_log a LEFT JOIN users u ON u.id = a.actor_user_id WHERE a.cycle_id = ? ORDER BY a.created_at DESC LIMIT ?`, cycleId, limit);
}


