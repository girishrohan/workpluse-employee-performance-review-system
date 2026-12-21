"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, Building2, CalendarDays, ClipboardCheck, Clock3, RefreshCw, Users } from "lucide-react";
import type { ManagerDashboardPayload } from "@/lib/manager/types";

async function loadSummary(): Promise<ManagerDashboardPayload> {
  const response = await fetch("/api/manager/summary", { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "We couldn't load your department overview.");
  }
  return payload as ManagerDashboardPayload;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function scoreTone(score: number | null): string {
  if (score === null) return "score-mid";
  return score >= 80 ? "score-high" : score >= 60 ? "score-mid" : "score-low";
}

function statusTone(status: string): string {
  if (status === "Present") return "status-active";
  if (status === "Late" || status === "On leave") return "status-pending";
  if (status === "On Leave") return "status-leave";
  return "status-muted";
}

export function ManagerDashboard() {
  const { data, error, isLoading, mutate } = useSWR<ManagerDashboardPayload>(
    "/api/manager/summary",
    loadSummary,
    { revalidateOnFocus: false }
  );

  if (isLoading && !data) {
    return <div className="loading-panel" role="status">Loading your department overview…</div>;
  }

  if (error && !data) {
    return (
      <div className="data-error" role="alert">
        <strong>Your department overview couldn&apos;t load.</strong>
        <span>{error instanceof Error ? error.message : "Check your connection and try again."}</span>
        <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const department = data.department;
  const headcount = data.headcount;
  const performance = data.performance;
  const attendance = data.attendance;

  const cycleTotal = performance.activeCycle ? headcount.active : 0;
  const reviewedForCycle = performance.activeCycle ? Math.max(0, cycleTotal - performance.pendingReviews) : 0;
  const cyclePercent = cycleTotal ? Math.round((reviewedForCycle / cycleTotal) * 100) : 0;

  return (
    <>
      <section className="welcome-banner manager-banner">
        <div className="welcome-copy">
          <span className="welcome-kicker"><Building2 size={14} /> DEPARTMENT OVERVIEW</span>
          <h2>{department ? `${department} at a glance.` : "Your department, in focus."}</h2>
          <p>
            {department
              ? `Headcount, performance, attendance, and review progress for ${department}. Signed in as ${data.managerName}.`
              : "Your manager account is not linked to a department yet. Ask an administrator to link your employee record."}
          </p>
          {performance.activeCycle && (
            <Link href="/assessments" className="banner-link">
              Review {performance.activeCycle.name} <ArrowRight size={15} />
            </Link>
          )}
        </div>
        <div className="welcome-art" aria-hidden="true">
          <span className="welcome-ring ring-one" />
          <span className="welcome-ring ring-two" />
          <span className="welcome-ring ring-three" />
          <div className="welcome-mark">W</div>
          <span className="welcome-spark spark-one" />
          <span className="welcome-spark spark-two" />
        </div>
      </section>

      {!department ? (
        <section className="panel">
          <div className="empty-state">
            <span className="empty-state-icon"><Building2 size={19} /></span>
            <h3>No department linked</h3>
            <p>
              A manager dashboard is scoped to the department on your employee record.
              Ask an administrator to set your role and employee code in Settings.
            </p>
          </div>
        </section>
      ) : (
        <>
          {/* Top strip: 4 minimal cards */}
          <section className="metric-grid" aria-label="Department metrics">
            <article className="metric-card metric-teal">
              <div className="metric-top">
                <span>Team Size</span>
                <span className="metric-icon"><Users size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{headcount.active}</strong></div>
              <p>Active team members</p>
            </article>
            <article className="metric-card metric-amber">
              <div className="metric-top">
                <span>Present Today</span>
                <span className="metric-icon"><Clock3 size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{attendance.present}</strong></div>
              <p>{attendance.late} late · {attendance.absent} not marked</p>
            </article>
            <article className="metric-card metric-plum">
              <div className="metric-top">
                <span>Pending Reviews</span>
                <span className="metric-icon"><ClipboardCheck size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{performance.pendingReviews}</strong></div>
              <p>{performance.activeCycle ? performance.activeCycle.name : "No active cycle"}</p>
            </article>
            <article className="metric-card metric-navy">
              <div className="metric-top">
                <span>Pending Leave</span>
                <span className="metric-icon"><CalendarDays size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{data.leave.pending}</strong></div>
              <p>Leave requests awaiting review</p>
            </article>
          </section>

          {/* Two neat sections below */}
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16 }}>
            {/* Team Activity / Pending Reviews */}
            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Team Activity</h2>
                  <p>{performance.activeCycle ? `Reviews for ${performance.activeCycle.name}` : "No active review cycle"}</p>
                </div>
                {performance.activeCycle && (
                  <Link href="/reviews" className="text-link">Open Review Hub <ArrowRight size={15} /></Link>
                )}
              </div>
              {performance.activeCycle ? (
                <div style={{ padding: "0 20px 20px" }}>
                  {data.pendingReviewList.length ? (
                    <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                      {data.pendingReviewList.slice(0, 8).map((person) => (
                        <li
                          key={person.employeeId}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            padding: "10px 12px",
                            border: "1px solid var(--line)",
                                        borderRadius: 8,
                            background: "#fff",
                          }}
                        >
                          <span className="person-avatar">{initials(person.employeeName)}</span>
                          <span style={{ display: "flex", minWidth: 0, flexDirection: "column", gap: 2 }}>
                            <strong style={{ fontSize: 11 }}>{person.employeeName}</strong>
                            <small style={{ color: "#8a99a5", fontSize: 9 }}>{person.employeeCode} · {person.jobTitle || "Team member"}</small>
                          </span>
                          <span style={{ marginLeft: "auto", fontSize: 10, color: "#6b7280" }}>Pending</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div style={{ padding: "20px", textAlign: "center", color: "#6b7280", fontSize: 12 }}>
                      Every active team member has a review in this cycle.
                    </div>
                  )}
                </div>
              ) : (
                <div className="empty-state manager-empty">
                  <span className="empty-state-icon"><CalendarDays size={19} /></span>
                  <h3>No active review cycle</h3>
                  <p>Your HR partner can open a review window when the next cycle begins.</p>
                </div>
              )}
            </section>

            {/* Quick actions */}
            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Quick Actions</h2>
                  <p>Common tasks for your team</p>
                </div>
              </div>
              <div style={{ padding: "0 20px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
                <Link
                  href="/attendance"
                  className="button button-outline button-full"
                  onClick={() => {}}
                >
                  <Clock3 size={15} aria-hidden="true" />
                  View Team Attendance
                </Link>
                <Link
                  href="/reviews"
                  className="button button-outline button-full"
                  onClick={() => {}}
                >
                  <ClipboardCheck size={15} aria-hidden="true" />
                  Open Review Hub
                </Link>
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}