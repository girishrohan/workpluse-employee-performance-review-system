"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { AlertCircle, Check, CheckCircle2, Download, FileText, RefreshCw, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import { useWorkspaceRole } from "@/components/workspace-user";

type Cycle = { id: string; name: string; starts_on: string | null; ends_on: string | null; status: string; config?: any };
type Employee = { id: string; full_name: string; employee_code: string; department: string; job_title: string; status: string };

type Participant = {
  id: string; cycle_id: string; employee_id: string; employee_name: string; employee_code: string; department: string; manager_employee_id: string | null;
  status: string; current_stage: string; self_submitted_at: string|null; peer_submitted_at: string|null; manager_submitted_at: string|null; skip_level_submitted_at: string|null; hr_signed_off_at: string|null; released_at: string|null; acknowledged_at: string|null;
  final_score: number|null; outcome_tag: string; outcome_note: string|null;
};

async function getJson(url: string) {
  const r = await fetch(url, { cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Request failed");
  return d;
}
async function postJson(body: any) {
  const r = await fetch("/api/workspace/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Request failed");
  return d;
}

function fmt(v: string | null) { return v ? new Date(v).toLocaleString() : "—"; }
function pct(n: number, total: number) { return total ? Math.round((n / total) * 100) : 0; }

const OUTCOMES = [
  { value: "none", label: "No outcome tag" },
  { value: "promotion_nomination", label: "Promotion nomination" },
  { value: "bonus_nomination", label: "Bonus nomination" },
  { value: "pip", label: "PIP tracking" },
  { value: "growth_plan", label: "Growth plan" },
];

export function ReviewHub({ cycles, employees }: { cycles: Cycle[]; employees: Employee[] }) {
  const role = useWorkspaceRole();
  const isHR = role === "admin" || role === "hr";
  const isManager = role === "manager";
  const isEmployee = role === "employee";
  const [cycleId, setCycleId] = useState<string>(cycles[0]?.id || "");
  useEffect(() => { if (!cycleId && cycles[0]?.id) setCycleId(cycles[0].id); }, [cycles, cycleId]);

  const { data: templatesData, mutate: mutateTemplates } = useSWR("review-templates", () => getJson("/api/workspace/reviews?action=templates"));
  const { data: participantData, mutate: mutateParticipants, error: partErr } = useSWR(cycleId ? ["review-participants", cycleId, role] : null, () => getJson(`/api/workspace/reviews?action=participants&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: calibrationData, mutate: mutateCalibration } = useSWR(cycleId && (isHR || isManager) ? ["review-calibration", cycleId, role] : null, () => getJson(`/api/workspace/reviews?action=calibration&cycle_id=${encodeURIComponent(cycleId)}`));
  const { data: auditData, mutate: mutateAudit } = useSWR(cycleId && isHR ? ["review-audit", cycleId] : null, () => getJson(`/api/workspace/reviews?action=audit&cycle_id=${encodeURIComponent(cycleId)}`));

  const templates = templatesData?.templates ?? [];
  const participants: Participant[] = participantData?.participants ?? [];
  const summary = participantData?.summary;
  const config = participantData?.config;
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Participant | null>(null);

  useEffect(() => { if (selected) { const fresh = participants.find(p=>p.id===selected.id); if (fresh) setSelected(fresh); } }, [participants, selected]);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setNotice(null);
    try { await fn(); setNotice({ tone: "success", message: label + " completed." }); }
    catch (e: any) { setNotice({ tone: "error", message: e.message || "Action failed." }); }
    finally { setBusy(null); }
  }

  async function refreshAll() {
    await Promise.all([mutateParticipants(), mutateCalibration(), mutateAudit(), mutateTemplates()]);
  }

  async function saveConfig(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const workflow = ["self", fd.get("wf_manager") ? "manager" : null, fd.get("wf_skip") ? "skip_level" : null, "hr_signoff"].filter(Boolean);
    await run("Cycle configuration saved", async () => {
      await postJson({ action: "save-cycle-config", cycle_id: cycleId, config: {
        cycle_type: String(fd.get("cycle_type")),
        template_id: String(fd.get("template_id") || "") || null,
        tenure_cutoff_days: Number(fd.get("tenure_cutoff_days") || 0),
        peer_feedback_anonymous: fd.get("peer_feedback_anonymous") === "on",
        workflow,
      }});
      await refreshAll();
    });
  }

  async function createTemplate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const competencies = String(fd.get("competencies") || "").split("\n").map(s=>s.trim()).filter(Boolean);
    const questions = String(fd.get("questions") || "").split("\n").map(s=>s.trim()).filter(Boolean);
    await run("Template created", async () => {
      await postJson({ action: "create-template", data: { name: fd.get("name"), department: fd.get("department") || null, level: fd.get("level") || null, rating_scale_max: Number(fd.get("rating_scale_max")||5), competencies, questions } });
      (e.target as HTMLFormElement).reset();
      await mutateTemplates();
    });
  }

  async function syncParticipants() {
    await run("Participants synced", async () => { await postJson({ action: "sync-participants", cycle_id: cycleId }); await refreshAll(); });
  }

  async function submitEntry(stage: string, submit: boolean) {
    if (!selected) return;
    const ratingEl = document.getElementById("review-rating") as HTMLInputElement | null;
    const commentEl = document.getElementById("review-comment") as HTMLTextAreaElement | null;
    await run(submit ? `${stage} submitted` : "Draft saved", async () => {
      await postJson({ action: "submit-entry", participant_id: selected.id, stage, rating: ratingEl?.value ? Number(ratingEl.value) : null, comment: commentEl?.value || "", submit });
      await refreshAll();
    });
  }

  async function adminAction(action: string, payload: any, label: string) {
    await run(label, async () => { await postJson({ action, ...payload }); await refreshAll(); });
  }

  const myParticipant = useMemo(() => participants.find(p => (p as any).is_self) || null, [participants]);
  // heuristic: backend scopes employees to own record; pick the one that looks like "self" by being only one / or by having no manager? better: use participant where employee_code matches? not available. We'll show "My review" as the participant whose employee_id is in scoped list and prefer the one with status != released? We'll just use first when employee.
  const visibleMy = isEmployee ? participants[0] || null : null;

  const selectedCanSelf = isEmployee && visibleMy && selected?.id === visibleMy.id;
  const selectedCanManager = (isManager || isHR) && selected && (!isEmployee || !visibleMy || selected.id !== visibleMy.id);
  const selectedCanSignoff = isHR && selected;

  return (
    <div className="stack-gap">
      {notice && <div className={`inline-notice inline-notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.tone === "success" ? <Check size={16}/> : <AlertCircle size={16}/>}<span>{notice.message}</span></div>}
      {partErr && <div className="data-error" role="alert"><strong>Could not load review governance.</strong><span>{partErr.message}</span></div>}

      <section className="panel">
        <div className="panel-toolbar">
          <div><h2>Review cycle</h2><p>Select a cycle to manage its full review workflow.</p></div>
          <div style={{display:"flex",gap:8,alignItems:"center"}}>
            <select value={cycleId} onChange={(e)=>setCycleId(e.target.value)} aria-label="Select review cycle">
              <option value="" disabled>Select a cycle</option>
              {cycles.map(c => <option key={c.id} value={c.id}>{c.name} ({c.status})</option>)}
            </select>
            <button className="button button-outline button-sm" type="button" onClick={refreshAll}><RefreshCw size={14}/> Refresh</button>
          </div>
        </div>
        {!cycleId && <div className="empty-state"><h3>Select a review cycle</h3><p>Create or choose a cycle to start governance setup.</p></div>}
      </section>

      {cycleId && <>
      {isHR && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">STAGE 1 — SETUP</p><h2>Cycle configuration</h2><p>Template, rating scale, schedule rules, and approval workflow.</p></div><span className="panel-icon"><SlidersHorizontal size={19}/></span></div>
        <form className="data-form" onSubmit={saveConfig}>
          <label className="field"><span>Cycle type</span><select name="cycle_type" defaultValue={config?.cycle_type || "annual"}><option value="annual">Annual</option><option value="mid_year">Mid-year</option><option value="probation">Probation</option><option value="quarterly">Quarterly</option></select></label>
          <label className="field"><span>Template</span><select name="template_id" defaultValue={config?.template_id || ""}><option value="">No template (default)</option>{templates.map((t:any)=><option key={t.id} value={t.id}>{t.name} ({t.rating_scale_max}-point)</option>)}</select></label>
          <label className="field"><span>Tenure cutoff (days)</span><input name="tenure_cutoff_days" type="number" min="0" defaultValue={config?.tenure_cutoff_days ?? 90} /></label>
          <label className="field" style={{display:"flex",gap:8,alignItems:"center"}}><input name="peer_feedback_anonymous" type="checkbox" defaultChecked={config?.peer_feedback_anonymous !== false} /> <span>Anonymous peer feedback</span></label>
          <div className="field"><span>Workflow stages</span><div style={{display:"flex",gap:12,flexWrap:"wrap",paddingTop:8}}>
            <label><input type="checkbox" checked readOnly /> Self review</label>
            <label><input name="wf_manager" type="checkbox" defaultChecked={config?.workflow?.includes("manager") !== false} /> Manager review</label>
            <label><input name="wf_skip" type="checkbox" defaultChecked={config?.workflow?.includes("skip_level") !== false} /> Skip-level approval</label>
            <label><input type="checkbox" checked readOnly /> HR sign-off</label>
          </div></div>
          <div className="form-actions"><button className="button button-primary" type="submit" disabled={busy!==null}>Save configuration</button><button className="button button-outline" type="button" onClick={syncParticipants} disabled={busy!==null}><Users size={15}/> Sync eligible participants</button></div>
        </form>
        <div style={{marginTop:16}}>
          <details>
            <summary style={{cursor:"pointer",fontWeight:600}}>Create review template</summary>
            <form className="data-form" onSubmit={createTemplate} style={{marginTop:12}}>
              <label className="field"><span>Template name</span><input name="name" required placeholder="Engineering annual review" /></label>
              <label className="field"><span>Department (optional)</span><input name="department" placeholder="Engineering" /></label>
              <label className="field"><span>Level (optional)</span><input name="level" placeholder="Senior" /></label>
              <label className="field"><span>Rating scale max</span><input name="rating_scale_max" type="number" min="2" max="10" defaultValue={5} /></label>
              <label className="field field-wide"><span>Competency rubric (one per line)</span><textarea name="competencies" rows={4} placeholder={"Communication\nExecution\nCollaboration"} /></label>
              <label className="field field-wide"><span>Questions (one per line)</span><textarea name="questions" rows={4} placeholder={"What were your key accomplishments?\nWhere do you need support?"} /></label>
              <div className="form-actions"><button className="button button-outline" type="submit" disabled={busy!==null}>Create template</button></div>
            </form>
          </details>
        </div>
      </section>}

      <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">STAGE 2 — MONITORING</p><h2>Completion dashboard</h2><p>Track self-reviews, peer feedback, manager evaluations, and sign-off across teams.</p></div><span className="panel-icon"><Users size={19}/></span></div>
        {summary && <div className="metric-grid" aria-label="Completion metrics">
          <div className="metric-card metric-teal"><div className="metric-top"><span>Participants</span></div><div className="metric-value-row"><strong>{summary.total}</strong></div><p>Eligible employees in cycle</p></div>
          <div className="metric-card metric-navy"><div className="metric-top"><span>Self reviews</span></div><div className="metric-value-row"><strong>{summary.self}/{summary.total}</strong></div><p>{pct(summary.self, summary.total)}% submitted</p></div>
          <div className="metric-card metric-amber"><div className="metric-top"><span>Manager reviews</span></div><div className="metric-value-row"><strong>{summary.manager}/{summary.total}</strong></div><p>{pct(summary.manager, summary.total)}% submitted</p></div>
          <div className="metric-card metric-plum"><div className="metric-top"><span>HR sign-off</span></div><div className="metric-value-row"><strong>{summary.hr_signoff}/{summary.total}</strong></div><p>{summary.released} released, {summary.acknowledged} acknowledged</p></div>
        </div>}
        {isHR && <div style={{display:"flex",gap:8,margin:"12px 0",flexWrap:"wrap"}}>
          <button className="button button-outline button-sm" type="button" onClick={() => run("Reminders queued (logged)", async ()=>{ await postJson({action:"save-cycle-config", cycle_id: cycleId, config: { ...(config||{}), last_reminder_at: new Date().toISOString() }}); await refreshAll(); })}><RefreshCw size={14}/> Nudge / record reminder</button>
          <a className="button button-outline button-sm" href={`/api/workspace/reviews?action=export&cycle_id=${encodeURIComponent(cycleId)}&format=csv`}><Download size={14}/> Export CSV</a>
          <a className="button button-outline button-sm" href={`/api/workspace/reviews?action=export&cycle_id=${encodeURIComponent(cycleId)}&format=json`}><Download size={14}/> Export JSON</a>
        </div>}
        <div className="table-wrap">
          <table><thead><tr><th>EMPLOYEE</th><th>DEPT</th><th>STAGE</th><th>SELF</th><th>PEER</th><th>MANAGER</th><th>HR</th><th>STATUS</th><th>FINAL</th><th></th></tr></thead>
            <tbody>
              {participants.map(p => (
                <tr key={p.id} onClick={()=>setSelected(p)} style={{cursor:"pointer"}}>
                  <td data-label="Employee"><strong>{p.employee_name}</strong><div style={{fontSize:12,opacity:.7}}>{p.employee_code}</div></td>
                  <td data-label="Dept">{p.department}</td>
                  <td data-label="Stage">{p.current_stage}</td>
                  <td data-label="Self">{p.self_submitted_at ? "✅" : "—"}</td>
                  <td data-label="Peer">{p.peer_submitted_at ? "✅" : "—"}</td>
                  <td data-label="Manager">{p.manager_submitted_at ? "✅" : "—"}</td>
                  <td data-label="HR">{p.hr_signed_off_at ? "✅" : "—"}</td>
                  <td data-label="Status"><span className={`status-pill ${p.status === "released" || p.status === "acknowledged" ? "status-active" : p.status === "approved" ? "status-pending" : "status-muted"}`}><i/>{p.status}</span></td>
                  <td data-label="Final">{p.final_score ?? "—"}</td>
                  <td><button className="button button-outline button-sm" type="button" onClick={(ev)=>{ev.stopPropagation(); setSelected(p);}}>Open</button></td>
                </tr>
              ))}
              {!participants.length && <tr><td colSpan={10}><div className="empty-state"><h3>No participants yet</h3><p>{isHR ? "Save config and sync eligible participants." : "No review records are assigned to you in this cycle yet."}</p></div></td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {selected && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">REVIEW ACTIONS</p><h2>{selected.employee_name}</h2><p>{selected.department} · {selected.employee_code} · stage: {selected.current_stage} · status: {selected.status}</p></div><button className="icon-button" type="button" onClick={()=>setSelected(null)} aria-label="Close">×</button></div>
        <div className="detail-grid" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",gap:12}}>
          <div className="panel" style={{padding:12}}><strong>Timeline</strong><ul style={{margin:"8px 0 0",paddingLeft:18}}>
            <li>Self: {fmt(selected.self_submitted_at)}</li>
            <li>Peer: {fmt(selected.peer_submitted_at)}</li>
            <li>Manager: {fmt(selected.manager_submitted_at)}</li>
            <li>Skip-level: {fmt(selected.skip_level_submitted_at)}</li>
            <li>HR sign-off: {fmt(selected.hr_signed_off_at)}</li>
            <li>Released: {fmt(selected.released_at)}</li>
            <li>Acknowledged: {fmt(selected.acknowledged_at)}</li>
          </ul></div>
          <div className="panel" style={{padding:12}}><strong>Outcome</strong><p>Final score: <b>{selected.final_score ?? "—"}</b></p><p>Tag: {selected.outcome_tag}</p><p style={{fontSize:13,opacity:.8}}>{selected.outcome_note || "No outcome note."}</p></div>
        </div>

        <div style={{marginTop:16,display:"grid",gap:16}}>
          {(isEmployee && visibleMy && selected.id === visibleMy.id) && <div className="panel" style={{padding:12}}>
            <h3>Self review</h3>
            <p style={{fontSize:13,opacity:.8}}>Submit your self-review for this cycle.</p>
            <div className="data-form">
              <label className="field"><span>Rating (number)</span><input id="review-rating" type="number" min="0" max="100" step="0.1" placeholder="e.g. 4 or 85" /></label>
              <label className="field field-wide"><span>Comments / accomplishments</span><textarea id="review-comment" rows={4} placeholder="Describe accomplishments, challenges, and support needed." /></label>
              <div className="form-actions"><button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>submitEntry("self", false)}>Save draft</button><button className="button button-primary" type="button" disabled={busy!==null} onClick={()=>submitEntry("self", true)}>Submit self review</button></div>
            </div>
          </div>}

          {(!isEmployee || (visibleMy && selected.id !== visibleMy.id)) && <div className="panel" style={{padding:12}}>
            <h3>Peer feedback</h3>
            <p style={{fontSize:13,opacity:.8}}>Share peer feedback. {config?.peer_feedback_anonymous !== false ? "Your identity will be hidden from non-HR viewers." : "Your name may be visible to cycle admins."}</p>
            <div className="data-form">
              <label className="field"><span>Rating (optional)</span><input id="review-rating" type="number" min="0" max="100" step="0.1" /></label>
              <label className="field field-wide"><span>Feedback</span><textarea id="review-comment" rows={3} placeholder="Constructive, specific feedback." /></label>
              <div className="form-actions"><button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>submitEntry("peer", true)}>Submit peer feedback</button></div>
            </div>
          </div>}

          {(isManager || isHR) && <div className="panel" style={{padding:12}}>
            <h3>Manager / skip-level review</h3>
            <p style={{fontSize:13,opacity:.8}}>Managers evaluate direct reports. HR can also record/adjust as process owner.</p>
            <div className="data-form">
              <label className="field"><span>Rating</span><input id="review-rating" type="number" min="0" max="100" step="0.1" placeholder="Score" /></label>
              <label className="field field-wide"><span>Manager feedback</span><textarea id="review-comment" rows={4} placeholder="Evidence-based feedback, goals, and rating rationale." /></label>
              <div className="form-actions">
                <button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>submitEntry("manager", true)}>Submit manager review</button>
                {isHR && <button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>submitEntry("skip_level", true)}>Submit skip-level approval</button>}
                {isHR && <button className="button button-primary" type="button" disabled={busy!==null} onClick={()=>submitEntry("hr_signoff", true)}><ShieldCheck size={15}/> HR sign-off</button>}
              </div>
            </div>
          </div>}

          {isHR && <div className="panel" style={{padding:12}}>
            <h3>HR controls</h3>
            <div className="data-form">
              <label className="field"><span>Reopen stage</span><select id="reopen-stage" defaultValue="self"><option value="self">Self</option><option value="manager">Manager</option><option value="skip_level">Skip-level</option><option value="hr_signoff">HR sign-off</option></select></label>
              <label className="field field-wide"><span>Reason (required for reopen/adjust/reassign)</span><input id="action-reason" placeholder="Reason for audit log" /></label>
              <div className="form-actions" style={{flexWrap:"wrap"}}>
                <button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>{ const stage=(document.getElementById("reopen-stage") as HTMLSelectElement).value; const reason=(document.getElementById("action-reason") as HTMLInputElement).value; adminAction("reopen",{participant_id:selected.id, stage, reason},"Reopened"); }}>Reopen</button>
                <button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>adminAction("release",{participant_id:selected.id},"Released")}>Release to employee</button>
                <button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>adminAction("release-all",{cycle_id:cycleId},"Released approved")}>Release all approved</button>
              </div>
            </div>
            <div className="data-form" style={{marginTop:12}}>
              <label className="field"><span>Adjust final score (0-100)</span><input id="adjust-score" type="number" min="0" max="100" step="0.1" defaultValue={selected.final_score ?? ""} /></label>
              <div className="form-actions"><button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>{ const reason=(document.getElementById("action-reason") as HTMLInputElement).value; const val=(document.getElementById("adjust-score") as HTMLInputElement).value; adminAction("adjust-score",{participant_id:selected.id, final_score:Number(val), reason},"Rating adjusted"); }}>Save adjusted score</button></div>
            </div>
            <div className="data-form" style={{marginTop:12}}>
              <label className="field"><span>Outcome tag</span><select id="outcome-tag" defaultValue={selected.outcome_tag || "none"}>{OUTCOMES.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
              <label className="field field-wide"><span>Outcome note</span><input id="outcome-note" defaultValue={selected.outcome_note || ""} placeholder="Promotion rationale / PIP plan reference..." /></label>
              <div className="form-actions"><button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>{ const tag=(document.getElementById("outcome-tag") as HTMLSelectElement).value; const note=(document.getElementById("outcome-note") as HTMLInputElement).value; adminAction("set-outcome",{participant_id:selected.id, outcome_tag:tag, outcome_note:note},"Outcome updated"); }}>Save outcome</button></div>
            </div>
            <div className="data-form" style={{marginTop:12}}>
              <label className="field field-wide"><span>Reassign manager (employee record ID / manager employee ID)</span><div style={{display:"flex",gap:8}}>
                <input id="reassign-employee" placeholder="employee_id" defaultValue={selected.employee_id} />
                <input id="reassign-manager" placeholder="new manager_employee_id (blank to clear)" defaultValue={selected.manager_employee_id || ""} />
              </div></label>
              <div className="form-actions"><button className="button button-outline" type="button" disabled={busy!==null} onClick={()=>{ const reason=(document.getElementById("action-reason") as HTMLInputElement).value; const employee_id=(document.getElementById("reassign-employee") as HTMLInputElement).value; const new_manager_employee_id=(document.getElementById("reassign-manager") as HTMLInputElement).value || null; adminAction("reassign-manager",{employee_id, new_manager_employee_id, reason},"Manager reassigned"); }}>Reassign manager</button></div>
            </div>
          </div>}

          {isEmployee && visibleMy && selected.id === visibleMy.id && (selected.status === "released" || selected.status === "acknowledged") && <div className="panel" style={{padding:12}}>
            <h3>Employee acknowledgement</h3>
            <p>Your finalized review is available. Acknowledge to confirm you have viewed it.</p>
            <button className="button button-primary" type="button" disabled={busy!==null || selected.status==="acknowledged"} onClick={()=>adminAction("acknowledge",{participant_id:selected.id},"Acknowledged")}>{selected.status==="acknowledged" ? "Acknowledged" : "Acknowledge review"}</button>
          </div>}
        </div>
      </section>}

      {(isHR || isManager) && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">STAGE 3 — CALIBRATION & FAIRNESS</p><h2>Calibration view</h2><p>Compare ratings across departments and flag reviews needing attention before release.</p></div><span className="panel-icon"><FileText size={19}/></span></div>
        <div className="table-wrap">
          <table><thead><tr><th>DEPARTMENT</th><th>COUNT</th><th>AVG SCORE</th></tr></thead><tbody>
            {(calibrationData?.distribution || []).map((d:any)=> (<tr key={d.department}><td>{d.department}</td><td>{d.count}</td><td>{d.avg ?? "—"}</td></tr>))}
            {!(calibrationData?.distribution||[]).length && <tr><td colSpan={3}>No calibration data yet.</td></tr>}
          </tbody></table>
        </div>
        <div className="table-wrap" style={{marginTop:12}}>
          <table><thead><tr><th>EMPLOYEE</th><th>DEPT</th><th>MANAGER</th><th>FINAL</th><th>STATUS</th><th>FLAGS</th></tr></thead><tbody>
            {(calibrationData?.rows || []).map((r:any)=> (
              <tr key={r.participant_id}>
                <td>{r.employee_name}</td><td>{r.department}</td><td>{r.manager_score ?? "—"}</td><td>{r.final_score ?? "—"}</td><td>{r.status}</td>
                <td>{(r.flags||[]).length ? r.flags.join(", ") : <span style={{opacity:.6}}>none</span>}</td>
              </tr>
            ))}
            {!(calibrationData?.rows||[]).length && <tr><td colSpan={6}>No participant rows.</td></tr>}
          </tbody></table>
        </div>
      </section>}

      {isHR && <section className="panel">
        <div className="panel-toolbar"><div><p className="eyebrow">STAGE 4 — AUDIT & OUTCOMES</p><h2>Audit trail</h2><p>Immutable record of rating changes, reopenings, reassignments, releases, and acknowledgements.</p></div><span className="panel-icon"><ShieldCheck size={19}/></span></div>
        <div className="table-wrap">
          <table><thead><tr><th>TIME</th><th>ACTOR</th><th>ACTION</th><th>ENTITY</th><th>REASON</th><th>OLD</th><th>NEW</th></tr></thead><tbody>
            {(auditData?.audits || []).map((a:any)=> (
              <tr key={a.id}>
                <td style={{whiteSpace:"nowrap"}}>{fmt(a.created_at)}</td>
                <td>{a.actor_name || a.actor_role}</td>
                <td>{a.action}</td>
                <td>{a.entity_type}</td>
                <td>{a.reason || "—"}</td>
                <td style={{maxWidth:220,overflow:"hidden",textOverflow:"ellipsis"}} title={a.old_value || ""}>{a.old_value || "—"}</td>
                <td style={{maxWidth:220,overflow:"hidden",textOverflow:"ellipsis"}} title={a.new_value || ""}>{a.new_value || "—"}</td>
              </tr>
            ))}
            {!(auditData?.audits||[]).length && <tr><td colSpan={7}>No audit events yet.</td></tr>}
          </tbody></table>
        </div>
      </section>}
      </>}
    </div>
  );
}
