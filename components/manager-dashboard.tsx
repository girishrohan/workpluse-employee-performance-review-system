"use client";

import Link from "next/link";
import useSWR from "swr";
import {
  Activity,
  ArrowRight,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Clock3,
  RefreshCw,
  Users,
} from "lucide-react";
import type { ManagerDashboardPayload, ManagerRoleCounts } from "@/lib/manager/types";

async function loadSummary(): Promise<ManagerDashboardPayload> {
  const response = await fetch("/api/manager/summary", { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "We couldn't load your department overview.");
  }
  return payload as ManagerDashboardPayload;
}

const DATE_FORMATTER = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const raw = String(value).trim();
  if (!raw) return "—";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T12:00:00Z`)
    : new Date(raw);
  return Number.isNaN(date.getTime()) ? "—" : DATE_FORMATTER.format(date);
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

const ROLE_ORDER: Array<{ key: keyof ManagerRoleCounts; label: string }> = [
  { key: "manager", label: "Managers" },
  { key: "employee", label: "Employees" },
  { key: "hr", label: "HR partners" },
  { key: "admin", label: "Administrators" },
];

function ManagerMetric({
  label,
  value,
  foot,
  icon,
  accent,
}: {
  label: string;
  value: string;
  foot: string;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <article className={`metric-card metric-${accent}`}>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon">{icon}</span>
      </div>
      <div className="metric-value-row">
        <strong>{value}</strong>
      </div>
      <p>{foot}</p>
    </article>
  );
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
  const leave = data.leave;

  const cycleTotal = performance.activeCycle
    ? headcount.active
    : 0;
  const reviewedForCycle = performance.activeCycle
    ? Math.max(0, cycleTotal - performance.pendingReviews)
    : 0;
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
          <section className="metric-grid" aria-label="Department metrics">
            <ManagerMetric
              label="Department headcount"
              value={String(headcount.total)}
              foot={`${headcount.active} active · ${headcount.onLeave} on leave · ${headcount.inactive} inactive`}
              icon={<Users size={18} />}
              accent="teal"
            />
            <ManagerMetric
              label="Average performance"
              value={performance.averageScore === null ? "—" : String(performance.averageScore)}
              foot={
                performance.averageScore === null
                  ? "No reviews recorded for this department"
                  : `${performance.reviewCount} reviews · ${performance.reviewedEmployees} people reviewed`
              }
              icon={<Activity size={18} />}
              accent="navy"
            />
            <ManagerMetric
              label="Attendance today"
              value={`${attendance.rate}%`}
              foot={`${attendance.present + attendance.late} of ${attendance.total} checked in · ${attendance.absent} not marked`}
              icon={<Clock3 size={18} />}
              accent="amber"
            />
            <ManagerMetric
              label="Reviews to complete"
              value={String(performance.pendingReviews)}
              foot={
                performance.activeCycle
                  ? `${performance.activeCycle.name} · ${reviewedForCycle}/${cycleTotal} complete`
                  : "No active review cycle"
              }
              icon={<ClipboardCheck size={18} />}
              accent="plum"
            />
          </section>

          <div className="dashboard-grid">
            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Headcount by role</h2>
                  <p>How your department is composed</p>
                </div>
                <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
              <div className="manager-breakdown">
                {ROLE_ORDER.map((role) => {
                  const count = headcount.byRole[role.key] ?? 0;
                  const percent = headcount.total ? Math.round((count / headcount.total) * 100) : 0;
                  return (
                    <div className="manager-breakdown-row" key={role.key}>
                      <span className="manager-breakdown-label">{role.label}</span>
                      <span className="manager-breakdown-bar" aria-hidden="true">
                        <span style={{ width: `${percent}%` }} />
                      </span>
                      <strong>{count}</strong>
                    </div>
                  );
                })}
              </div>
              <div className="manager-chip-row">
                <span className="status-pill status-active"><i />{headcount.active} active</span>
                <span className="status-pill status-pending"><i />{headcount.onLeave} on leave</span>
                <span className="status-pill status-muted"><i />{headcount.inactive} inactive</span>
              </div>
            </section>

            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Attendance today</h2>
                  <p>{formatDate(attendance.date)} · {data.timezone}</p>
                </div>
                <Link className="text-link" href="/attendance">My attendance <ArrowRight size={15} /></Link>
              </div>
              <div className="manager-stat-grid">
                <div className="manager-stat"><span>Present</span><strong>{attendance.present}</strong></div>
                <div className="manager-stat"><span>Late</span><strong>{attendance.late}</strong></div>
                <div className="manager-stat"><span>On leave</span><strong>{attendance.onLeave}</strong></div>
                <div className="manager-stat"><span>Not marked</span><strong>{attendance.absent}</strong></div>
              </div>
              <p className="manager-note">
                {attendance.monthRecords} check-ins this month
                <span> · </span>
                {attendance.monthPresent + attendance.monthLate
                  ? `${Math.round(((attendance.monthPresent + attendance.monthLate) / attendance.monthRecords) * 100)}% on time or present`
                  : "No monthly check-ins yet"}
              </p>
            </section>

            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Review progress</h2>
                  <p>{performance.activeCycle ? performance.activeCycle.name : "No active cycle"}</p>
                </div>
                <span className="panel-icon"><CalendarDays size={19} /></span>
              </div>
              {performance.activeCycle ? (
                <div className="manager-progress">
                  <div className="manager-progress-head">
                    <span>{reviewedForCycle} of {cycleTotal} active team members reviewed</span>
                    <strong>{cyclePercent}%</strong>
                  </div>
                  <div className="manager-progress-track" aria-hidden="true">
                    <span style={{ width: `${cyclePercent}%` }} />
                  </div>
                  {data.pendingReviewList.length ? (
                    <ul className="manager-pending-list">
                      {data.pendingReviewList.slice(0, 5).map((person) => (
                        <li key={person.employeeId}>
                          <span className="person-avatar">{initials(person.employeeName)}</span>
                          <span>
                            <strong>{person.employeeName}</strong>
                            <small>{person.employeeCode} · {person.jobTitle || "Team member"}</small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="manager-note">Every active team member has a review in this cycle.</p>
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

            <section className="panel dashboard-panel">
              <div className="panel-toolbar">
                <div>
                  <h2>Recent feedback</h2>
                  <p>Latest reviews for your department</p>
                </div>
                <Link className="text-link" href="/assessments">View history <ArrowRight size={15} /></Link>
              </div>
              {data.recentReviews.length ? (
                <div className="feedback-list">
                  {data.recentReviews.map((review) => (
                    <div className="feedback-item" key={review.id}>
                      <span className="person-avatar">{initials(review.employeeName)}</span>
                      <div className="feedback-copy">
                        <strong>{review.employeeName}</strong>
                        <span>{review.cycleName ?? "Review cycle"} · {formatDate(review.createdAt)}</span>
                      </div>
                      <span className={`score-chip ${scoreTone(review.score)}`}>{Math.round(review.score)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state manager-empty">
                  <span className="empty-state-icon"><ClipboardCheck size={19} /></span>
                  <h3>No feedback yet</h3>
                  <p>Reviews recorded for your department will appear here.</p>
                </div>
              )}
            </section>
          </div>

          <section className="panel manager-roster-panel">
            <div className="panel-toolbar">
              <div>
                <h2>Department roster</h2>
                <p>{data.roster.length} {data.roster.length === 1 ? "person" : "people"} · {leave.pending} pending leave {leave.pending === 1 ? "request" : "requests"}</p>
              </div>
              <Link className="text-link" href="/employees">Open directory <ArrowRight size={15} /></Link>
            </div>
            {data.roster.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>EMPLOYEE</th>
                      <th>JOB TITLE</th>
                      <th>STATUS</th>
                      <th>CHECK-IN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.roster.map((person) => (
                      <tr key={person.employeeId}>
                        <td data-label="Employee">
                          <div className="person-cell">
                            <span className="person-avatar">{initials(person.employeeName)}</span>
                            <span>
                              <strong>{person.employeeName}</strong>
                              <small>{person.employeeCode}</small>
                            </span>
                          </div>
                        </td>
                        <td data-label="Job title">{person.jobTitle || "Team member"}</td>
                        <td data-label="Status">
                          <span className={`status-pill ${statusTone(person.status)}`}><i />{person.status}</span>
                        </td>
                        <td data-label="Check-in">{person.checkInTime ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-state-icon"><Users size={19} /></span>
                <h3>No team members yet</h3>
                <p>Employees in your department will appear here.</p>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
