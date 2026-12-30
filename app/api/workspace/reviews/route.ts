import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

export const dynamic = 'force-dynamic';
import { getDb } from "@/lib/db/client";
import { requireApiUser } from "@/lib/auth/api-guard";
import { getDataScope, employeeScopeSql } from "@/lib/auth/scope";
import { writeAudit, toJson, parseJson } from "@/lib/reviews/service";
import { ensureReviewsReady, listTemplates, createTemplate, getCycleConfig, saveCycleConfig, syncParticipants, listParticipants, listEntries, upsertEntry, markStageSubmitted, reopenParticipant, reassignManager, setFinalScore, releaseParticipant, acknowledgeParticipant, setOutcome, listAudit, getParticipant, seedDefaultScores } from "@/lib/reviews/repo";
import { assertReason, clampScore, getConfigFromRow, nowIso } from "@/lib/reviews/service";

function err(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(["admin","hr","manager","employee"]);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const action = searchParams.get("action") || "overview";
  const cycleId = searchParams.get("cycle_id") || "";
  try {
    const db = await getDb();
    await ensureReviewsReady(db);
    const scope = await getDataScope(auth.session);

    if (action === "templates") {
      return NextResponse.json({ templates: await listTemplates(db) });
    }

    if (action === "cycle-config") {
      if (!cycleId) return err("cycle_id is required");
      const config = await getCycleConfig(db, cycleId);
      return NextResponse.json({ config });
    }

    if (action === "participants") {
      if (!cycleId) return err("cycle_id is required");
      // Seed default scores for all employees in this cycle (idempotent)
      await seedDefaultScores(db, cycleId);
      // managers/employees scoped to their own records; HR/admin wide
      const participants = await listParticipants(db, cycleId, scope);
      const config = await getCycleConfig(db, cycleId);
      // completion summary
      const summary = {
        total: participants.length,
        self: participants.filter(p=>p.self_submitted_at).length,
        peer: participants.filter(p=>p.peer_submitted_at).length,
        manager: participants.filter(p=>p.manager_submitted_at).length,
        skip_level: participants.filter(p=>p.skip_level_submitted_at).length,
        hr_signoff: participants.filter(p=>p.hr_signed_off_at).length,
        released: participants.filter(p=>p.released_at).length,
        acknowledged: participants.filter(p=>p.acknowledged_at).length,
      };
      return NextResponse.json({ participants, config, summary });
    }

    if (action === "entries") {
      const participantId = searchParams.get("participant_id") || "";
      if (!participantId) return err("participant_id is required");
      const participant = await getParticipant(db, participantId);
      if (!participant) return err("Participant not found", 404);
      // access check
      if (!scope.isWide && !scope.employeeIds.includes(participant.employee_id)) return err("Forbidden", 403);
      const entries = await listEntries(db, participantId);
      // hide peer authorship when anonymous unless admin/hr
      const config = await getCycleConfig(db, participant.cycle_id);
      const redacted = entries.map((e: any) => {
        if (e.stage === "peer" && config.peer_feedback_anonymous && auth.session.role !== "admin" && auth.session.role !== "hr") {
          return { ...e, author_user_id: null, author_role: "peer", anonymous: true };
        }
        return { ...e, anonymous: false };
      });
      // also include peer feedback table
      const peerRows = await db.all<any[]>("SELECT * FROM review_peer_feedback WHERE participant_id = ? ORDER BY created_at ASC", participantId);
      const peer = peerRows.map(r => ({
        id: r.id, rating: r.rating, comment: r.comment, submitted_at: r.submitted_at,
        author_user_id: (config.peer_feedback_anonymous && auth.session.role !== "admin" && auth.session.role !== "hr") ? null : r.author_user_id,
        anonymous: !!r.is_anonymous,
      }));
      return NextResponse.json({ participant, entries: redacted, peer, config });
    }

    if (action === "calibration") {
      if (!cycleId) return err("cycle_id is required");
      if (!["admin","hr","manager"].includes(auth.session.role)) return err("Forbidden", 403);
      // managers only see own scope (department) via participant list scope
      const participants = await listParticipants(db, cycleId, scope);
      // aggregate manager ratings / scores
      const rows = [];
      for (const p of participants) {
        const mgr = await db.get<any>("SELECT rating, comment, author_user_id FROM review_entries WHERE participant_id=? AND stage='manager' AND status='submitted' ORDER BY updated_at DESC LIMIT 1", p.id);
        const flags: string[] = [];
        const comment = String(mgr?.comment ?? "");
        if (/(always|never|attitude|personality|lazy|stupid)/i.test(comment)) flags.push("language");
        if (comment.trim().length > 0 && comment.trim().length < 15) flags.push("too_short");
        if (mgr?.rating != null && p.final_score != null && Math.abs(Number(mgr.rating) * 20 - Number(p.final_score)) > 25) flags.push("large_adjustment");
        rows.push({
          participant_id: p.id,
          employee_id: p.employee_id,
          employee_name: p.employee_name,
          department: p.department,
          manager_score: mgr?.rating != null ? Number(mgr.rating) : null,
          final_score: p.final_score,
          status: p.status,
          outcome_tag: p.outcome_tag,
          flags,
        });
      }
      // distribution by department
      const byDept: Record<string, {count:number; avg:number|null; scores:number[]}> = {};
      for (const r of rows) {
        const k = r.department || "Unassigned";
        byDept[k] = byDept[k] || {count:0, avg:null, scores:[]};
        byDept[k].count++;
        if (r.final_score != null) byDept[k].scores.push(Number(r.final_score));
        else if (r.manager_score != null) byDept[k].scores.push(Number(r.manager_score) * 20);
      }
      const distribution = Object.entries(byDept).map(([department,v]) => ({ department, count: v.count, avg: v.scores.length? +(v.scores.reduce((a,b)=>a+b,0)/v.scores.length).toFixed(1): null }));
      return NextResponse.json({ rows, distribution });
    }

    if (action === "audit") {
      if (!cycleId) return err("cycle_id is required");
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const audits = await listAudit(db, cycleId, 200);
      return NextResponse.json({ audits });
    }

    if (action === "task-metrics") {
      const employeeId = searchParams.get("employee_id") || "";
      const cycleIdParam = searchParams.get("cycle_id") || "";
      if (!employeeId || !cycleIdParam) return err("employee_id and cycle_id are required");
      const cycle = await db.get<{ start_date: string; end_date: string }>("SELECT start_date, end_date FROM performance_periods WHERE period_id = ?", cycleIdParam);
      if (!cycle) return err("Cycle not found", 404);
      const tasks = await db.all<any[]>(
        `SELECT id, title, status, priority, due_date, completed_at FROM tasks
         WHERE assigned_to_employee_id = ? AND due_date >= ? AND due_date <= ?
         ORDER BY due_date ASC`,
        employeeId, cycle.start_date, cycle.end_date
      );
      const total = tasks.length;
      const completed = tasks.filter((t) => t.status === "completed").length;
      const overdue = tasks.filter((t) => t.status !== "completed" && t.due_date < new Date().toISOString().slice(0, 10)).length;
      const inProgress = tasks.filter((t) => t.status === "in_progress").length;
      const pending = tasks.filter((t) => t.status === "pending").length;
      return NextResponse.json({
        cycle_id: cycleIdParam, employee_id: employeeId,
        total_tasks: total,
        completed_tasks: completed,
        overdue_tasks: overdue,
        in_progress_tasks: inProgress,
        pending_tasks: pending,
        completion_rate: total > 0 ? Math.round((completed / total) * 100) : 0,
        tasks,
      });
    }

    if (action === "export") {
      if (!cycleId) return err("cycle_id is required");
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const format = (searchParams.get("format") || "json").toLowerCase();
      const participants = await listParticipants(db, cycleId, { isWide: true, employeeIds: [] });
      const audits = await listAudit(db, cycleId, 1000);
      const payload = { cycle_id: cycleId, exported_at: new Date().toISOString(), participants, audits };
      if (format === "csv") {
        const header = ["employee_name","employee_code","department","status","current_stage","final_score","outcome_tag","outcome_note","acknowledged_at","released_at"]; 
        const lines = [header.join(",")];
        for (const p of participants) {
          lines.push(header.map(h => {
            const v = (p as any)[h] ?? "";
            const s = String(v).replace(/"/g,'""');
            return `"${s}"`;
          }).join(","));
        }
        return new NextResponse(lines.join("\n"), { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="review-cycle-${cycleId}.csv"` } });
      }
      return new NextResponse(JSON.stringify(payload, null, 2), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="review-cycle-${cycleId}.json"` } });
    }

    return err("Unknown action", 400);
  } catch (e: any) {
    console.error("reviews GET error", e);
    return NextResponse.json({ error: e?.message || "Failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(["admin","hr","manager","employee"]);
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  const action = String(body?.action || "");
  try {
    const db = await getDb();
    await ensureReviewsReady(db);
    const scope = await getDataScope(auth.session);
    const actor = { id: auth.session.userId, role: auth.session.role };

    if (action === "create-template") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const template = await createTemplate(db, actor.id, body.data || {});
      return NextResponse.json({ template }, { status: 201 });
    }

    if (action === "save-cycle-config") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const cycleId = String(body.cycle_id || "");
      if (!cycleId) return err("cycle_id is required");
      const config = await saveCycleConfig(db, cycleId, body.config || {}, actor);
      return NextResponse.json({ config });
    }

    if (action === "sync-participants") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const cycleId = String(body.cycle_id || "");
      if (!cycleId) return err("cycle_id is required");
      const result = await syncParticipants(db, cycleId, actor);
      return NextResponse.json(result);
    }

    if (action === "create-cycle") {
      if (!["admin","super_admin"].includes(auth.session.role)) return err("Forbidden", 403);
      const name = String(body.name || "").trim();
      const starts_on = String(body.starts_on || "");
      const ends_on = String(body.ends_on || "");
      const status = String(body.status || "Draft");
      const duration_days = Number(body.duration_days || 90);
      const cycle_type = String(body.cycle_type || "90_day");

      if (!name) return err("Cycle name is required.");
      if (!starts_on || !ends_on) return err("Start and end dates are required.");
      if (ends_on < starts_on) return err("End date must be after start date.");
      if (!["Draft","Active"].includes(status)) return err("Invalid status.");

      const cols = await db.all<{ name: string; type: string }[]>("PRAGMA table_info(performance_periods)");
      const periodIdCol = cols.find((c) => c.name === "period_id");
      const isIntegerPk = /^INT/i.test(String(periodIdCol?.type ?? ""));
      const createdAt = nowIso();
      let id: string;
      if (isIntegerPk) {
        const res = await db.run(
          `INSERT INTO performance_periods (name, start_date, end_date, status, cycle_type, duration_days, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          name, starts_on, ends_on, status, cycle_type, duration_days, createdAt
        );
        id = String(res.lastID);
      } else {
        id = randomUUID();
        await db.run(
          `INSERT INTO performance_periods (period_id, name, start_date, end_date, status, cycle_type, duration_days, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          id, name, starts_on, ends_on, status, cycle_type, duration_days, createdAt
        );
      }

      // Auto-sync participants for the new cycle (seeds default scores)
      const syncResult = await syncParticipants(db, id, { id: auth.session.userId, role: auth.session.role })
        .catch((e) => {
          console.error("[Reviews] Participant sync for new cycle failed:", e);
          return { created: 0 };
        });

      await writeAudit(db, {
        entity_type: "cycle",
        entity_id: id,
        cycle_id: id,
        participant_id: null,
        actor_user_id: auth.session.userId,
        actor_role: auth.session.role,
        action: "cycle_created",
        old_value: null,
        new_value: toJson({ name, starts_on, ends_on, status, cycle_type, duration_days }),
        reason: null,
      });

      return NextResponse.json({ ok: true, cycle: { id, name, starts_on, ends_on, status, cycle_type, duration_days }, rosterCount: syncResult.created });
    }

    if (action === "submit-entry") {
      const participantId = String(body.participant_id || "");
      const stage = String(body.stage || "");
      if (!participantId || !stage) return err("participant_id and stage are required");
      const participant = await getParticipant(db, participantId);
      if (!participant) return err("Participant not found", 404);
      // access rules
      if (stage === "self") {
        // employee can submit only for own record
        if (!scope.isWide && !scope.employeeIds.includes(participant.employee_id)) return err("Forbidden", 403);
        // ensure it's actually the self owner (narrow: ownEmployeeId)
        if (auth.session.role === "employee" && scope.ownEmployeeId !== participant.employee_id) return err("Forbidden", 403);
        // employees/managers/hr/admin all may have own record, but only the subject should self-review
        if (auth.session.role !== "admin" && auth.session.role !== "hr" && scope.ownEmployeeId !== participant.employee_id) return err("Only the employee can submit a self-review.", 403);
      } else if (stage === "peer") {
        // any authenticated employee/manager/hr/admin except the subject can submit peer feedback
        if (scope.ownEmployeeId && scope.ownEmployeeId === participant.employee_id) return err("You cannot submit peer feedback for yourself.", 403);
      } else if (stage === "manager" || stage === "skip_level") {
        if (!["admin","hr","manager"].includes(auth.session.role)) return err("Forbidden", 403);
        if (auth.session.role === "manager" && !scope.employeeIds.includes(participant.employee_id)) return err("Forbidden", 403);
      } else if (stage === "hr_signoff") {
        if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      } else {
        return err("Invalid stage");
      }

      const config = await getCycleConfig(db, participant.cycle_id);
      const template = config.template_id ? await db.get<any>("SELECT * FROM review_templates WHERE id=?", config.template_id) : null;
      const scaleMax = template?.rating_scale_max ? Number(template.rating_scale_max) : 5;
      const rating = body.rating === null || body.rating === undefined || body.rating === "" ? null : clampScore(Number(body.rating), scaleMax);
      const comment = String(body.comment ?? "").trim();
      const responses = body.responses && typeof body.responses === "object" ? body.responses : {};
      const submit = body.submit !== false;

      if (stage === "peer") {
        // store in peer feedback table (anonymous option)
        await db.run(`INSERT INTO review_peer_feedback (id, participant_id, cycle_id, employee_id, author_user_id, is_anonymous, rating, comment, submitted_at, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
          randomUUID(), participant.id, participant.cycle_id, participant.employee_id, actor.id, config.peer_feedback_anonymous ? 1 : 0,
          rating, comment, submit ? new Date().toISOString() : null, new Date().toISOString());
        if (submit) await db.run("UPDATE review_participants SET peer_submitted_at=?, updated_at=? WHERE id=?", new Date().toISOString(), new Date().toISOString(), participant.id);
        await writeAudit(db, { entity_type:"participant", entity_id: participant.id, cycle_id: participant.cycle_id, participant_id: participant.id, actor_user_id: actor.id, actor_role: actor.role, action:"peer_feedback_submitted", old_value:null, new_value: toJson({rating, anonymous: config.peer_feedback_anonymous}), reason:null });
        return NextResponse.json({ ok: true });
      }

      await upsertEntry(db, { participantId: participant.id, cycleId: participant.cycle_id, employeeId: participant.employee_id, authorUserId: actor.id, authorRole: actor.role, stage, rating, comment, responses, submit });
      if (submit) {
        await markStageSubmitted(db, participant.id, stage);
        // when manager submits, also set a provisional final score if none
        if (stage === "manager" && rating != null) {
          const current = await db.get<any>("SELECT final_score FROM review_participants WHERE id=?", participant.id);
          if (current && current.final_score == null) {
            const scaled = Math.round((rating / scaleMax) * 1000) / 10; // 0-100
            await db.run("UPDATE review_participants SET final_score=?, updated_at=? WHERE id=?", scaled, new Date().toISOString(), participant.id);
          }
        }
        if (stage === "hr_signoff") {
          // mark approved handled in markStageSubmitted
        }
      }
      await writeAudit(db, { entity_type:"participant", entity_id: participant.id, cycle_id: participant.cycle_id, participant_id: participant.id, actor_user_id: actor.id, actor_role: actor.role, action:`${stage}_${submit ? "submitted":"saved"}`, old_value:null, new_value: toJson({rating, submitted: submit}), reason:null });
      return NextResponse.json({ ok: true });
    }

    if (action === "reopen") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const reason = assertReason(body.reason);
      if (!reason) return err("A reason (min 3 chars) is required to reopen.");
      await reopenParticipant(db, String(body.participant_id||""), String(body.stage||"self") as any, actor, reason);
      return NextResponse.json({ ok: true });
    }

    if (action === "reassign-manager") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const reason = assertReason(body.reason);
      if (!reason) return err("A reason is required to reassign a reviewer.");
      const result = await reassignManager(db, String(body.employee_id||""), body.new_manager_employee_id ? String(body.new_manager_employee_id) : null, actor, reason);
      return NextResponse.json(result);
    }

    if (action === "adjust-score") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const reason = assertReason(body.reason);
      if (!reason) return err("A reason is required to adjust a final rating.");
      const result = await setFinalScore(db, String(body.participant_id||""), Number(body.final_score), actor, reason);
      return NextResponse.json(result);
    }

    if (action === "release") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      await releaseParticipant(db, String(body.participant_id||""), actor);
      return NextResponse.json({ ok: true });
    }

    if (action === "release-all") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      const cycleId = String(body.cycle_id||"");
      if (!cycleId) return err("cycle_id is required");
      const participants = await listParticipants(db, cycleId, { isWide: true, employeeIds: [] });
      let released = 0;
      for (const p of participants) {
        if (p.status === "approved") { await releaseParticipant(db, p.id, actor); released++; }
      }
      return NextResponse.json({ released });
    }

    if (action === "acknowledge") {
      const participantId = String(body.participant_id||"");
      const p = await getParticipant(db, participantId);
      if (!p) return err("Participant not found", 404);
      if (!scope.isWide && scope.ownEmployeeId !== p.employee_id) return err("Forbidden", 403);
      if (auth.session.role === "employee" && scope.ownEmployeeId !== p.employee_id) return err("Forbidden", 403);
      // manager/hr/admin can acknowledge only if it's their own record; keep simple:
      if (scope.ownEmployeeId !== p.employee_id && !["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      // allow the subject (any role) to acknowledge own released review
      if (scope.ownEmployeeId !== p.employee_id) return err("Only the employee can acknowledge their review.", 403);
      await acknowledgeParticipant(db, participantId, actor);
      return NextResponse.json({ ok: true });
    }

    if (action === "set-outcome") {
      if (!["admin","hr"].includes(auth.session.role)) return err("Forbidden", 403);
      await setOutcome(db, String(body.participant_id||""), String(body.outcome_tag||"none") as any, body.outcome_note ? String(body.outcome_note) : null, actor);
      return NextResponse.json({ ok: true });
    }

    if (action === "submit-admin-review") {
      if (!["admin","super_admin"].includes(auth.session.role)) return err("Forbidden", 403);
      const participantId = String(body.participant_id || "");
      const adminScore = body.admin_score === null || body.admin_score === undefined || body.admin_score === "" ? null : Number(body.admin_score);
      const adminAdvice = String(body.admin_advice || "").trim();
      const promotionDecision = String(body.promotion_decision || "keep_current");
      const promotedRole = String(body.promoted_role || "").trim() || null;
      const promotedTitle = String(body.promoted_title || "").trim() || null;
      const award = String(body.award || "none");

      if (!participantId) return err("participant_id is required");
      if (adminScore === null || adminScore < 0 || adminScore > 100 || !Number.isInteger(adminScore)) {
        return err("Final score must be an integer between 0 and 100.");
      }
      if (!adminAdvice) {
        return err("Improvement advice is required.");
      }
      if (!["promote", "keep_current", "needs_coaching"].includes(promotionDecision)) {
        return err("Invalid promotion decision.");
      }
      const allowedPromotionRoles = ["employee", "manager", "hr", "admin", "super_admin"];
      if (promotionDecision === "promote" && !promotedTitle) {
        return err("A new title is required when promoting.");
      }
      if (promotionDecision === "promote" && promotedRole && !allowedPromotionRoles.includes(promotedRole)) {
        return err("Invalid promotion role. Choose employee, manager, hr, or admin.");
      }
      if (!["none", "employee_of_the_month", "employee_of_the_year", "manager_of_the_month", "manager_of_the_year"].includes(award)) {
        return err("Invalid award.");
      }

      const participant = await getParticipant(db, participantId);
      if (!participant) return err("Participant not found", 404);

      await db.run(
        `UPDATE review_participants
          SET admin_score = ?, admin_advice = ?, promotion_decision = ?,
              promoted_role = ?, promoted_title = ?,
              award = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        adminScore, adminAdvice, promotionDecision, promotedRole, promotedTitle, award, participantId
      );

      // If promoting, update the employee's title and (when a valid role is given) account role
      if (promotionDecision === "promote") {
        await db.run(
          `UPDATE employees SET job_title = ? WHERE CAST(employee_id AS TEXT) = CAST(? AS TEXT)`,
          promotedTitle, participant.employee_id
        );
        if (promotedRole && participant.employee_code) {
          await db.run(
            `UPDATE users SET role = ? WHERE employee_code = ?`,
            promotedRole, participant.employee_code
          );
        }
      }

      await writeAudit(db, {
        entity_type: "participant",
        entity_id: participant.id,
        cycle_id: participant.cycle_id,
        participant_id: participant.id,
        actor_user_id: actor.id,
        actor_role: actor.role,
        action: "admin_review_submitted",
        old_value: null,
        new_value: toJson({ admin_score: adminScore, promotion_decision: promotionDecision, promoted_role: promotedRole, promoted_title: promotedTitle }),
        reason: null,
      });

      return NextResponse.json({ ok: true });
    }

    if (action === "submit-manager-review") {
      if (auth.session.role !== "manager") return err("Forbidden", 403);
      const participantId = String(body.participant_id || "");
      const managerScore = body.manager_score === null || body.manager_score === undefined || body.manager_score === "" ? null : Number(body.manager_score);
      const managerAdvice = String(body.manager_advice || "").trim();

      if (!participantId) return err("participant_id is required");
      if (managerScore === null || managerScore < 0 || managerScore > 100 || !Number.isInteger(managerScore)) {
        return err("Score must be an integer between 0 and 100.");
      }
      if (!managerAdvice) {
        return err("A short review note is required.");
      }

      const participant = await getParticipant(db, participantId);
      if (!participant) return err("Participant not found", 404);

      // Manager can only review employees in their own department scope
      if (!scope.isWide && !scope.employeeIds.includes(participant.employee_id)) {
        return err("Forbidden: you can only review employees in your own department.", 403);
      }

      await upsertEntry(db, {
        participantId: participant.id,
        cycleId: participant.cycle_id,
        employeeId: participant.employee_id,
        authorUserId: actor.id,
        authorRole: actor.role,
        stage: "manager",
        rating: managerScore,
        comment: managerAdvice,
        responses: { score: managerScore },
        submit: true,
      });
      await markStageSubmitted(db, participant.id, "manager");
      // Set provisional final score from manager score if none exists
      const current = await db.get<any>("SELECT final_score FROM review_participants WHERE id=?", participant.id);
      if (current && current.final_score == null) {
        await db.run("UPDATE review_participants SET final_score=?, updated_at=? WHERE id=?", managerScore, new Date().toISOString(), participant.id);
      }
      await db.run(
        `UPDATE review_participants
          SET manager_score = ?, manager_advice = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        managerScore, managerAdvice, participantId
      );

      await writeAudit(db, {
        entity_type: "participant",
        entity_id: participant.id,
        cycle_id: participant.cycle_id,
        participant_id: participant.id,
        actor_user_id: actor.id,
        actor_role: actor.role,
        action: "manager_review_submitted",
        old_value: null,
        new_value: toJson({ manager_score: managerScore, manager_advice: managerAdvice }),
        reason: null,
      });

      return NextResponse.json({ ok: true });
    }

    return err("Unknown action", 400);
  } catch (e: any) {
    console.error("reviews POST error", e);
    return NextResponse.json({ error: e?.message || "Failed" }, { status: 500 });
  }
}
