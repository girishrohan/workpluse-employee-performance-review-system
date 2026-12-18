"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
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
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Target,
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
  manager_score: number|null; manager_advice: string|null;
};

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d; });
async function postJson(body: any) {
  const r = await fetch("/api/workspace/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d;
}
function fmt(v: string | null) { return v ? new Date(v).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "Not yet"; }
function pct(n: number, total: number) { return total ? Math.round((n / total) * 100) : 0; }

function Stepper({ steps }: { steps: { label: string; state: "done" | "current" | "todo" }[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${steps.length}, minmax(0,1fr))`, gap: 10, margin: "12px 0 4px" }}>
      {steps.map((s, i) => (
        <div key={s.label} style={{ padding: "12px 10px", borderRadius: 12, border: "1px solid #e6ebf0", background: s.state === "done" ? "#f2fbf7" : s.state === "current" ? "#f5f9ff" : "#fafbfc" }}>
          <div style={{ fontSize: 12, color: "#667085", marginBottom: 4 }}>Step {i + 1}</div>
          <div style={{ fontWeight: 600, color: "#17324d", display: "flex", gap: 8, alignItems: "center" }}>
            {s.state === "done" ? <CheckCircle2 size={16} color="#1f9d63" /> : s.state === "current" ? <Clock3 size={16} color="#2f6fed" /> : <span style={{ width: 16, height: 16, borderRadius: 999, border: "1px solid #c9d4df", display: "inline-block" }} />}
            <span>{s.label}</span>
          </div>
          <div style={{ fontSize: 12, marginTop: 4, color: s.state === "done" ? "#1f7a55" : s.state === "current" ? "#2f6fed" : "#667085" }}>{s.state === "done" ? "Completed" : s.state === "current" ? "Your next action" : "Coming up"}</div>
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

  const { data: templatesData, mutate: mutateTemplates } = useSWR(isHR ? "review-templates" : null, () => fetcher("/api/workspace/reviews?action=templates"));
  const { data: participantData, mutate: mutateParticipants, error: partErr } = useSWR(cycleId ? ["review-participants", cycleId, role] : null, () => fetcher(`/api/workspace/reviews?action=participants&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: calibrationData, mutate: mutateCalibration } = useSWR(cycleId && isHR ? ["review-calibration", cycleId, role] : null, () => fetcher(`/api/workspace/reviews?action=calibration&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: auditData, mutate: mutateAudit } = useSWR(cycleId && isHR ? ["review-audit", cycleId] : null, () => fetcher(`/api/workspace/reviews?action=audit&cycle_id=${encodeURIComponent(cycleId)}`));

  const templates = templatesData?.templates ?? [];
  const participants: Participant[] = participantData?.participants ?? [];
  const summary = participantData?.summary;
  const config = participantData?.config;
  const myParticipant = isEmployee ? (participants[0] ?? null) : null;
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Participant | null>(null);
  const [hrTab, setHrTab] = useState<"cycles" | "evaluations" | "calibration">("cycles");
  const [managerTab, setManagerTab] = useState<"team" | "mine">("team");

  useEffect(() => { if (selected) { const fresh = participants.find((p) => p.id === selected.id); if (fresh) setSelected(fresh); } }, [participants, selected]);

  async function refreshAll() {
    await Promise.all([
      mutateParticipants(), mutateCalibration(), mutateAudit(), mutateTemplates(),
      globalMutate((key) => Array.isArray(key) && key[0] === "workpulse-workspace"),
    ]);
  }
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setNotice(null);
    try { await fn(); setNotice({ tone: "success", message: label }); await refreshAll(); }
    catch (e: any) { setNotice({ tone: "error", message: e.message || "Action failed." }); }
    finally { setBusy(null); }
  }

  if (isAdmin) {
    return <AdminReviewView cycles={cycles} assessments={assessments} participants={participants} busy={busy} run={run} />;
  }

  return (
    <div className="stack-gap">
      {notice && <div className={`inline-notice inline-notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.tone === "success" ? <Check size={16}/> : <AlertCircle size={16}/>}<span>{notice.message}</span><button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss">x</button></div>}
      {partErr && <div className="data-error" role="alert"><strong>Could not load reviews.</strong><span>{(partErr as Error).message}</span><button className="button button-outline button-sm" type="button" onClick={() => refreshAll()}><RefreshCw size={14}/> Retry</button></div>}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">{isEmployee ? "MY REVIEWS" : "TEAM REVIEWS"}</p>
            <h2>{isEmployee ? "Your review, step by step" : "Review your team with clarity"}</h2>
            <p>{isEmployee ? "Follow the steps below. You only need to act on the step marked “Your next action”." : "Evaluate direct reports, then check your own review progress."}</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select value={cycleId} onChange={(e) => setCycleId(e.target.value)} aria-label="Select review cycle">
              <option value="" disabled>Select a cycle</option>
              {cycles.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.status})</option>)}
            </select>
            <button className="button button-outline button-sm" type="button" onClick={refreshAll}><RefreshCw size={14}/> Refresh</button>
          </div>
        </div>
      </section>

      {!cycleId ? <section className="panel"><div className="empty-state"><h3>No review cycle selected</h3><p>{isHR ? "Create a cycle in the Cycles & Rules tab to get started." : "Your HR team will add a review cycle here when it’s time."}</p></div></section> : (
        <>
          {isEmployee && <EmployeeReviews participant={myParticipant} cycle={cycles.find((c) => c.id === cycleId)} config={config} busy={busy} run={run} selected={selected} setSelected={setSelected} />}
          {isManager && <ManagerReviews participants={participants} cycleId={cycleId} cycle={cycles.find((c) => c.id === cycleId)} config={config} busy={busy} run={run} refreshAll={refreshAll} tab={managerTab} setTab={setManagerTab} selected={selected} setSelected={setSelected} />}
        </>
      )}
    </div>
  );
}

function EmployeeReviews({ participant, cycle, config, busy, run, selected, setSelected }: any) {
  const p: Participant | null = participant;

  const released = !!p?.released_at || p?.status === "released" || p?.status === "acknowledged";
  const acknowledged = !!p?.acknowledged_at || p?.status === "acknowledged";

  if (!p) {
    return (
      <section className="panel">
        <div className="empty-state">
          <h3>You&apos;re not in this review cycle yet</h3>
          <p>When HR adds you to {cycle?.name || "a cycle"}, your steps will appear here.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel review-journey-card">
      <div className="panel-toolbar">
        <div>
          <h2>Your review: {cycle?.name || "Current cycle"}</h2>
          <p>Review your task results and final score below.</p>
        </div>
        <span className={`status-pill ${acknowledged ? "status-active" : released ? "status-pending" : "status-muted"}`}>
          <i />{acknowledged ? "Completed" : released ? "Ready for sign-off" : "In progress"}
        </span>
      </div>

      <div className="review-journey-steps">
        <div className="review-step-block is-done">
          <div className="review-step-header">
            <div>
              <h3>1. Self-Review</h3>
              <p>Completed on {fmt(p.self_submitted_at)}.</p>
            </div>
            <span className="status-pill status-active"><i />Submitted</span>
          </div>
        </div>

        <div className={`review-step-block ${peerDone(p) ? "is-done" : "is-current"}`}>
          <div className="review-step-header">
            <div>
              <h3>2. Peer Feedback</h3>
              <p>{peerDone(p) ? "Completed on " + fmt(p.peer_submitted_at) : "Waiting for your teammates."}</p>
            </div>
            <span className={`status-pill ${peerDone(p) ? "status-active" : "status-pending"}`}>
              <i />{peerDone(p) ? "Submitted" : "To do"}
            </span>
          </div>
        </div>

        <div className={`review-step-block ${acknowledged ? "is-done" : released ? "is-current" : "is-todo"}`}>
          <div className="review-step-header">
            <div>
              <h3>3. Final Result & Sign-Off</h3>
              <p>{released ? "Your review has been released." : "Waiting for your manager and HR to release results."}</p>
            </div>
            <span className={`status-pill ${acknowledged ? "status-active" : released ? "status-pending" : "status-muted"}`}>
              <i />{acknowledged ? "Signed off" : released ? "Ready" : "Waiting"}
            </span>
          </div>
          {!released ? (
            <div className="review-step-waiting">
              <p>Your manager and HR are still completing the review. Your score and feedback will appear here once it\u2019s released.</p>
            </div>
          ) : (
            <div className="review-step-result">
              <div className="review-score-card">
                <span className="review-score-label">Final score</span>
                <div className="review-score-value">{p.final_score ?? "\\u2014"}</div>
              </div>
              {p.manager_advice && (
                <div className="review-step-field">
                  <span className="review-step-label">Manager feedback</span>
                  <p>{p.manager_advice}</p>
                </div>
              )}
              {p.admin_advice && (
                <div className="review-step-field">
                  <span className="review-step-label">Admin improvement advice</span>
                  <p>{p.admin_advice}</p>
                </div>
              )}
              {p.promotion_decision && p.promotion_decision !== "keep_current" && (
                <div className="review-step-field">
                  <span className="review-step-label">Promotion decision</span>
                  <p>{formatPromotionDecision(p.promotion_decision)} {p.promoted_role ? `→ ${p.promoted_role}` : ""}</p>
                </div>
              )}
              {!acknowledged ? (
                <button className="button button-primary" type="button" disabled={busy !== null} onClick={() => run("Review acknowledged", async () => {
                  await postJson({ action: "acknowledge", participant_id: p.id });
                })}><CheckCircle2 size={15} /> Acknowledge review
                </button>
              ) : (
                <p style={{ color: "#1f7a55", fontWeight: 600 }}>You acknowledged this review on {fmt(p.acknowledged_at)}.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function ManagerReviews({ participants, cycleId, cycle, config, busy, run, refreshAll, tab, setTab, selected, setSelected }: any) {
  const list: Participant[] = participants || [];
  const team = list;
  const selectedP: Participant | null = selected;

  return (
    <>
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Team Reviews</h2>
            <p>Evaluate your direct reports and track your own review.</p>
          </div>
          <span className="panel-icon"><Users size={19} /></span>
        </div>

        <div className="review-tabs">
          <button className={`review-tab ${tab === "team" ? "review-tab-active" : ""}`} type="button" onClick={() => setTab("team")}>
            <Users size={14} /> Direct Reports to Evaluate
          </button>
          <button className={`review-tab ${tab === "mine" ? "review-tab-active" : ""}`} type="button" onClick={() => setTab("mine")}>
            <UserRound size={14} /> My Own Review
          </button>
        </div>
      </section>

      {tab === "mine" ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>My own review</h2>
              <p>See your own review progress and final result.</p>
            </div>
          </div>
          <div className="empty-state">
            <h3>Open “My Reviews” for your personal steps</h3>
            <p>Your personal self-review and final acknowledgment are shown in the employee review flow.</p>
            <Link className="button button-outline button-sm" href="/my-reviews">Go to My Reviews</Link>
          </div>
        </section>
      ) : (
        <>
          <section className="panel dashboard-panel">
            <div className="panel-toolbar">
              <div>
                <h2>Direct reports to evaluate</h2>
                <p>{team.length} {team.length === 1 ? "person" : "people"} in this cycle</p>
              </div>
            </div>
            {team.length === 0 ? (
              <div className="empty-state">
                <h3>No direct reports in this cycle</h3>
                <p>When HR syncs participants, your team members will appear here.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>EMPLOYEE</th>
                      <th>DEPT</th>
                      <th>SELF</th>
                      <th>MANAGER</th>
                      <th>STATUS</th>
                      <th>ACTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {team.map((p) => {
                      const selfDone = !!p.self_submitted_at;
                      const managerDone = !!p.manager_submitted_at;
                      const label = managerDone ? "Rated" : selfDone ? "Self-review done" : "Pending";
                      const tone = managerDone ? "status-active" : selfDone ? "status-pending" : "status-muted";
                      return (
                        <tr key={p.id}>
                          <td data-label="Employee">
                            <strong>{p.employee_name}</strong>
                            <div style={{ fontSize: 12, color: "#667085" }}>{p.job_title || p.department} · {p.employee_code}</div>
                          </td>
                          <td data-label="Dept">{p.department}</td>
                          <td data-label="Self">{selfDone ? <span className="status-pill status-active"><i />Submitted</span> : <span className="status-pill status-muted"><i />Pending</span>}</td>
                          <td data-label="Manager">{managerDone ? <span className="status-pill status-active"><i />Rated</span> : <span className="status-pill status-pending"><i />Needs rating</span>}</td>
                          <td data-label="Status"><span className={`status-pill ${tone}`}><i />{label}</span></td>
                          <td>
                            <button className="button button-primary button-sm" type="button" onClick={() => setSelected(p)}>Evaluate</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel dashboard-panel">
            <div className="panel-toolbar">
              <div>
                <h2>{selectedP ? `Evaluate ${selectedP.employee_name}` : "Evaluation form"}</h2>
                <p>{selectedP ? "Review the employee’s self-review, then submit your rating and feedback." : "Select a team member to evaluate."}</p>
              </div>
            </div>
            {!selectedP ? (
              <div className="empty-state">
                <h3>Select a team member</h3>
                <p>Click “Evaluate” to open their review.</p>
              </div>
            ) : (
              <form className="data-form" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); run("Manager evaluation submitted", async () => { await postJson({ action: "submit-entry", participant_id: selectedP.id, stage: "manager", rating: fd.get("rating") ? Number(fd.get("rating")) : null, comment: String(fd.get("comment") || ""), submit: true }); }); }}>
                <div className="panel" style={{ padding: 12, background: "#fafbfc" }}>
                  <span className="label">Status</span>
                  <p style={{ marginTop: 6 }}>Self-review: <strong>{selectedP.self_submitted_at ? "Submitted" : "Not submitted yet"}</strong> · Manager review: <strong>{selectedP.manager_submitted_at ? "Submitted" : "Pending"}</strong></p>
                </div>
                <label className="field">
                  <span>Rating (0-100)</span>
                  <input name="rating" type="number" min="0" max="100" step="0.1" defaultValue={selectedP.final_score ?? ""} placeholder="e.g. 82" />
                </label>
                <label className="field field-wide">
                  <span>Manager feedback</span>
                  <textarea name="comment" rows={5} required placeholder="What went well, what to improve, and clear next steps." />
                </label>
                <div className="form-actions">
                  <button className="button button-primary" type="submit" disabled={busy !== null}>Submit evaluation</button>
                </div>
              </form>
            )}
          </section>
        </>
      )}
    </>
  );
}

function AdminReviewView({ cycles, assessments, participants, busy, run }: any) {
  return (
    <div className="stack-gap">
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Review Hub</h2>
            <p>System-wide view of review cycles. Individual scores, feedback, calibration, and release are owned by HR.</p>
          </div>
        </div>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar">
            <div>
              <h3>Cycle status summary</h3>
              <p>{cycles.length} review cycle{cycles.length !== 1 ? "s" : ""} across the workspace.</p>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12, padding: "0 20px 20px" }}>
            {cycles.length ? cycles.map((cycle: Cycle) => {
              const assessmentCount = assessments.filter((a: Assessment) => a.cycle_id === cycle.id).length;
              return (
                <div key={cycle.id} className="panel" style={{ padding: 16, border: "1px solid var(--line)", background: "var(--surface)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, color: "var(--ink)", fontSize: 15 }}>{cycle.name}</div>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                        {cycle.starts_on && cycle.ends_on ? `${new Date(cycle.starts_on).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} — ${new Date(cycle.ends_on).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : "Date range not set"}
                      </div>
                    </div>
                    <span className={`status-pill ${cycle.status === "Active" ? "status-active" : cycle.status === "Completed" ? "status-muted" : "status-pending"}`}>
                      <i />{cycle.status}
                    </span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line-strong)" }}>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>Assessments recorded</span>
                    <span style={{ fontSize: 18, fontWeight: 800, color: "var(--ink)" }}>{assessmentCount}</span>
                  </div>
                </div>
              );
            }) : (
              <div className="empty-state" style={{ textAlign: "left", padding: 20 }}>
                <h3>No review cycles yet</h3>
                <p>HR can create review cycles in Review Management.</p>
              </div>
            )}
          </div>
        </section>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar">
            <div>
              <h3>Quick links</h3>
              <p>Manage people and system settings from here.</p>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, padding: "0 20px 20px" }}>
            <Link className="button button-primary" href="/employees"><Users size={16} aria-hidden="true" /> People</Link>
            <Link className="button button-outline" href="/settings"><Cog size={16} aria-hidden="true" /> Settings</Link>
          </div>
        </section>
      </section>
    </div>
  );
}

function peerDone(p: Participant | null): boolean {
  return !!p?.peer_submitted_at;
}

function formatPromotionDecision(d: string): string {
  switch (d) {
    case "promote": return "Promoted";
    case "keep_current": return "Kept current role";
    case "needs_coaching": return "Needs coaching";
    default: return d;
  }
}