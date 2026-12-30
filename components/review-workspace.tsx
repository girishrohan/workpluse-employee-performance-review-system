"use client";

import React, { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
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
    case "manager_of_the_month": return "Manager of the Month";
    case "manager_of_the_year": return "Manager of the Year";
    default: return a;
  }
}

function awardBadge(award: string | null): React.ReactNode {
  if (!award || award === "none") return null;
  const color = award === "employee_of_the_year" || award === "manager_of_the_year" ? "#b3402e" : award === "employee_of_the_month" || award === "manager_of_the_month" ? "#1f7a55" : "#667085";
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
    return <AdminReviewView cycles={cycles} assessments={assessments} participants={participants} busy={busy} run={run} cycleId={cycleId} setCycleId={setCycleId} setNotice={setNotice} refreshAll={refreshAll} />;
  }

  if (isManager) {
    return <ManagerReviews participants={participants} cycle={cycles.find((c) => c.id === cycleId)} busy={busy} run={run} cycleId={cycleId} setNotice={setNotice} refreshAll={refreshAll} partErr={partErr} />;
  }

  // Employee & HR: read-only view of own review
  return (
    <EmployeeReviews participant={participants[0] ?? null} cycle={cycles.find((c) => c.id === cycleId)} busy={busy} run={run} isHR={isHR} />
  );
}

/* ── Employee / HR read-only review ── */

function EmployeeReviews({ participant, cycle, busy, run, isHR }: { participant: Participant | null; cycle: Cycle | undefined; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; isHR: boolean }) {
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

function ManagerReviews({ participants, cycle, busy, run, cycleId, setNotice, refreshAll, partErr }: { participants: Participant[]; cycle: Cycle | undefined; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; cycleId: string; setNotice: (n: { tone: "success" | "error"; message: string }) => void; refreshAll: () => Promise<void>; partErr: Error | null }) {
  const [rowScores, setRowScores] = useState<Record<string, number | undefined>>({});
  const [rowNotes, setRowNotes] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  const activeParticipants = participants.filter((p) => p.cycle_id === (cycle?.id || ""));

  async function submitManagerReview(p: Participant) {
    const score = rowScores[p.id];
    const advice = rowNotes[p.id] || "";
    if (score == null || !advice) return;

    setSaving((prev) => ({ ...prev, [p.id]: true }));
    try {
      await postJson({
        action: "submit-manager-review",
        participant_id: p.id,
        manager_score: score,
        manager_advice: advice,
      });
      setNotice({ tone: "success", message: `Review saved for ${p.employee_name}.` });
      setRowScores((prev) => ({ ...prev, [p.id]: undefined }));
      setRowNotes((prev) => ({ ...prev, [p.id]: undefined }));
      await refreshAll();
    } catch (e: any) {
      setNotice({ tone: "error", message: e?.message || "Failed to submit review." });
    } finally {
      setSaving((prev) => ({ ...prev, [p.id]: false }));
    }
  }

  return (
    <div className="stack-gap">
      {partErr && <div className="data-error" role="alert"><strong>Could not load reviews.</strong><span>{(partErr as Error).message}</span><button className="button button-outline button-sm" type="button" onClick={() => refreshAll()}><RefreshCw size={14}/> Retry</button></div>}

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">MANAGER REVIEWS</p>
            <h2>Team Reviews: {cycle?.name || "Current cycle"}</h2>
            <p>Score your department's employees (0–100) and add a short review note.</p>
          </div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="table-wrap" style={{ padding: "0 20px 20px" }}>
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department</th>
                <th>Role</th>
                <th>Score (0–100)</th>
                <th>Review Note</th>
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
                  <td data-label="Score">
                    {p.manager_score != null ? (
                      <span style={{ fontWeight: 600 }}>{p.manager_score}</span>
                    ) : (
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        value={rowScores[p.id] ?? ""}
                        onChange={(e) => setRowScores((prev) => ({ ...prev, [p.id]: e.target.value ? Number(e.target.value) : undefined }))}
                        className="score-input"
                        placeholder="0–100"
                      />
                    )}
                  </td>
                  <td data-label="Review Note">
                    {p.manager_advice ? (
                      <span style={{ fontSize: 11, color: "#17324d", maxWidth: 200, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.manager_advice}</span>
                    ) : (
                      <textarea
                        value={rowNotes[p.id] ?? ""}
                        rows={2}
                        onChange={(e) => setRowNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="Short review note…"
                        className="note-input"
                      />
                    )}
                  </td>
                  <td data-label="Status">
                    <span className={`status-pill ${p.manager_score ? "status-active" : "status-pending"}`}>
                      <i />{p.manager_score ? "Reviewed" : "Pending"}
                    </span>
                  </td>
                  <td data-label="Action">
                    <button
                      className="button button-primary button-sm"
                      type="button"
                      disabled={saving[p.id] || !p.manager_score && (!rowScores[p.id] || !rowNotes[p.id])}
                      onClick={() => submitManagerReview(p)}
                    >
                      {saving[p.id] ? "Saving…" : "Save"}
                    </button>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={7}>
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
    </div>
  );
}

/* ── Admin Review Hub ── */

function AdminReviewView({ cycles, assessments, participants, busy, run, cycleId, setCycleId, setNotice, refreshAll }: { cycles: Cycle[]; assessments: Assessment[]; participants: Participant[]; busy: string | null; run: (label: string, fn: () => Promise<void>) => Promise<void>; cycleId: string; setCycleId: (id: string) => void; setNotice: (n: { tone: "success" | "error"; message: string }) => void; refreshAll: () => Promise<void> }) {
  const router = useRouter();
  const [selectedCycleId, setSelectedCycleId] = useState<string>(cycleId || cycles[0]?.id || "");
  const [searchQuery, setSearchQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [newCycleOpen, setNewCycleOpen] = useState(false);
  const [newCycleForm, setNewCycleForm] = useState<{ name: string; duration: "90" | "120" | "custom"; startDate: string; endDate: string; status: "Draft" | "Active" }>({ name: "", duration: "90", startDate: "", endDate: "", status: "Draft" });
  const [creatingCycle, setCreatingCycle] = useState(false);

  // Pagination state
  const [pageSize, setPageSize] = useState<25 | 50 | "all">(25);
  const [page, setPage] = useState(1);

  const activeCycle = cycles.find((c: any) => c.id === selectedCycleId) || cycles[0];

  // All participants are already scoped by cycle via LEFT JOIN in listParticipants API
  // (employees without a participant row still appear with NULL participant fields)
  const filteredParticipants = participants.filter((p: any) => {
    const matchesSearch = p.employee_name.toLowerCase().includes(searchQuery.toLowerCase()) || p.employee_code.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesDept = !deptFilter || p.department === deptFilter;
    const matchesRole = !roleFilter || (p.role || "").toLowerCase() === roleFilter.toLowerCase();
    const matchesStatus = !statusFilter || (p.admin_score ? "reviewed" : "pending") === statusFilter;
    return matchesSearch && matchesDept && matchesRole && matchesStatus;
  });

  const departments = Array.from(new Set(participants.map((p: any) => p.department))).sort();

  const [editing, setEditing] = useState<Record<string, { score: number | null; advice: string; promotion: "promote" | "keep_current" | "needs_coaching"; promotedRole: string; promotedTitle: string; award: string } | undefined>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  // Paginated view
  const endIndex = pageSize === "all" ? filteredParticipants.length : page * pageSize;
  const startIndex = pageSize === "all" ? 0 : (page - 1) * pageSize;
  const paginatedParticipants = filteredParticipants.slice(startIndex, endIndex);

  async function submitAdminReview(p: Participant) {
    const values = editing[p.id];
    if (!values) return;

    setSaving((prev) => ({ ...prev, [p.id]: true }));
    try {
      await postJson({
        action: "submit-admin-review",
        participant_id: p.id,
        admin_score: values.score,
        admin_advice: values.advice,
        promotion_decision: values.promotion,
        promoted_role: values.promotion === "promote" ? (values.promotedRole || null) : null,
        promoted_title: values.promotion === "promote" ? values.promotedTitle : null,
        award: values.award,
      });
      setNotice({ tone: "success", message: `Review saved for ${p.employee_name}.` });
      setEditing((prev) => ({ ...prev, [p.id]: undefined }));
      await refreshAll();
    } catch (e: any) {
      setNotice({ tone: "error", message: e?.message || "Failed to save review." });
    } finally {
      setSaving((prev) => ({ ...prev, [p.id]: false }));
    }
  }

  async function createCycle() {
    const { name, duration, startDate, endDate, status } = newCycleForm;
    if (!name) return;
    if (!startDate || !endDate) return;

    setCreatingCycle(true);
    try {
      const res = await postJson({
        action: "create-cycle",
        name,
        starts_on: startDate,
        ends_on: endDate,
        status,
        cycle_type: duration === "custom" ? "custom" : duration === "90" ? "90_day" : "120_day",
        duration_days: duration === "custom" ? 0 : Number(duration),
      });

      const newCycleId = res?.cycle?.id ? String(res.cycle.id) : undefined;
      setNewCycleOpen(false);
      setNewCycleForm({ name: "", duration: "90", startDate: "", endDate: "", status: "Draft" });

      await refreshAll();
      await router.refresh();

      if (newCycleId) {
        setSelectedCycleId(newCycleId);
        setCycleId(newCycleId);
      }
    } catch (e: any) {
      setNotice({ tone: "error", message: e?.message || "Failed to create cycle." });
    } finally {
      setCreatingCycle(false);
    }
  }

  function startEdit(p: Participant) {
    setEditing((prev) => ({
      ...prev,
      [p.id]: {
        score: p.admin_score ?? null,
        advice: p.admin_advice || "",
        promotion: (p.promotion_decision as "promote" | "keep_current" | "needs_coaching") || "keep_current",
        promotedRole: p.promoted_role || p.role || "employee",
        promotedTitle: p.promoted_title || "",
        award: p.award || "none",
      },
    }));
  }

  function cancelEdit(pId: string) {
    setEditing((prev) => ({ ...prev, [pId]: undefined }));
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
          <div className="header-actions">
            <button
              className="button button-primary"
              type="button"
              onClick={() => setNewCycleOpen(true)}
              disabled={creatingCycle}
            >
              <Plus size={15} />
              {creatingCycle ? "Creating…" : "New Review Cycle"}
            </button>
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
            const cycleDays = cycle.starts_on && cycle.ends_on
              ? Math.round((new Date(cycle.ends_on).getTime() - new Date(cycle.starts_on).getTime()) / 86400000)
              : 0;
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
                    <div style={{ fontSize: 11, color: "#667085", marginTop: 4 }}>{cycleDays}-day cycle · {cycle.status}</div>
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

      {/* Direct scoring table under selected cycle */}
      {activeCycle && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-toolbar">
            <div>
              <h3>Work Scoring — {activeCycle.name}</h3>
              <p>Score Employees, HR, and Managers (0–100). Promotions and awards update employee records immediately.</p>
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
            <div className="filter-group page-size">
              <label className="filter-label">Page size</label>
              <select value={pageSize} onChange={(e) => {
                setPageSize(e.target.value as 25 | 50 | "all");
                setPage(1);
              }}>
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
                <option value="all">All ({filteredParticipants.length})</option>
              </select>
            </div>
          </div>

          <div className="table-wrap" style={{ padding: "0 20px 20px" }}>
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Score (0–100)</th>
                  <th>Advice</th>
                  <th>Promotion / Award</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {paginatedParticipants.length ? paginatedParticipants.map((p: any) => {
                  const edit = editing[p.id];
                  return (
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
                      <td data-label="Score">
                        {edit ? (
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="1"
                            value={edit.score ?? ""}
                            onChange={(e) => {
                              setEditing((prev) => ({ ...prev, [p.id]: { ...prev[p.id]!, score: e.target.value ? Number(e.target.value) : null } }));
                            }}
                            className="score-input"
                          />
                        ) : (
                          p.admin_score != null ? (
                            <span style={{ fontWeight: 600 }}>{p.admin_score}</span>
                          ) : (
                            <span style={{ color: "#9aa7b0" }}>Not scored</span>
                          )
                        )}
                      </td>
                      <td data-label="Advice">
                        {edit ? (
                          <input
                            type="text"
                            value={edit.advice}
                            onChange={(e) => {
                              setEditing((prev) => ({ ...prev, [p.id]: { ...prev[p.id]!, advice: e.target.value } }));
                            }}
                            placeholder="Short advice…"
                            className="note-input"
                          />
                        ) : (
                          p.admin_advice ? (
                            <span style={{ fontSize: 11, color: "#17324d", maxWidth: 220, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.admin_advice}</span>
                          ) : (
                            <span style={{ color: "#9aa7b0", fontSize: 11 }}>No advice</span>
                          )
                        )}
                      </td>
                      <td data-label="Promotion / Award">
                        {edit ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <select
                              value={edit.promotion}
                              onChange={(e) => {
                                const val = e.target.value as "promote" | "keep_current" | "needs_coaching";
                                setEditing((prev) => {
                                  const cur = prev[p.id]!;
                                  return {
                                    ...prev,
                                    [p.id]: {
                                      ...cur,
                                      promotion: val,
                                      promotedTitle: val === "promote" ? cur.promotedTitle : "",
                                    },
                                  };
                                });
                              }}
                              className="promotion-select"
                            >
                              <option value="keep_current">Keep Current</option>
                              <option value="promote">Promote</option>
                              <option value="needs_coaching">Needs Coaching</option>
                            </select>
                            {edit.promotion === "promote" && (
                              <>
                                <select
                                  value={edit.promotedRole}
                                  onChange={(e) => {
                                    setEditing((prev) => ({ ...prev, [p.id]: { ...prev[p.id]!, promotedRole: e.target.value } }));
                                  }}
                                  className="promotion-select"
                                  aria-label="Promoted role"
                                >
                                  <option value="employee">Employee</option>
                                  <option value="manager">Manager</option>
                                  <option value="hr">HR</option>
                                  <option value="admin">Admin</option>
                                </select>
                                <input
                                  type="text"
                                  value={edit.promotedTitle}
                                  onChange={(e) => {
                                    setEditing((prev) => ({ ...prev, [p.id]: { ...prev[p.id]!, promotedTitle: e.target.value } }));
                                  }}
                                  placeholder="New title"
                                  className="title-input"
                                />
                              </>
                            )}
                            <select
                              value={edit.award}
                              onChange={(e) => {
                                const val = e.target.value as "none" | "employee_of_the_month" | "employee_of_the_year" | "manager_of_the_month" | "manager_of_the_year";
                                setEditing((prev) => {
                                  const cur = prev[p.id]!;
                                  return { ...prev, [p.id]: { ...cur, award: val } };
                                });
                              }}
                              className="award-select"
                            >
                              <option value="none">None</option>
                              <option value="employee_of_the_month">Employee of the Month</option>
                              <option value="employee_of_the_year">Employee of the Year</option>
                              <option value="manager_of_the_month">Manager of the Month</option>
                              <option value="manager_of_the_year">Manager of the Year</option>
                            </select>
                          </div>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                            {p.promotion_decision && p.promotion_decision !== "keep_current" ? (
                              <span style={{ color: "#17324d" }}>{formatPromotionDecision(p.promotion_decision) + (p.promoted_role ? ` → ${p.promoted_role}` : "")}</span>
                            ) : (
                              <span style={{ color: "#9aa7b0" }}>—</span>
                            )}
                            {p.award && p.award !== "none" ? (
                              <span style={{ color: "#17324d", marginTop: 2 }}>{formatAward(p.award)}</span>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td data-label="Action">
                        {edit ? (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              className="button button-primary button-sm"
                              type="button"
                              disabled={saving[p.id] || edit.score == null || !edit.advice}
                              onClick={() => submitAdminReview(p)}
                            >
                              {saving[p.id] ? "Saving…" : "Save"}
                            </button>
                            <button
                              className="button button-outline button-sm"
                              type="button"
                              disabled={saving[p.id]}
                              onClick={() => cancelEdit(p.id)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            className="button button-outline button-sm"
                            type="button"
                            onClick={() => startEdit(p)}
                          >
                            Score
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                }) : (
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

      {/* Create Cycle Modal */}
      {newCycleOpen && (
        <div className="confirm-backdrop" onClick={() => setNewCycleOpen(false)}>
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-cycle-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="panel-toolbar">
              <div>
                <h2 id="create-cycle-title">New Review Cycle</h2>
                <p>Create a review cycle and start scoring employees right away.</p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                onClick={() => setNewCycleOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form className="data-form" onSubmit={(e) => {
              e.preventDefault();
              createCycle();
            }}>
              <label className="field field-wide">
                <span>Cycle Name</span>
                <input
                  type="text"
                  value={newCycleForm.name}
                  onChange={(e) => setNewCycleForm({ ...newCycleForm, name: e.target.value })}
                  placeholder="e.g. FY2026 Q4 Review Cycle"
                  required
                />
              </label>
              <label className="field field-wide">
                <span>Duration</span>
                <select
                  value={newCycleForm.duration}
                  onChange={(e) => {
                    const val = e.target.value as "90" | "120" | "custom";
                    const form: { name: string; duration: "90" | "120" | "custom"; startDate: string; endDate: string; status: "Draft" | "Active" } = { ...newCycleForm, duration: val };
                    if (val !== "custom" && newCycleForm.startDate) {
                      const d = new Date(newCycleForm.startDate);
                      d.setDate(d.getDate() + (val === "90" ? 90 : 120));
                      form.endDate = d.toISOString().slice(0, 10);
                    }
                    setNewCycleForm(form);
                  }}
                >
                  <option value="90">90 days</option>
                  <option value="120">120 days</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              <label className="field field-wide">
                <span>Start Date</span>
                <input
                  type="date"
                  value={newCycleForm.startDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    const form: { name: string; duration: "90" | "120" | "custom"; startDate: string; endDate: string; status: "Draft" | "Active" } = { ...newCycleForm, startDate: val };
                    if (newCycleForm.duration !== "custom" && val) {
                      const d = new Date(val);
                      d.setDate(d.getDate() + (newCycleForm.duration === "90" ? 90 : 120));
                      form.endDate = d.toISOString().slice(0, 10);
                    }
                    setNewCycleForm(form);
                  }}
                  required
                />
              </label>
              <label className="field field-wide">
                <span>End Date</span>
                <input
                  type="date"
                  value={newCycleForm.endDate}
                  onChange={(e) => setNewCycleForm({ ...newCycleForm, endDate: e.target.value })}
                  required
                  disabled={newCycleForm.duration !== "custom"}
                />
              </label>
              <label className="field field-wide">
                <span>Status</span>
                <select
                  value={newCycleForm.status}
                  onChange={(e) => setNewCycleForm({ ...newCycleForm, status: e.target.value as "Draft" | "Active" })}
                >
                  <option value="Draft">Draft</option>
                  <option value="Active">Active</option>
                </select>
              </label>
              <div className="form-actions">
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={creatingCycle || !newCycleForm.name || !newCycleForm.startDate || !newCycleForm.endDate}
                >
                  {creatingCycle ? "Creating…" : "Create Cycle"}
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => setNewCycleOpen(false)}
                  disabled={creatingCycle}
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