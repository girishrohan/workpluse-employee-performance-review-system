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
  ClipboardCheck,
  Clock3,
  Cog,
  Download,
  FileText,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  UserRound,
  Users,
} from "lucide-react";
import { useWorkspaceRole } from "@/components/workspace-user";

type Cycle = { id: string; name: string; starts_on: string | null; ends_on: string | null; status: string; config?: any };
type Employee = { id: string; full_name: string; employee_code: string; department: string; job_title: string; status: string; average_score?: number | null };
type Assessment = { id: string; employee_id: string; cycle_id: string; overall_score: number; reviewer: string; feedback: string; created_at: string | null };
type Participant = {
  id: string; cycle_id: string; employee_id: string; employee_name: string; employee_code: string; department: string; job_title?: string;
  status: string; current_stage: string; self_submitted_at: string|null; peer_submitted_at: string|null; manager_submitted_at: string|null; skip_level_submitted_at: string|null; hr_signed_off_at: string|null; released_at: string|null; acknowledged_at: string|null;
  final_score: number|null; outcome_tag: string; outcome_note: string|null;
};

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d; });
async function postJson(body: any) {
  const r = await fetch("/api/workspace/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d;
}
function fmt(v: string | null) { return v ? new Date(v).toLocaleString() : "Not yet"; }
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
          <div style={{ fontSize: 12, marginTop: 4, color: s.state === "done" ? "#1f7a55" : s.state === "current" ? "#2f5ea8" : "#667085" }}>{s.state === "done" ? "Completed" : s.state === "current" ? "Your next action" : "Coming up"}</div>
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

  const isHR = role === "hr";
  const isManager = role === "manager";
  const isEmployee = role === "employee";
  const isAdmin = role === "admin" || role === "super_admin";

  const { data: templatesData, mutate: mutateTemplates } = useSWR(isHR ? "review-templates" : null, () => fetcher("/api/workspace/reviews?action=templates"));
  const { data: participantData, mutate: mutateParticipants, error: partErr } = useSWR(cycleId ? ["review-participants", cycleId, role] : null, () => fetcher(`/api/workspace/reviews?action=participants&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: calibrationData, mutate: mutateCalibration } = useSWR(cycleId && isHR ? ["review-calibration", cycleId, role] : null, () => fetcher(`/api/workspace/reviews?action=calibration&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: auditData, mutate: mutateAudit } = useSWR(cycleId && isHR ? ["review-audit", cycleId] : null, () => fetcher(`/api/workspace/reviews?action=audit&cycle_id=${encodeURIComponent(cycleId)}`));

  const templates = templatesData?.templates ?? [];
  const participants: Participant[] = participantData?.participants ?? [];
  const summary = participantData?.summary;
  const config = participantData?.config;
  const myParticipant = isEmployee ? (participants[0] ?? null) : null; // backend scopes employee to own record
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
    const cycleStats = cycles.map((cycle) => {
      const assessmentCount = assessments.filter((a) => a.cycle_id === cycle.id).length;
      return { ...cycle, assessmentCount };
    });

    return (
      <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">REVIEW GOVERNANCE</p><h2>Review hub</h2><p>System-wide view of review cycles. Individual scores, feedback, calibration, and release are owned by HR.</p></div></div>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar"><div><h3>Cycle status summary</h3><p>{cycles.length} review cycle{cycles.length !== 1 ? "s" : ""} across the workspace.</p></div></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 12, padding: "0 20px 20px" }}>
            {cycleStats.length ? cycleStats.map((cycle) => (
              <div key={cycle.id} className="panel" style={{ padding: 16, border: "1px solid var(--line)", background: "var(--surface)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, color: "var(--ink)", fontSize: 15 }}>{cycle.name}</div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      {cycle.starts_on && cycle.ends_on ? `${new Date(cycle.starts_on).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} – ${new Date(cycle.ends_on).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` : "Date range not set"}
                    </div>
                  </div>
                  <span className={`status-pill ${cycle.status === "Active" ? "status-active" : cycle.status === "Completed" ? "status-muted" : "status-pending"}`}>
                    <i />{cycle.status}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line-strong)" }}>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>Assessments recorded</span>
                  <span style={{ fontSize: 18, fontWeight: 800, color: "var(--ink)" }}>{cycle.assessmentCount}</span>
                </div>
              </div>
            )) : (
              <div className="empty-state" style={{ textAlign: "left", padding: 20 }}>
                <h3>No review cycles yet</h3><p>HR can create review cycles in Review Management.</p>
              </div>
            )}
          </div>
        </section>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar"><div><h3>Quick links</h3><p>Manage people and system settings from here.</p></div></div>
          <div style={{ display: "flex", gap: 12, padding: "0 20px 20px" }}>
            <Link className="button button-primary" href="/employees"><Users size={16} aria-hidden="true" /> People</Link>
            <Link className="button button-outline" href="/settings"><Cog size={16} aria-hidden="true" /> Settings</Link>
          </div>
        </section>
      </section>
    );
  }

  return (
    <div className="stack-gap">
      {notice && <div className={`inline-notice inline-notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.tone === "success" ? <Check size={16}/> : <AlertCircle size={16}/>}<span>{notice.message}</span><button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss">x</button></div>}
      {partErr && <div className="data-error" role="alert"><strong>Could not load reviews.</strong><span>{(partErr as Error).message}</span><button className="button button-outline button-sm" type="button" onClick={() => refreshAll()}><RefreshCw size={14}/> Retry</button></div>}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">{isEmployee ? "MY REVIEWS" : isManager ? "TEAM REVIEWS" : "REVIEW MANAGEMENT"}</p>
            <h2>{isEmployee ? "Your review, step by step" : isManager ? "Review your team with clarity" : "Run reviews from setup to release"}</h2>
            <p>{isEmployee ? "Follow the steps below. You only need to act on the step marked “Your next action”." : isManager ? "Evaluate direct reports, then check your own review progress." : "Use the tabs below in order: set rules, monitor evaluations, then calibrate and release."}</p>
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
          {isHR && <HrReviews tab={hrTab} setTab={setHrTab} cycles={cycles} cycleId={cycleId} participants={participants} summary={summary} config={config} templates={templates} calibrationData={calibrationData} auditData={auditData} busy={busy} run={run} refreshAll={refreshAll} selected={selected} setSelected={setSelected} />}
        </>
      )}
    </div>
  );
}

function EmployeeReviews({ participant, cycle, config, busy, run, selected, setSelected }: any) {
  const p: Participant | null = participant;
  useEffect(() => { if (p) setSelected(p); }, [p?.id]);

  const selfDone = !!p?.self_submitted_at;
  const peerDone = !!p?.peer_submitted_at; // may not be required for everyone
  const released = !!p?.released_at || p?.status === "released" || p?.status === "acknowledged";
  const acknowledged = !!p?.acknowledged_at || p?.status === "acknowledged";
  const step1: "done" | "current" | "todo" = selfDone ? "done" : "current";
  const step2: "done" | "current" | "todo" = peerDone ? "done" : selfDone ? "current" : "todo";
  const step3: "done" | "current" | "todo" = acknowledged ? "done" : released ? "current" : "todo";

  return (
    <>
      {!p ? (
        <section className="panel"><div className="empty-state"><h3>You’re not in this review cycle yet</h3><p>When HR adds you to {cycle?.name || "a cycle"}, your steps will appear here.</p></div></section>
      ) : (
        <section className="panel review-journey-card">
          <div className="panel-toolbar">
            <div>
              <h2>Your review: {cycle?.name || "Current cycle"}</h2>
              <p>Complete each step in order. Your manager and HR handle the rest.</p>
            </div>
            <span className={`status-pill ${acknowledged ? "status-active" : released ? "status-pending" : "status-muted"}`}>
              <i />{acknowledged ? "Completed" : released ? "Ready for sign-off" : "In progress"}
            </span>
          </div>

          <Stepper steps={[
            { label: "1. Self-Review", state: step1 },
            { label: "2. Peer Feedback", state: step2 },
            { label: "3. Final Result & Sign-Off", state: step3 },
          ]} />

          <div className="review-step-list">
            <div className={`review-step-block ${selfDone ? "is-done" : "is-current"}`}>
              <div className="review-step-header">
                <div>
                  <h3>1. Self-Review</h3>
                  <p>Tell us what you accomplished and where you want support.</p>
                </div>
                <span className={`status-pill ${selfDone ? "status-active" : "status-pending"}`}>
                  <i />{selfDone ? "Submitted" : "To do"}
                </span>
              </div>
              {selfDone ? (
                <div className="review-step-done">
                  <p>Submitted on {fmt(p.self_submitted_at)}.</p>
                </div>
              ) : (
                <form className="data-form" onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  run("Self-review submitted", async () => {
                    await postJson({
                      action: "submit-entry",
                      participant_id: p.id,
                      stage: "self",
                      rating: fd.get("rating") ? Number(fd.get("rating")) : null,
                      comment: String(fd.get("comment") || ""),
                      submit: true,
                    });
                  });
                }}>
                  <label className="field field-wide">
                    <span>Your self-review</span>
                    <textarea name="comment" rows={5} required placeholder="What did you accomplish? What was challenging? What support do you need?" />
                  </label>
                  <div className="form-actions">
                    <button className="button button-primary" type="submit" disabled={busy !== null}>
                      Submit self-review
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div className={`review-step-block ${peerDone ? "is-done" : selfDone ? "is-current" : "is-todo"}`}>
              <div className="review-step-header">
                <div>
                  <h3>2. Peer Feedback</h3>
                  <p>Give helpful feedback if you were asked to review a teammate.</p>
                </div>
                <span className={`status-pill ${peerDone ? "status-active" : "status-muted"}`}>
                  <i />{peerDone ? "Submitted" : "When requested"}
                </span>
              </div>
              {peerDone ? (
                <div className="review-step-done">
                  <p>Submitted on {fmt(p.peer_submitted_at)}.</p>
                </div>
              ) : (
                <div className="review-step-pending">
                  <p>Your HR team will let you know when peer feedback is requested. For now, there’s nothing you need to do.</p>
                </div>
              )}
            </div>

            <div className={`review-step-block ${acknowledged ? "is-done" : released ? "is-current" : "is-todo"}`}>
              <div className="review-step-header">
                <div>
                  <h3>3. Final Result & Sign-Off</h3>
                  <p>After HR releases your review, you can see your score and acknowledge it here.</p>
                </div>
                <span className={`status-pill ${acknowledged ? "status-active" : released ? "status-pending" : "status-muted"}`}>
                  <i />{acknowledged ? "Signed off" : released ? "Ready" : "Waiting"}
                </span>
              </div>
              {!released ? (
                <div className="review-step-waiting">
                  <p>Your manager and HR are still completing the review. Your score and feedback will appear here once it’s released.</p>
                </div>
              ) : (
                <div className="review-step-result">
                  <div className="review-score-card">
                    <span className="review-score-label">Final score</span>
                    <div className="review-score-value">{p.final_score ?? "—"}</div>
                  </div>
                  {p.outcome_note && (
                    <div className="review-step-field">
                      <span className="review-step-label">Feedback / note</span>
                      <p>{p.outcome_note}</p>
                    </div>
                  )}
                  {!acknowledged ? (
                    <button className="button button-primary" type="button" disabled={busy !== null} onClick={() => run("Review acknowledged", async () => {
                      await postJson({ action: "acknowledge", participant_id: p.id });
                    })}>
                      <CheckCircle2 size={15} /> Acknowledge review
                    </button>
                  ) : (
                    <p style={{ color: "#1f7a55", fontWeight: 600 }}>You acknowledged this review on {fmt(p.acknowledged_at)}.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </>
  );
}


function ManagerReviews({ participants, cycleId, cycle, config, busy, run, refreshAll, tab, setTab, selected, setSelected }: any) {
  const list: Participant[] = participants || [];
  // manager sees direct reports + may see self; backend scopes. Treat "my own" as one whose status relates to self (heuristic: if only one and it's the user's own record) - better: separate by whether current user is the manager reviewer context.
  // Backend list for managers includes direct reports. "My own review" is the participant record for themselves if present.
  // We can't perfectly detect "self" without user id; but employees list is scoped. Show all as team and also a "My own review" tab that explains.
  const team = list;
  const selectedP: Participant | null = selected;

  return (
    <>
      <section className="panel">
        <div className="panel-toolbar"><div><h2>How this works</h2><p>Open each direct report, review their self-review, then submit your manager rating and feedback.</p></div></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className={`button ${tab === "team" ? "button-primary" : "button-outline"} button-sm`} type="button" onClick={() => setTab("team")}>Direct reports to evaluate</button>
          <button className={`button ${tab === "mine" ? "button-primary" : "button-outline"} button-sm`} type="button" onClick={() => setTab("mine")}>My own review</button>
        </div>
      </section>

      {tab === "mine" ? (
        <section className="panel"><div className="panel-toolbar"><div><h2>My own review</h2><p>See your own review progress and final result.</p></div></div>
          <div className="empty-state"><h3>Open “My Reviews” for your personal steps</h3><p>Your personal self-review and final acknowledgment are shown in the employee review flow.</p><Link className="button button-outline button-sm" href="/my-reviews">Go to My Reviews</Link></div>
        </section>
      ) : (
        <div className="dashboard-grid">
          <section className="panel dashboard-panel">
            <div className="panel-toolbar"><div><h2>Direct reports to evaluate</h2><p>{team.length} {team.length === 1 ? "person" : "people"} in this cycle</p></div></div>
            {team.length === 0 ? <div className="empty-state"><h3>No direct reports in this cycle</h3><p>When HR syncs participants, your team members will appear here.</p></div> : (
              <div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>SELF-REVIEW</th><th>YOUR EVALUATION</th><th>STATUS</th><th></th></tr></thead><tbody>
                {team.map((p) => {
                  const selfDone = !!p.self_submitted_at;
                  const managerDone = !!p.manager_submitted_at;
                  const label = managerDone ? "Rated" : selfDone ? "Self-review done" : "Pending";
                  const tone = managerDone ? "status-active" : selfDone ? "status-pending" : "status-muted";
                  return (
                    <tr key={p.id}>
                      <td data-label="Employee"><strong>{p.employee_name}</strong><div style={{ fontSize: 12, color: "#667085" }}>{p.job_title || p.department} · {p.employee_code}</div></td>
                      <td data-label="Self-review">{selfDone ? <span className="status-pill status-active"><i />Submitted</span> : <span className="status-pill status-muted"><i />Pending</span>}</td>
                      <td data-label="Your evaluation">{managerDone ? <span className="status-pill status-active"><i />Rated</span> : <span className="status-pill status-pending"><i />Needs rating</span>}</td>
                      <td data-label="Status"><span className={`status-pill ${tone}`}><i />{label}</span></td>
                      <td><button className="button button-primary button-sm" type="button" onClick={() => setSelected(p)}>Evaluate</button></td>
                    </tr>
                  );
                })}
              </tbody></table></div>
            )}
          </section>

          <section className="panel dashboard-panel">
            <div className="panel-toolbar"><div><h2>{selectedP ? `Evaluate ${selectedP.employee_name}` : "Evaluation form"}</h2><p>{selectedP ? "Review the employee’s self-review, then submit your rating and feedback." : "Select a team member to evaluate."}</p></div></div>
            {!selectedP ? <div className="empty-state"><h3>Select a team member</h3><p>Click “Evaluate” to open their review.</p></div> : (
              <form className="data-form" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); run("Manager evaluation submitted", async () => { await postJson({ action: "submit-entry", participant_id: selectedP.id, stage: "manager", rating: fd.get("rating") ? Number(fd.get("rating")) : null, comment: String(fd.get("comment") || ""), submit: true }); }); }}>
                <div className="panel" style={{ padding: 12, background: "#fafbfc" }}><span className="label">Status</span><p style={{ marginTop: 6 }}>Self-review: <strong>{selectedP.self_submitted_at ? "Submitted" : "Not submitted yet"}</strong> · Manager review: <strong>{selectedP.manager_submitted_at ? "Submitted" : "Pending"}</strong></p></div>
                <label className="field"><span>Rating (0-100)</span><input name="rating" type="number" min="0" max="100" step="0.1" defaultValue={selectedP.final_score ?? ""} placeholder="e.g. 82" /></label>
                <label className="field field-wide"><span>Manager feedback</span><textarea name="comment" rows={5} required placeholder="What went well, what to improve, and clear next steps." /></label>
                <div className="form-actions"><button className="button button-primary" type="submit" disabled={busy!==null}>Submit evaluation</button></div>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function HrReviews({ tab, setTab, cycles, cycleId, participants, summary, config, templates, calibrationData, auditData, busy, run, refreshAll, selected, setSelected }: any) {
  const list: Participant[] = participants || [];
  const calibration = calibrationData?.summary ?? [];
  const audit = auditData?.audit ?? [];
  return (
    <>
      <section className="panel">
        <div className="panel-toolbar"><div><h2>How this works</h2><p>1) Set up the cycle and rules. 2) Monitor evaluations. 3) Calibrate fairly, then release results.</p></div></div>
        <Stepper steps={[{ label: "Cycles & rules", state: tab === "cycles" ? "current" : "done" }, { label: "Evaluations", state: tab === "evaluations" ? "current" : tab === "calibration" ? "done" : "todo" }, { label: "Calibration & release", state: tab === "calibration" ? "current" : "todo" }]} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button className={`button ${tab === "cycles" ? "button-primary" : "button-outline"} button-sm`} type="button" onClick={() => setTab("cycles")}>1. Cycles & Rules</button>
          <button className={`button ${tab === "evaluations" ? "button-primary" : "button-outline"} button-sm`} type="button" onClick={() => setTab("evaluations")}>2. Evaluations</button>
          <button className={`button ${tab === "calibration" ? "button-primary" : "button-outline"} button-sm`} type="button" onClick={() => setTab("calibration")}>3. Calibration & Release</button>
        </div>
      </section>

      {tab === "cycles" && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">1. CYCLES & RULES</p><h2>Cycle setup</h2><p>Choose the cycle type, template/rating scale, tenure rule, and workflow. Then sync eligible participants.</p></div><span className="panel-icon"><SlidersHorizontal size={19} /></span></div>
        <form className="data-form" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); const workflow = ["self", fd.get("wf_manager") ? "manager" : null, fd.get("wf_skip") ? "skip_level" : null, "hr_signoff"].filter(Boolean); run("Cycle configuration saved", async () => { await postJson({ action: "save-cycle-config", cycle_id: cycleId, config: { cycle_type: String(fd.get("cycle_type")), template_id: String(fd.get("template_id") || "") || null, tenure_cutoff_days: Number(fd.get("tenure_cutoff_days") || 0), peer_feedback_anonymous: fd.get("peer_feedback_anonymous") === "on", workflow } }); }); }}>
          <label className="field"><span>Cycle type</span><select name="cycle_type" defaultValue={config?.cycle_type || "annual"}><option value="annual">Annual</option><option value="mid_year">Mid-year</option><option value="probation">Probation</option><option value="quarterly">Quarterly</option></select></label>
          <label className="field"><span>Template</span><select name="template_id" defaultValue={config?.template_id || ""}><option value="">No template (default)</option>{(templates||[]).map((t:any)=><option key={t.id} value={t.id}>{t.name} ({t.rating_scale_max}-point)</option>)}</select></label>
          <label className="field"><span>Tenure cutoff (days)</span><input name="tenure_cutoff_days" type="number" min="0" defaultValue={config?.tenure_cutoff_days ?? 90} /></label>
          <label className="field" style={{display:"flex",gap:8,alignItems:"center"}}><input name="peer_feedback_anonymous" type="checkbox" defaultChecked={config?.peer_feedback_anonymous !== false} /> <span>Keep peer feedback anonymous</span></label>
          <div className="field"><span>Workflow stages</span><div style={{display:"flex",gap:12,flexWrap:"wrap",paddingTop:8}}><label><input type="checkbox" checked readOnly /> Self review</label><label><input name="wf_manager" type="checkbox" defaultChecked={config?.workflow?.includes("manager") !== false} /> Manager review</label><label><input name="wf_skip" type="checkbox" defaultChecked={config?.workflow?.includes("skip_level") !== false} /> Skip-level approval</label><label><input type="checkbox" checked readOnly /> HR sign-off</label></div></div>
          <div className="form-actions"><button className="button button-primary" type="submit" disabled={busy!==null}>Save rules</button><button className="button button-outline" type="button" disabled={busy!==null} onClick={() => run("Participants synced", async () => { await postJson({ action: "sync-participants", cycle_id: cycleId }); })}><Users size={15}/> Sync eligible participants</button></div>
        </form>
      </section>}

      {tab === "evaluations" && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">2. EVALUATIONS</p><h2>Evaluation progress</h2><p>See who has completed each step. Nudge overdue reviewers and review individual records.</p></div><span className="panel-icon"><Users size={19} /></span></div>
        {summary && <div className="metric-grid">
          <div className="metric-card metric-teal"><div className="metric-top"><span>Participants</span></div><div className="metric-value-row"><strong>{summary.total}</strong></div><p>In this cycle</p></div>
          <div className="metric-card metric-navy"><div className="metric-top"><span>Self reviews</span></div><div className="metric-value-row"><strong>{summary.self}/{summary.total}</strong></div><p>{pct(summary.self, summary.total)}% submitted</p></div>
          <div className="metric-card metric-amber"><div className="metric-top"><span>Manager reviews</span></div><div className="metric-value-row"><strong>{summary.manager}/{summary.total}</strong></div><p>{pct(summary.manager, summary.total)}% submitted</p></div>
          <div className="metric-card metric-plum"><div className="metric-top"><span>HR sign-off</span></div><div className="metric-value-row"><strong>{summary.hr_signoff}/{summary.total}</strong></div><p>{summary.released} released</p></div>
        </div>}
        <div style={{display:"flex",gap:8,margin:"12px 0",flexWrap:"wrap"}}>
          <button className="button button-outline button-sm" type="button" disabled={busy!==null} onClick={() => run("Reminder recorded", async ()=>{ await postJson({action:"save-cycle-config", cycle_id: cycleId, config: { ...(config||{}), last_reminder_at: new Date().toISOString() }}); })}><RefreshCw size={14}/> Record reminder / nudge</button>
          <a className="button button-outline button-sm" href={`/api/workspace/reviews?action=export&cycle_id=${encodeURIComponent(cycleId)}&format=csv`}><Download size={14}/> Export CSV</a>
        </div>
        <div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>DEPT</th><th>SELF</th><th>MANAGER</th><th>HR SIGN-OFF</th><th>STATUS</th><th>FINAL</th></tr></thead><tbody>
          {list.map((p) => <tr key={p.id} onClick={() => setSelected(p)} style={{cursor:"pointer"}}><td data-label="Employee"><strong>{p.employee_name}</strong><div style={{fontSize:12,color:"#667085"}}>{p.employee_code}</div></td><td data-label="Dept">{p.department}</td><td data-label="Self">{p.self_submitted_at ? "Done" : "Pending"}</td><td data-label="Manager">{p.manager_submitted_at ? "Done" : "Pending"}</td><td data-label="HR">{p.hr_signed_off_at ? "Done" : "Pending"}</td><td data-label="Status"><span className={`status-pill ${p.status === "released" || p.status === "acknowledged" ? "status-active" : "status-pending"}`}><i />{p.status}</span></td><td data-label="Final">{p.final_score ?? "—"}</td></tr>)}
          {!list.length && <tr><td colSpan={7}><div className="empty-state"><h3>No participants yet</h3><p>Go to “Cycles & Rules” and sync eligible participants.</p></div></td></tr>}
        </tbody></table></div>
      </section>}

      {tab === "calibration" && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">3. CALIBRATION & RELEASE</p><h2>Calibrate and release</h2><p>Compare departments, adjust scores for fairness, then release final results.</p></div><span className="panel-icon"><BarChart3 size={19} /></span></div>
        {calibration.length ? <div className="table-wrap"><table><thead><tr><th>DEPARTMENT</th><th>PEOPLE</th><th>AVG SCORE</th><th>RELEASED</th></tr></thead><tbody>{calibration.map((row:any)=> <tr key={row.department}><td>{row.department}</td><td>{row.count}</td><td>{row.avg_score ?? "—"}</td><td>{row.released}/{row.count}</td></tr>)}</tbody></table></div> : <div className="empty-state"><h3>No calibration data yet</h3><p>As evaluations are submitted, department averages will appear here.</p></div>}
        <div style={{marginTop:16}}>
          <h3>Final sign-off & release</h3>
          <p style={{color:"#667085"}}>Select a participant from Evaluations to sign off, calibrate score, or release. This keeps private scores in HR-controlled actions.</p>
          {selected ? (
            <div className="panel" style={{padding:12, marginTop:10}}>
              <strong>{selected.employee_name}</strong> <span style={{color:"#667085"}}>({selected.employee_code}) — {selected.status}</span>
              <div className="form-actions" style={{marginTop:10, display:"flex", gap:8, flexWrap:"wrap"}}>
                <button className="button button-outline button-sm" type="button" disabled={busy!==null} onClick={() => run("HR sign-off complete", async () => { await postJson({ action: "submit-entry", participant_id: selected.id, stage: "hr_signoff", submit: true }); })}>HR sign-off</button>
                <button className="button button-primary button-sm" type="button" disabled={busy!==null} onClick={() => run("Review released", async () => { await postJson({ action: "release", participant_id: selected.id }); })}>Release final result</button>
              </div>
            </div>
          ) : <p style={{color:"#667085", marginTop:8}}>Tip: open the Evaluations tab and click a row to select a person.</p>}
        </div>
        <details style={{marginTop:16}}><summary style={{cursor:"pointer",fontWeight:600}}>Audit trail</summary>
          <div className="table-wrap" style={{marginTop:10}}><table><thead><tr><th>WHEN</th><th>ACTOR</th><th>ACTION</th></tr></thead><tbody>{audit.slice(0,20).map((a:any)=><tr key={a.id}><td>{fmt(a.created_at)}</td><td>{a.actor_email}</td><td>{a.action}</td></tr>)}{!audit.length && <tr><td colSpan={3}>No audit events yet.</td></tr>}</tbody></table></div>
        </details>
      </section>}
    </>
  );
}
