"use client";

import React, { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  Cog,
  Download,
  FileText,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trophy,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useWorkspaceRole } from "@/components/workspace-user";

type Cycle = { id: string; name: string; starts_on: string | null; ends_on: string | null; status: string; config?: any; cycle_type?: string; duration_days?: number };
type Employee = { id: string; full_name: string; employee_code: string; department: string; job_title: string; status: string; average_score?: number | null };
type Assessment = { id: string; employee_id: string; cycle_id: string; overall_score: number; reviewer: string; feedback: string; created_at: string | null };
type Participant = {
  id: string; cycle_id: string; employee_id: string; employee_name: string; employee_code: string; department: string; job_title?: string;
  status: string; current_stage: string; self_submitted_at: string|null; peer_submitted_at: string|null; manager_submitted_at: string|null; skip_level_submitted_at: string|null; hr_signed_off_at: string|null; released_at: string|null; acknowledged_at: string|null;
  final_score: number|null; outcome_tag: string; outcome_note: string|null;
  admin_score: number|null; admin_advice: string|null; promotion_decision: string|null; promoted_role: string|null; promoted_title: string|null;
  award: string|null; role: string|null;
  manager_score: number|null; manager_advice: string|null;
};

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d; });
async function postJson(body: any) {
  const r = await fetch("/api/workspace/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d;
}
function fmt(v: string | null) { return v ? new Date(v).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "Not yet"; }
function pct(n: number, total: number) { return total ? Math.round((n / total) * 100) : 0; }

function formatPromotionDecision(d: string): string {
  switch (d) {
    case "promote": return "Promoted";
    case "keep_current": return "Kept current role";
    case "needs_coaching": return "Needs coaching";
    default: return d;
  }
}

function formatAward(a: string | null): string {
  if (!a || a === "none") return "None";
  switch (a) {
    case "employee_of_the_month": return "Employee of the Month";
    case "employee_of_the_year": return "Employee of the Year";
    default: return a;
  }
}

function awardBadge(award: string | null): React.ReactNode {
  if (!award || award === "none") return null;
  const color = award === "employee_of_the_year" ? "#b3402e" : award === "employee_of_the_month" ? "#1f7a55" : "#667085";
  const label = formatAward(award);
  return (
    <span style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      padding: "3px 8px",
      borderRadius: 20,
      border: `1px solid ${color}`,
      background: color === "#b3402e" ? "#fdf3f2" : color === "#1f7a55" ? "#f0f8f4" : "#f3f5f8",
      color,
      fontSize: 10,
      fontWeight: 600,
      textTransform: "uppercase",
      letterSpacing: "0.3px",
    }}>
      <Trophy size={11} />
      {label}
    </span>
  );
}

function Stepper({ steps }: { steps: { label: string; state: "done" | "current" | "todo" }[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${steps.length}, minmax(0,1fr))`, gap: 10, margin: "12px 0 4px" }}>
      {steps.map((s, i) => (
        <div key={s.label} style={{ padding: "12px 10px", borderRadius: 10, border: "1px solid #e6ebf0", background: s.state === "done" ? "#f2fbf7" : s.state === "current" ? "#f5f9ff" : "#fafbfc" }}>
          <div style={{ fontSize: 11, color: "#667085", marginBottom: 3 }}>Step {i + 1}</div>
          <div style={{ fontWeight: 600, color: "#17324d", display: "flex", gap: 7, alignItems: "center" }}>
            {s.state === "done" ? <CheckCircle2 size={15} color="#1f7a55" /> : s.state === "current" ? <Clock3 size={15} color="#2f6fed" /> : <span style={{ width: 15, height: 15, borderRadius: 999, border: "1px solid #c9d4df", display: "inline-block" }} />}
            <span>{s.label}</span>
          </div>
          <div style={{ fontSize: 11, marginTop: 3, color: s.state === "done" ? "#1f7a55" : s.state === "current" ? "#2f6fed" : "#667085" }}>{s.state === "done" ? "Completed" : s.state === "current" ? "Your next action" : "Coming up"}</div>
        </div>
      ))}
    </div>
  );
}

export function ReviewWorkspace({
  section,
  cycles,
  employees,
  assessments,
}: {
  section: string;
  cycles: Cycle[];
  employees: Employee[];
  assessments: Assessment[];
  employeeMap: Map<string, Employee>;
  cycleMap: Map<string, Cycle>;
}) {
  const role = useWorkspaceRole();
  const { mutate: globalMutate } = useSWRConfig();
  const [cycleId, setCycleId] = useState<string>(cycles[0]?.id || "");
  useEffect(() => { if (!cycleId && cycles[0]?.id) setCycleId(cycles[0].id); }, [cycles, cycleId]);

  const isAdmin = role === "admin" || role === "super_admin";
  const isHR = role === "hr";
  const isManager = role === "manager";
  const isEmployee = role === "employee";

  const { data: participantData, mutate: mutateParticipants, error: partErr } = useSWR(cycleId ? ["review-participants", cycleId, role] : null, () => fetcher(`/api/workspace/reviews?action=participants&cycle_id=${encodeURIComponent(cycleId)}`));

  const participants: Participant[] = participantData?.participants ?? [];
  const config = participantData?.config;
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function refreshAll() {
    await mutateParticipants();
    globalMutate((key) => Array.isArray(key) && key[0] === "workpulse-workspace");
  }
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setNotice(null);
    try { await fn(); setNotice({ tone: "success", message: label }); await refreshAll(); }
    catch (e: any) { setNotice({ tone: "error", message: e.message || "Action failed." }); }
    finally { setBusy(null); }
  }

  if (isAdmin) {
    return <AdminReviewView cycles={cycles} assessments={assessments} participants={participants} busy={busy} run={run} cycleId={cycleId} setNotice={setNotice} refreshAll={refreshAll} />;
  }

  if (isManager) {
    return <ManagerReviews participants={participants} cycle={cycles.find((c) => c.id === cycleId)} config={config} busy={busy} run={run} refreshAll={refreshAll} cycleId={cycleId} setNotice={setNotice} partErr={partErr} />;
  }

  // Employee & HR: read-only view of own review
  return (
    <EmployeeReviews participant={participants[0] ?? null} cycle={cycles.find((c) => c.id === cycleId)} config={config} busy={busy} run={run} isHR={isHR} />
  );
}

/* ── Employee / HR read-only review ── */

function EmployeeReviews({ participant, cycle, config, busy, run, isHR }: { participant: Participant | null; cycle: Cycle | undefined; config: any; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; isHR: boolean }) {
  const p: Participant | null = participant;

  const released = !!p?.released_at || p?.status === "released" || p?.status === "acknowledged";
  const acknowledged = !!p?.acknowledged_at || p?.status === "acknowledged";

  if (!p) {
    return (
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">{isHR ? "HR VIEW" : "MY REVIEWS"}</p>
            <h2>Not in this review cycle</h2>
            <p>When HR adds you to {cycle?.name || "a cycle"}, your review will appear here.</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <p className="eyebrow">{isHR ? "HR VIEW — READ ONLY" : "MY REVIEWS"}</p>
          <h2>Your review: {cycle?.name || "Current cycle"}</h2>
          <p>Cycle dates: {cycle?.starts_on && cycle?.ends_on ? `${fmt(cycle.starts_on)} — ${fmt(cycle.ends_on)}` : "Not set"} · {cycle?.duration_days ? `${cycle.duration_days}-day cycle` : ""}</p>
        </div>
        <span className={`status-pill ${acknowledged ? "status-active" : released ? "status-pending" : "status-muted"}`}>
          <i />{acknowledged ? "Completed" : released ? "Ready for sign-off" : "In progress"}
        </span>
      </div>

      <div style={{ padding: "0 20px 20px" }}>
        {p.admin_score != null && (
          <div className="metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12, marginBottom: 16 }}>
            <article className="metric-card metric-teal">
              <div className="metric-top"><span>Final Admin Score</span></div>
              <div className="metric-value-row"><strong>{p.admin_score}</strong></div>
              <p>Official admin assessment</p>
            </article>
            <article className="metric-card metric-navy">
              <div className="metric-top"><span>Manager Score</span></div>
              <div className="metric-value-row"><strong>{p.manager_score ?? "—"}</strong></div>
              <p>Department preliminary</p>
            </article>
            <article className="metric-card metric-amber">
              <div className="metric-top"><span>Promotion</span></div>
              <div className="metric-value-row"><strong>{p.promotion_decision && p.promotion_decision !== "keep_current" ? formatPromotionDecision(p.promotion_decision) : "—"}</strong></div>
              <p>{p.promoted_role ? `→ ${p.promoted_role}` : ""}</p>
            </article>
          </div>
        )}

        {p.award && p.award !== "none" && (
          <div style={{ marginBottom: 16 }}>
            <span style={{ fontSize: 11, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px" }}>Recognition</span>
            {awardBadge(p.award)}
          </div>
        )}

        <div className="review-step-field" style={{ marginBottom: 12 }}>
          <span style={{ fontSize: 11, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 6 }}>Improvement Advice</span>
          {p.admin_advice ? <p style={{ color: "#17324d", margin: 0, fontSize: 13, lineHeight: 1.6 }}>{p.admin_advice}</p> : <p style={{ color: "#9aa7b0", fontSize: 12, fontStyle: "italic" }}>No improvement advice has been provided yet.</p>}
        </div>

        <div className="review-step-field" style={{ marginBottom: 12 }}>
          <span style={{ fontSize: 11, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 6 }}>Manager Feedback</span>
          {p.manager_advice ? <p style={{ color: "#17324d", margin: 0, fontSize: 13, lineHeight: 1.6 }}>{p.manager_advice}</p> : <p style={{ color: "#9aa7b0", fontSize: 12, fontStyle: "italic" }}>No manager feedback yet.</p>}
        </div>

        {!acknowledged && released && (
          <button className="button button-primary" type="button" disabled={busy !== null} onClick={() => run("Review acknowledged", async () => {
            await postJson({ action: "acknowledge", participant_id: p.id });
          })}><CheckCircle2 size={15} /> Acknowledge review
          </button>
        )}
        {acknowledged && (
          <p style={{ color: "#1f7a55", fontWeight: 600, fontSize: 12 }}>You acknowledged this review on {fmt(p.acknowledged_at)}.</p>
        )}
      </div>
    </section>
  );
}

/* ── Manager reviews ── */

function ManagerReviews({ participants, cycle, config, busy, run, refreshAll, cycleId, setNotice, partErr }: { participants: Participant[]; cycle: Cycle | undefined; config: any; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; refreshAll: () => Promise<void>; cycleId: string; setNotice: (n: { tone: "success" | "error"; message: string }) => void; partErr: Error | null }) {
  const [tab, setTab] = useState<"team" | "mine">("team");
  const [reviewing, setReviewing] = useState<Participant | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [workQuality, setWorkQuality] = useState<number | null>(null);
  const [taskDelivery, setTaskDelivery] = useState<number | null>(null);
  const [note, setNote] = useState("");

  const activeParticipants = participants.filter((p) => p.cycle_id === (cycle?.id || ""));

  async function openReview(p: Participant) {
    setReviewing(p);
    setWorkQuality(null);
    setTaskDelivery(null);
    setNote("");
  }

  async function submitManagerReview() {
    if (!reviewing) return;
    setReviewBusy(true);
    try {
      await postJson({
        action: "submit-manager-review",
        participant_id: reviewing.id,
        work_quality: workQuality,
        task_delivery: taskDelivery,
        note,
      });
      setReviewing(null);
      setWorkQuality(null);
      setTaskDelivery(null);
      setNote("");
      await refreshAll();
      setNotice({ tone: "success", message: "Department review submitted." });
    } catch (e: any) {
      setNotice({ tone: "error", message: e?.message || "Failed to submit review." });
    } finally {
      setReviewBusy(false);
    }
  }

  const myParticipant = activeParticipants.find((p) => p.role === "manager") || null;

  return (
    <div className="stack-gap">
      {partErr && <div className="data-error" role="alert"><strong>Could not load reviews.</strong><span>{(partErr as Error).message}</span><button className="button button-outline button-sm" type="button" onClick={() => refreshAll()}><RefreshCw size={14}/> Retry</button></div>}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">MANAGER REVIEWS</p>
            <h2>Team Reviews: {cycle?.name || "Current cycle"}</h2>
            <p>Evaluate your department's employees. Submit a department performance review for each team member.</p>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button className={`mgr-tab ${tab === "team" ? "mgr-tab-active" : ""}`} type="button" onClick={() => setTab("team")}>
              <Users size={15} aria-hidden="true" />
              Team Reviews
            </button>
            <button className={`mgr-tab ${tab === "mine" ? "mgr-tab-active" : ""}`} type="button" onClick={() => setTab("mine")}>
              <UserRound size={15} aria-hidden="true" />
              My Review
            </button>
          </div>
        </div>
      </section>

      {tab === "team" ? (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="table-wrap" style={{ padding: "0 20px 20px" }}>
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {activeParticipants.length ? activeParticipants.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Employee">
                      <div className="person-cell ta-person-cell">
                        <span className="person-avatar">
                          {p.employee_name.split(" ").map((part) => part[0]).slice(0, 2).join("").toUpperCase()}
                        </span>
                        <span>
                          <strong>{p.employee_name}</strong>
                          <small>{p.employee_code}</small>
                        </span>
                      </div>
                      {awardBadge(p.award)}
                    </td>
                    <td data-label="Department">{p.department}</td>
                    <td data-label="Role">{p.role || p.job_title || "—"}</td>
                    <td data-label="Status">
                      <span className={`status-pill ${p.manager_score ? "status-active" : "status-pending"}`}>
                        <i />{p.manager_score ? "Reviewed" : "Pending"}
                      </span>
                    </td>
                    <td data-label="Action">
                      <button
                        className="button button-primary button-sm"
                        type="button"
                        onClick={() => openReview(p)}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state" style={{ textAlign: "center", padding: 20 }}>
                        <h3>No team members found</h3>
                        <p>No employees in your department are part of this review cycle.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar">
            <div>
              <p className="eyebrow">MY REVIEW</p>
              <h2>Your Review</h2>
              <p>View your own final score and admin feedback.</p>
            </div>
          </div>
          <div style={{ padding: "0 20px 20px" }}>
            {myParticipant ? (
              <>
                {myParticipant.admin_score != null && (
                  <div className="metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12, marginBottom: 16 }}>
                    <article className="metric-card metric-teal">
                      <div className="metric-top"><span>Final Admin Score</span></div>
                      <div className="metric-value-row"><strong>{myParticipant.admin_score}</strong></div>
                      <p>Official admin assessment</p>
                    </article>
                    <article className="metric-card metric-navy">
                      <div className="metric-top"><span>Your Self Score</span></div>
                      <div className="metric-value-row"><strong>{myParticipant.manager_score ?? "—"}</strong></div>
                      <p>Department preliminary</p>
                    </article>
                    <article className="metric-card metric-amber">
                      <div className="metric-top"><span>Promotion</span></div>
                      <div className="metric-value-row"><strong>{myParticipant.promotion_decision && myParticipant.promotion_decision !== "keep_current" ? formatPromotionDecision(myParticipant.promotion_decision) : "—"}</strong></div>
                      <p>{myParticipant.promoted_role ? `→ ${myParticipant.promoted_role}` : ""}</p>
                    </article>
                  </div>
                )}
                <div className="review-step-field" style={{ marginBottom: 12 }}>
                  <span style={{ fontSize: 11, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 6 }}>Improvement Advice</span>
                  {myParticipant.admin_advice ? <p style={{ color: "#17324d", margin: 0, fontSize: 13, lineHeight: 1.6 }}>{myParticipant.admin_advice}</p> : <p style={{ color: "#9aa7b0", fontSize: 12, fontStyle: "italic" }}>No improvement advice has been provided yet.</p>}
                </div>
                <div className="review-step-field" style={{ marginBottom: 12 }}>
                  <span style={{ fontSize: 11, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 6 }}>Manager Feedback</span>
                  {myParticipant.manager_advice ? <p style={{ color: "#17324d", margin: 0, fontSize: 13, lineHeight: 1.6 }}>{myParticipant.manager_advice}</p> : <p style={{ color: "#9aa7b0", fontSize: 12, fontStyle: "italic" }}>No manager feedback yet.</p>}
                </div>
                {!myParticipant.acknowledged_at && myParticipant.released_at && (
                  <button className="button button-primary" type="button" disabled={busy !== null} onClick={() => run("Review acknowledged", async () => {
                    await postJson({ action: "acknowledge", participant_id: myParticipant.id });
                  })}><CheckCircle2 size={15} /> Acknowledge review
                  </button>
                )}
                {myParticipant.acknowledged_at && (
                  <p style={{ color: "#1f7a55", fontWeight: 600, fontSize: 12 }}>You acknowledged this review on {fmt(myParticipant.acknowledged_at)}.</p>
                )}
              </>
            ) : (
              <div className="empty-state">
                <h3>Your review is not in this cycle yet</h3>
                <p>HR will add you to the review cycle when it begins.</p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Manager review drawer */}
      {reviewing && (
        <div className="confirm-backdrop" onClick={() => !drawerBusy && !reviewBusy && setReviewing(null)}>
          <div
            className="review-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manager-review-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="panel-toolbar">
              <div>
                <h2 id="manager-review-title">Department Review — {reviewing.employee_name}</h2>
                <p>{reviewing.employee_name} · {reviewing.employee_code} · {reviewing.department}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close review" onClick={() => setReviewing(null)}>
                <X size={16} />
              </button>
            </div>

            <form className="data-form" onSubmit={(e) => {
              e.preventDefault();
              submitManagerReview();
            }}>
              <label className="field field-wide">
                <span>Work Quality (1–5)</span>
                <input
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  value={workQuality ?? undefined}
                  onChange={(e) => setWorkQuality(Number(e.target.value))}
                  required
                />
              </label>
              <label className="field field-wide">
                <span>Task Delivery (1–5)</span>
                <input
                  type="number"
                  min="1"
                  max="5"
                  step="1"
                  value={taskDelivery ?? undefined}
                  onChange={(e) => setTaskDelivery(Number(e.target.value))}
                  required
                />
              </label>
              <label className="field field-wide">
                <span>Short Note</span>
                <textarea
                  value={note}
                  rows={4}
                  required
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Brief, evidence-based feedback on work quality and task delivery..."
                ></textarea>
              </label>
              <div className="form-actions" style={{ marginTop: 4 }}>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={drawerBusy || reviewBusy || !workQuality || !taskDelivery || !note}
                >
                  {reviewBusy ? "Saving…" : "Submit Review"}
                  <Save size={15} />
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => setReviewing(null)}
                  disabled={drawerBusy || reviewBusy}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Admin Review Hub ── */

function AdminReviewView({ cycles, assessments, participants, busy, run, cycleId, setNotice, refreshAll }: { cycles: Cycle[]; assessments: Assessment[]; participants: Participant[]; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; cycleId: string; setNotice: (n: { tone: "success" | "error"; message: string }) => void; refreshAll: () => Promise<void> }) {
  const [selectedCycleId, setSelectedCycleId] = useState<string>(cycleId || cycles[0]?.id || "");
  const [searchQuery, setSearchQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [reviewing, setReviewing] = useState<Participant | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerData, setDrawerData] = useState<{ tasks: any; attendance: any } | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [adminScore, setAdminScore] = useState<number | null>(null);
  const [adminAdvice, setAdminAdvice] = useState("");
  const [promotionDecision, setPromotionDecision] = useState<"promote" | "keep_current" | "needs_coaching">("keep_current");
  const [promotedRole, setPromotedRole] = useState("");
  const [promotedTitle, setPromotedTitle] = useState("");
  const [award, setAward] = useState<"none" | "employee_of_the_month" | "employee_of_the_year">("none");

  const activeCycle = cycles.find((c: any) => c.id === selectedCycleId) || cycles[0];
  const cycleParticipants = participants.filter((p: any) => p.cycle_id === (activeCycle?.id || ""));
  const filteredParticipants = cycleParticipants.filter((p: any) => {
    const matchesSearch = p.employee_name.toLowerCase().includes(searchQuery.toLowerCase()) || p.employee_code.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesDept = !deptFilter || p.department === deptFilter;
    const matchesRole = !roleFilter || (p.role || "").toLowerCase() === roleFilter.toLowerCase();
    const matchesStatus = !statusFilter || (p.admin_score ? "reviewed" : "pending") === statusFilter;
    return matchesSearch && matchesDept && matchesRole && matchesStatus;
  });

  const departments = Array.from(new Set(participants.map((p: any) => p.department))).sort();

  async function fetchDrawerData(p: any) {
    setDrawerBusy(true);
    try {
      const [tasksRes, attRes] = await Promise.all([
        fetch(`/api/workspace/reviews?action=task-metrics&employee_id=${encodeURIComponent(p.employee_id)}&cycle_id=${encodeURIComponent(activeCycle?.id || "")}`, { cache: "no-store" }),
        fetch(`/api/attendance/admin-summary?role=admin&target_employee_id=${encodeURIComponent(p.employee_id)}&target_employee_code=${encodeURIComponent(p.employee_code)}`, { cache: "no-store" }),
      ]);
      const tasks = tasksRes.ok ? await tasksRes.json() : null;
      const att = attRes.ok ? await attRes.json() : null;
      setDrawerData({ tasks, attendance: att });
    } catch (e) {
      setDrawerData(null);
    } finally {
      setDrawerBusy(false);
    }
  }

  async function openReview(p: any) {
    setReviewing(p);
    setAdminScore(p.admin_score ?? null);
    setAdminAdvice(p.admin_advice || "");
    setPromotionDecision((p.promotion_decision as "promote" | "keep_current" | "needs_coaching") || "keep_current");
    setPromotedRole(p.promoted_role || "");
    setPromotedTitle(p.promoted_title || "");
    setAward((p.award as "none" | "employee_of_the_month" | "employee_of_the_year") || "none");
    await fetchDrawerData(p);
  }

  async function submitAdminReview() {
    if (!reviewing) return;
    setReviewBusy(true);
    try {
      await postJson({
        action: "submit-admin-review",
        participant_id: reviewing.id,
        admin_score: adminScore,
        admin_advice: adminAdvice,
        promotion_decision: promotionDecision,
        promoted_role: promotedRole,
        promoted_title: promotedTitle,
        award,
      });
      setReviewing(null);
      setAdminScore(null);
      setAdminAdvice("");
      setPromotionDecision("keep_current");
      setPromotedRole("");
      setPromotedTitle("");
      setAward("none");
      setDrawerData(null);
      await refreshAll();
      setNotice({ tone: "success", message: "Review saved." });
    } catch (e: any) {
      setNotice({ tone: "error", message: e?.message || "Failed to save review." });
    } finally {
      setReviewBusy(false);
    }
  }

  const assessmentCount = activeCycle ? assessments.filter((a: Assessment) => a.cycle_id === activeCycle.id).length : 0;

  return (
    <div className="stack-gap">
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Review Hub</h2>
            <p>Admin final scoring, promotion, and recognition for Employees, HR, and Managers.</p>
          </div>
        </div>
      </section>

      {/* Cycle cards — clickable to select */}
      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-toolbar">
          <div>
            <h3>Review Cycles</h3>
            <p>{cycles.length} review cycle{cycles.length !== 1 ? "s" : ""} across the workspace.</p>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 12, padding: "0 20px 20px" }}>
          {cycles.length ? cycles.map((cycle: Cycle) => {
            const count = assessments.filter((a: Assessment) => a.cycle_id === cycle.id).length;
            const isSelected = cycle.id === selectedCycleId;
            return (
              <div
                key={cycle.id}
                onClick={() => setSelectedCycleId(cycle.id)}
                className={`panel cycle-card ${isSelected ? "cycle-card-selected" : ""}`}
                style={{
                  padding: 16,
                  border: `1px solid ${isSelected ? "var(--ink)" : "var(--line)"}`,
                  background: isSelected ? "var(--surface-soft)" : "var(--surface)",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, color: "var(--ink)", fontSize: 15 }}>{cycle.name}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      {cycle.starts_on && cycle.ends_on ? `${fmt(cycle.starts_on)} — ${fmt(cycle.ends_on)}` : "Date range not set"}
                    </div>
                    <div style={{ fontSize: 11, color: "#667085", marginTop: 4 }}>{cycle.duration_days}-day cycle · {cycle.status}</div>
                  </div>
                  <span className={`status-pill ${cycle.status === "Active" ? "status-active" : cycle.status === "Completed" ? "status-muted" : "status-pending"}`}>
                    <i />{cycle.status}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line-strong)" }}>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>Assessments recorded</span>
                  <span style={{ fontSize: 18, fontWeight: 800, color: "var(--ink)" }}>{count}</span>
                </div>
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>
                  {isSelected ? "Selected — click to choose another" : "Click to select this cycle"}
                </div>
              </div>
            );
          }) : (
            <div className="empty-state" style={{ textAlign: "left", padding: 20 }}>
              <h3>No review cycles yet</h3>
              <p>Create a 90-day or 120-day review cycle to get started.</p>
            </div>
          )}
        </div>
      </section>

      {/* People roster under selected cycle */}
      {activeCycle && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar">
            <div>
              <h3>People Roster — {activeCycle.name}</h3>
              <p>Review Employees, HR, and Managers</p>
            </div>
          </div>

          <div className="filter-bar" style={{ padding: "0 20px 12px" }}>
            <div className="filter-group">
              <label className="filter-label">Search</label>
              <input
                type="text"
                value={searchQuery}
                placeholder="Search by name or ID"
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="filter-group">
              <label className="filter-label">Department</label>
              <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d: any) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div className="filter-group">
              <label className="filter-label">Role</label>
              <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="">All roles</option>
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
                <option value="hr">HR</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="filter-group">
              <label className="filter-label">Status</label>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="pending">Pending Review</option>
                <option value="reviewed">Reviewed</option>
              </select>
            </div>
          </div>

          <div className="table-wrap" style={{ padding: "0 20px 20px" }}>
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredParticipants.length ? filteredParticipants.map((p: any) => (
                  <tr key={p.id}>
                    <td data-label="Employee">
                      <div className="person-cell ta-person-cell">
                        <span className="person-avatar">
                          {p.employee_name.split(" ").map((part: string) => part[0]).slice(0, 2).join("").toUpperCase()}
                        </span>
                        <span>
                          <strong>{p.employee_name}</strong>
                          <small>{p.employee_code}</small>
                        </span>
                      </div>
                      {awardBadge(p.award)}
                    </td>
                    <td data-label="Department">{p.department}</td>
                    <td data-label="Role">{p.role || p.job_title || "—"}</td>
                    <td data-label="Status">
                      <span className={`status-pill ${p.admin_score ? "status-active" : "status-pending"}`}>
                        <i />{p.admin_score ? "Reviewed" : "Pending"}
                      </span>
                    </td>
                    <td data-label="Action">
                      <button
                        className="button button-primary button-sm"
                        type="button"
                        onClick={() => openReview(p)}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state" style={{ textAlign: "center", padding: 20 }}>
                        <h3>No people found</h3>
                        <p>No employees match your search and filters.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Admin review drawer */}
      {reviewing && (
        <div className="confirm-backdrop" onClick={() => !drawerBusy && !reviewBusy && setReviewing(null)}>
          <div
            className="review-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-review-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="panel-toolbar">
              <div>
                <h2 id="admin-review-title">Admin Review — {reviewing.employee_name}</h2>
                <p>{reviewing.employee_name} · {reviewing.employee_code} · {reviewing.department} · {reviewing.role || reviewing.job_title || "—"}</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close review" onClick={() => setReviewing(null)}>
                <X size={16} />
              </button>
            </div>

            <form className="data-form" onSubmit={(e) => {
              e.preventDefault();
              submitAdminReview();
            }}>
              {/* Task / Work Summary */}
              {drawerData?.tasks && (
                <section className="review-drawer-section" style={{ marginBottom: 16 }}>
                  <h3 style={{ fontSize: 12, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Task / Work Summary</h3>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Total Tasks</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#17324d" }}>{drawerData.tasks.total_tasks ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Completed</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#1f7a55" }}>{drawerData.tasks.completed_tasks ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Overdue</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#b3402e" }}>{drawerData.tasks.overdue_tasks ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Completion Rate</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#17324d" }}>{drawerData.tasks.completion_rate ?? 0}%</div>
                    </div>
                  </div>
                </section>
              )}

              {/* Attendance Consistency */}
              {drawerData?.attendance && (
                <section className="review-drawer-section" style={{ marginBottom: 16 }}>
                  <h3 style={{ fontSize: 12, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Attendance Consistency</h3>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Present</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#1f7a55" }}>{drawerData.attendance.counts?.present ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Late</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#b3402e" }}>{drawerData.attendance.counts?.late ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Absent</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#8a6d1d" }}>{drawerData.attendance.counts?.absent ?? 0}</div>
                    </div>
                    <div style={{ padding: 10, border: "1px solid var(--line)", borderRadius: 8, background: "#fbfcfd" }}>
                      <div style={{ fontSize: 10, color: "#667085", textTransform: "uppercase", letterSpacing: "0.4px", marginBottom: 3 }}>Attendance Rate</div>
                      <div style={{ fontSize: 18, fontWeight: 700, color: "#17324d" }}>{drawerData.attendance.counts?.rate ?? 0}%</div>
                    </div>
                  </div>
                </section>
              )}

              {/* Manager Preliminary Review */}
              {(reviewing.manager_score != null || reviewing.manager_advice) && (
                <section className="review-drawer-section" style={{ marginBottom: 16 }}>
                  <h3 style={{ fontSize: 12, color: "#667085", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>Manager Preliminary Review</h3>
                  {reviewing.manager_score != null && (
                    <div style={{ marginBottom: 8 }}>
                      <span style={{ fontSize: 11, color: "#667085" }}>Manager Score</span>
                      <div style={{ fontSize: 16, fontWeight: 700, color: "#17324d" }}>{reviewing.manager_score}</div>
                    </div>
                  )}
                  {reviewing.manager_advice && (
                    <div>
                      <span style={{ fontSize: 11, color: "#667085", marginBottom: 4, display: "block" }}>Manager Feedback</span>
                      <p style={{ color: "#17324d", margin: 0, fontSize: 12 }}>{reviewing.manager_advice}</p>
                    </div>
                  )}
                </section>
              )}

              {/* Admin Final Score */}
              <label className="field field-wide">
                <span>Final Admin Score (1–100)</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={adminScore ?? undefined}
                  onChange={(e) => setAdminScore(Number(e.target.value))}
                  required
                />
              </label>

              {/* Growth Advice */}
              <label className="field field-wide">
                <span>Growth Advice</span>
                <textarea
                  value={adminAdvice}
                  rows={4}
                  required
                  onChange={(e) => setAdminAdvice(e.target.value)}
                  placeholder="Constructive feedback on how this employee can grow and help the organization..."
                ></textarea>
              </label>

              {/* Promotion Decision */}
              <label className="field field-wide">
                <span>Promotion Decision</span>
                <select
                  value={promotionDecision}
                  onChange={(e) => {
                    setPromotionDecision(e.target.value as "promote" | "keep_current" | "needs_coaching");
                    if (e.target.value !== "promote") {
                      setPromotedRole("");
                      setPromotedTitle("");
                    }
                  }}
                >
                  <option value="keep_current">Keep Current Role</option>
                  <option value="promote">Promote to Higher Role</option>
                  <option value="needs_coaching">Needs Coaching</option>
                </select>
              </label>

              {promotionDecision === "promote" && (
                <>
                  <label className="field field-wide">
                    <span>New Title</span>
                    <input
                      value={promotedTitle}
                      onChange={(e) => setPromotedTitle(e.target.value)}
                      placeholder="e.g. Senior Software Engineer"
                    />
                  </label>
                </>
              )}

              {/* Recognition Award */}
              <label className="field field-wide">
                <span>Recognition Award</span>
                <select
                  value={award}
                  onChange={(e) => setAward(e.target.value as "none" | "employee_of_the_month" | "employee_of_the_year")}
                >
                  <option value="none">None</option>
                  <option value="employee_of_the_month">Employee of the Month</option>
                  <option value="employee_of_the_year">Employee of the Year</option>
                </select>
              </label>

              <div className="form-actions" style={{ marginTop: 4 }}>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={drawerBusy || reviewBusy || !adminScore || !adminAdvice}
                >
                  {reviewBusy ? "Saving…" : "Save Review"}
                  <Save size={15} />
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => setReviewing(null)}
                  disabled={drawerBusy || reviewBusy}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}