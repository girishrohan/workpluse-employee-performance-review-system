"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Briefcase, CalendarClock, CheckCircle2, Clock3, Download, FileText, Mail, UserRound, XCircle } from "lucide-react";

type App = {
  id: string; full_name: string; email: string; phone: string; preferred_department: string; preferred_role: string;
  qualification: string | null; graduation_year: string | null; skills: string | null; portfolio_url: string | null;
  cover_note: string | null; cv_file_name: string | null; has_cv: boolean; status: string; hr_notes: string | null; created_at: string;
};
type Interview = { id: string; application_id: string; candidate_name: string; candidate_email: string; role: string; scheduled_at: string; mode: string; meeting_link: string | null; location: string | null; interviewer_name: string | null; interviewer_email: string | null; round: string; status: string; outcome: string; feedback: string | null; };
type Dashboard = { total: number; newCount: number; shortlisted: number; interviewsScheduled: number; selected: number; rejected: number; byDepartment: { department: string; count: number }[]; recent: App[] };

const fetcher = (url: string) => fetch(url).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Request failed"); return d; });
const STATUS_OPTIONS = ["all", "new", "shortlisted", "interview_scheduled", "selected", "rejected"] as const;
const DEPTS = ["All", "Engineering", "Design", "Product", "Operations", "HR", "Marketing", "Sales", "Finance", "Customer Support"];

function fmt(v: string) { const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.toLocaleString(); }

export function RecruitmentWorkspace({ hrName }: { hrName: string }) {
  const [status, setStatus] = useState<(typeof STATUS_OPTIONS)[number]>("all");
  const [dept, setDept] = useState("All");
  const [selected, setSelected] = useState<App | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const appsKey = `/api/recruitment/applications?${status !== "all" ? `status=${status}&` : ""}${dept !== "All" ? `department=${encodeURIComponent(dept)}` : ""}`;
  const { data: appsData, mutate: mutateApps } = useSWR<{ applications: App[] }>(appsKey, fetcher);
  const { data: summaryData, mutate: mutateSummary } = useSWR<{ dashboard: Dashboard }>("/api/recruitment/applications?summary=1", fetcher);
  const { data: interviewData, mutate: mutateInterviews } = useSWR<{ interviews: Interview[] }>(selected ? `/api/recruitment/interviews?application_id=${selected.id}` : null, fetcher);

  const apps = appsData?.applications ?? [];
  const dash = summaryData?.dashboard;

  async function updateStatus(app: App, nextStatus: string) {
    setBusy(true); setNotice(null);
    try {
      const res = await fetch(`/api/recruitment/applications/${app.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: nextStatus, hr_notes: selected?.id === app.id ? selected.hr_notes : app.hr_notes }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Update failed");
      setNotice(`Updated ${app.full_name} to ${nextStatus}.`);
      await Promise.all([mutateApps(), mutateSummary()]);
      if (selected?.id === app.id) setSelected(data.application);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Update failed"); } finally { setBusy(false); }
  }

  async function saveNotes() {
    if (!selected) return;
    setBusy(true); setNotice(null);
    try {
      const res = await fetch(`/api/recruitment/applications/${selected.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hr_notes: selected.hr_notes }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Save failed");
      setSelected(data.application); setNotice("Notes saved."); await mutateApps();
    } catch (e) { setNotice(e instanceof Error ? e.message : "Save failed"); } finally { setBusy(false); }
  }

  async function scheduleInterview(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true); setNotice(null);
    const form = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/recruitment/interviews", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          application_id: selected.id,
          scheduled_at: form.get("scheduled_at"),
          mode: form.get("mode"),
          round: form.get("round"),
          meeting_link: form.get("meeting_link"),
          location: form.get("location"),
          interviewer_name: form.get("interviewer_name"),
          interviewer_email: form.get("interviewer_email"),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scheduling failed");
      const mailOk = (data.mailResults || []).filter((m: any) => m.ok).length;
      setNotice(`Interview scheduled. ${mailOk} email(s) sent.`);
      (e.target as HTMLFormElement).reset();
      await Promise.all([mutateApps(), mutateSummary(), mutateInterviews()]);
    } catch (err) { setNotice(err instanceof Error ? err.message : "Scheduling failed"); } finally { setBusy(false); }
  }

  async function setOutcome(interview: Interview, outcome: string) {
    setBusy(true); setNotice(null);
    try {
      const res = await fetch(`/api/recruitment/interviews/${interview.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outcome, status: "completed" }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Update failed");
      setNotice(`Interview outcome set to ${outcome}.`);
      await Promise.all([mutateApps(), mutateSummary(), mutateInterviews()]);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Update failed"); } finally { setBusy(false); }
  }

  async function convertToEmployee(app: App) {
    setBusy(true); setNotice(null);
    try {
      const res = await fetch(`/api/recruitment/applications/${app.id}/convert`, { method: "POST" });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Conversion failed");
      setNotice(data.alreadyExists ? `${app.full_name} already exists as an employee record.` : `${app.full_name} converted to employee (${data.employee_code}).`);
      await Promise.all([mutateApps(), mutateSummary()]);
    } catch (e) { setNotice(e instanceof Error ? e.message : "Conversion failed"); } finally { setBusy(false); }
  }

  const metrics = useMemo(() => ([
    { label: "Total applicants", value: dash?.total ?? 0, icon: <UserRound size={18} />, tone: "teal" },
    { label: "New CVs", value: dash?.newCount ?? 0, icon: <FileText size={18} />, tone: "navy" },
    { label: "Interviews scheduled", value: dash?.interviewsScheduled ?? 0, icon: <CalendarClock size={18} />, tone: "amber" },
    { label: "Selected", value: dash?.selected ?? 0, icon: <CheckCircle2 size={18} />, tone: "green" },
  ]), [dash]);

  return (
    <>
      <section className="page-heading">
        <div>
          <p className="eyebrow">HR RECRUITMENT</p>
          <h1>Fresher hiring, in one place.</h1>
          <p>Review applications, schedule interviews, and move candidates forward. Signed in as {hrName}.</p>
        </div>
        <a className="button button-outline" href="/careers" target="_blank" rel="noreferrer">Open apply form</a>
      </section>

      <section className="metric-grid">
        {metrics.map((m) => (
          <article key={m.label} className={`metric-card metric-${m.tone}`}>
            <div className="metric-top"><span>{m.label}</span><span className="metric-icon">{m.icon}</span></div>
            <div className="metric-value-row"><strong>{m.value}</strong></div>
            <p>{m.label === "New CVs" ? "Awaiting HR review" : m.label === "Interviews scheduled" ? "Upcoming interviews" : m.label === "Selected" ? `${dash?.rejected ?? 0} rejected` : "All fresher applications"}</p>
          </article>
        ))}
      </section>

      {notice && <div className="notice-banner notice-success" style={{ marginBottom: 12 }}>{notice}</div>}

      <div className="dashboard-grid">
        <section className="panel dashboard-panel">
          <div className="panel-toolbar">
            <div><h2>Applications</h2><p>Freshers who submitted a CV</p></div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <select value={status} onChange={(e) => setStatus(e.target.value as any)} aria-label="Filter by status">
                {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s === "all" ? "All statuses" : s}</option>)}
              </select>
              <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Filter by department">
                {DEPTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </div>

          {apps.length === 0 ? (
            <div className="empty-state"><span className="empty-state-icon"><Briefcase size={19} /></span><h3>No applications yet</h3><p>Share the /careers page to collect fresher CVs.</p></div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>CANDIDATE</th><th>ROLE</th><th>STATUS</th><th>CV</th><th>APPLIED</th></tr></thead>
                <tbody>
                  {apps.map((a) => (
                    <tr key={a.id} onClick={() => setSelected(a)} style={{ cursor: "pointer", background: selected?.id === a.id ? "#f5fbfa" : undefined }}>
                      <td data-label="Candidate"><div className="person-cell"><span className="person-avatar">{a.full_name.slice(0,1).toUpperCase()}</span><span><strong>{a.full_name}</strong><small>{a.email}</small></span></div></td>
                      <td data-label="Role">{a.preferred_role}<small style={{ display: "block", color: "#667085" }}>{a.preferred_department}</small></td>
                      <td data-label="Status"><span className={`status-pill ${a.status === "selected" ? "status-active" : a.status === "rejected" ? "status-danger" : a.status === "new" ? "status-pending" : "status-muted"}`}><i />{a.status}</span></td>
                      <td data-label="CV">{a.has_cv ? <a className="text-link" href={`/api/recruitment/applications/${a.id}?download=cv`} onClick={(e)=>e.stopPropagation()}><Download size={14} /> CV</a> : <span className="muted">None</span>}</td>
                      <td data-label="Applied">{new Date(a.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel dashboard-panel">
          <div className="panel-toolbar"><div><h2>Candidate details</h2><p>{selected ? selected.full_name : "Select an application"}</p></div></div>
          {!selected ? (
            <div className="empty-state"><span className="empty-state-icon"><UserRound size={19} /></span><h3>No candidate selected</h3><p>Click an application to review, schedule an interview, and record feedback.</p></div>
          ) : (
            <div style={{ display: "grid", gap: 14 }}>
              <div className="detail-grid">
                <div><span className="label">Email</span><div>{selected.email}</div></div>
                <div><span className="label">Phone</span><div>{selected.phone}</div></div>
                <div><span className="label">Department / Role</span><div>{selected.preferred_department} — {selected.preferred_role}</div></div>
                <div><span className="label">Qualification</span><div>{selected.qualification || "—"} {selected.graduation_year ? `(${selected.graduation_year})` : ""}</div></div>
                <div style={{ gridColumn: "1 / -1" }}><span className="label">Skills</span><div>{selected.skills || "—"}</div></div>
                <div style={{ gridColumn: "1 / -1" }}><span className="label">Portfolio / LinkedIn</span><div>{selected.portfolio_url ? <a className="text-link" href={selected.portfolio_url} target="_blank" rel="noreferrer">{selected.portfolio_url}</a> : "—"}</div></div>
                <div style={{ gridColumn: "1 / -1" }}><span className="label">Cover note</span><div>{selected.cover_note || "—"}</div></div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {["shortlisted", "selected", "rejected"].map((s) => (
                  <button key={s} className="button button-outline button-sm" disabled={busy} onClick={() => updateStatus(selected, s)}>{s}</button>
                ))}
                {selected.has_cv && <a className="button button-outline button-sm" href={`/api/recruitment/applications/${selected.id}?download=cv`}><Download size={14} /> Download CV</a>}
                {selected.status === "selected" && <button className="button button-primary button-sm" disabled={busy} onClick={() => convertToEmployee(selected)}>Convert to employee</button>}
              </div>

              <label className="field"><span>HR notes / evaluation</span>
                <textarea rows={3} value={selected.hr_notes || ""} onChange={(e) => setSelected({ ...selected, hr_notes: e.target.value })} />
              </label>
              <div><button className="button button-outline button-sm" disabled={busy} onClick={saveNotes}>Save notes</button></div>

              <hr style={{ border: 0, borderTop: "1px solid #e6ebf0" }} />
              <h3>Schedule interview</h3>
              <form onSubmit={scheduleInterview} className="form-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
                <label className="field"><span>Date & time *</span><input name="scheduled_at" type="datetime-local" required /></label>
                <label className="field"><span>Round</span>
                  <select name="round" defaultValue="hr_screening">
                    <option value="hr_screening">HR Screening</option>
                    <option value="technical">Technical Round</option>
                    <option value="final">Final Round</option>
                  </select>
                </label>
                <label className="field"><span>Mode</span>
                  <select name="mode" defaultValue="google_meet">
                    <option value="google_meet">Google Meet / Online</option>
                    <option value="online">Online</option>
                    <option value="in_office">In-Office</option>
                  </select>
                </label>
                <label className="field"><span>Meeting link</span><input name="meeting_link" placeholder="https://meet.google.com/..." /></label>
                <label className="field"><span>Office location</span><input name="location" placeholder="Office address (if in-office)" /></label>
                <label className="field"><span>Interviewer / panel</span><input name="interviewer_name" placeholder="Interviewer name" /></label>
                <label className="field"><span>Interviewer email</span><input name="interviewer_email" type="email" placeholder="interviewer@company.com" /></label>
                <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center" }}>
                  <button className="button button-primary" type="submit" disabled={busy}><Mail size={15} /> {busy ? "Scheduling..." : "Schedule & email candidate"}</button>
                </div>
              </form>

              <h3>Interviews</h3>
              {(interviewData?.interviews ?? []).length === 0 ? <p className="muted">No interviews scheduled yet.</p> : (
                <div style={{ display: "grid", gap: 10 }}>
                  {(interviewData?.interviews ?? []).map((iv) => (
                    <div key={iv.id} className="cycle-row" style={{ alignItems: "flex-start" }}>
                      <div className="cycle-icon"><Clock3 size={16} /></div>
                      <div className="cycle-info">
                        <h3>{iv.round.replace("_", " ")} — {fmt(iv.scheduled_at)}</h3>
                        <p>{iv.mode.replace("_", " ")} {iv.meeting_link ? `· ${iv.meeting_link}` : ""} {iv.location ? `· ${iv.location}` : ""}</p>
                        <small>Outcome: {iv.outcome} · Status: {iv.status}</small>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button className="button button-outline button-sm" disabled={busy} onClick={() => setOutcome(iv, "selected")}><CheckCircle2 size={13} /> Select</button>
                        <button className="button button-outline button-sm" disabled={busy} onClick={() => setOutcome(iv, "hold")}>Hold</button>
                        <button className="button button-outline button-sm" disabled={busy} onClick={() => setOutcome(iv, "rejected")}><XCircle size={13} /> Reject</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
