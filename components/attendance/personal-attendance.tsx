"use client";

import { useMemo, useState, type FormEvent } from "react";
import useSWR from "swr";
import { CalendarCheck2, Clock3, Coffee, PlaneTakeoff, RefreshCw, Send, Loader2 } from "lucide-react";
import { FaceCheckIn } from "@/components/attendance/face-check-in";
import {
  LEAVE_TYPES,
  type AttendanceRecord,
  type LeaveStatus,
  type LeaveType,
  type MyAttendancePayload,
} from "@/lib/attendance/types";
import { formatDateLabel, isWeekend, parseDateOnly, percent } from "@/lib/attendance/time";

type Notice = { tone: "success" | "error"; text: string } | null;
type Tab = "attendance" | "leave";

async function loadMyAttendance(url: string): Promise<MyAttendancePayload> {
  const response = await fetch(url, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "We couldn't load your attendance.");
  }
  return payload as MyAttendancePayload;
}

function countWorkingDays(start: string, end: string): number {
  const from = parseDateOnly(start);
  const to = parseDateOnly(end);
  if (!from || !to || to < from) return 0;
  let days = 0;
  const cursor = new Date(from);
  while (cursor <= to && days <= 366) {
    const key = cursor.toISOString().slice(0, 10);
    if (!isWeekend(key)) days += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function statusClass(status: LeaveStatus): string {
  if (status === "Approved") return "status-active";
  if (status === "Pending") return "status-pending";
  return "status-muted";
}

export function PersonalAttendance({
  employeeName,
  employeeCode,
}: {
  employeeName: string;
  employeeCode: string | null;
}) {
  const [month, setMonth] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("attendance");
  const [form, setForm] = useState({
    leaveType: "Annual" as LeaveType,
    startDate: "",
    endDate: "",
    reason: "",
  });

  const key = month
    ? `/api/attendance/my-records?month=${encodeURIComponent(month)}`
    : "/api/attendance/my-records";
  const { data, error, isLoading, mutate } = useSWR<MyAttendancePayload>(key, loadMyAttendance, {
    keepPreviousData: true,
    revalidateOnFocus: true,
  });

  const activeMonth = month ?? data?.month ?? "";
  const records = data?.records ?? [];
  const leaves = data?.leaves ?? [];
  const todayRecord = data?.todayRecord ?? null;
  const workDate = data?.workDate ?? "";
  const summary = data?.summary ?? { present: 0, late: 0, absent: 0, onLeave: 0, rate: 0 };
  const balances = data?.balances ?? [];

  const startDate = form.startDate || workDate;
  const endDate = form.endDate || startDate;

  const requestedDays = useMemo(
    () => countWorkingDays(startDate, endDate),
    [startDate, endDate]
  );

  const firstName = employeeName.split(" ")[0] || "there";
  const rate = summary.rate;

  const handleSession = (record: AttendanceRecord) => {
    setNotice({
      tone: "success",
      text: record.checkOutAt
        ? `Checked out at ${record.checkOutTime}. Working hours: ${record.workingHours ?? 0}h.`
        : `Checked in at ${record.checkInTime} · ${record.status}. Your calendar is up to date.`,
    });
    void mutate();
  };

  async function submitLeave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setNotice(null);

    if (requestedDays === 0) {
      setNotice({ tone: "error", text: "Pick a range with at least one working day (Mon–Fri)." });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/leaves/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leaveType: form.leaveType,
          startDate,
          endDate,
          reason: form.reason,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "We couldn't submit that request.");

      setNotice({
        tone: "success",
        text: `Request sent for ${requestedDays} ${requestedDays === 1 ? "day" : "days"}. An administrator will review it.`,
      });
      setForm((current) => ({ ...current, startDate: "", endDate: "", reason: "" }));
      await mutate();
    } catch (submitError) {
      setNotice({
        tone: "error",
        text:
          submitError instanceof Error
            ? submitError.message
            : "We couldn't submit that request. Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (error && !data) {
    return (
      <div className="data-error" role="alert">
        <strong>Your attendance couldn&apos;t load.</strong>
        <span>{error instanceof Error ? error.message : "Check your connection and try again."}</span>
        <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <>
      <section className="page-heading attendance-heading">
        <div>
          <p className="eyebrow">ATTENDANCE &amp; LEAVE</p>
          <h1>Good to see you, {firstName}.</h1>
          <p>
            Sign in to work, track your hours, and manage leave requests.
            {data && (
              <span className="heading-meta">
                {" "}
                Office time {data.timezone} · late after {data.lateAfter}.
              </span>
            )}
          </p>
        </div>
        <div className="heading-actions">
          {employeeCode && <span className="employee-chip">{employeeCode}</span>}
          <button
            className="button button-outline button-sm"
            type="button"
            onClick={() => mutate()}
            disabled={isLoading}
          >
            <RefreshCw size={15} className={isLoading ? "spin" : undefined} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </section>

      {notice && (
        <div
          className={`inline-notice ${notice.tone === "success" ? "inline-notice-success" : "inline-notice-error"}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.tone === "success" ? <CalendarCheck2 size={16} /> : <Coffee size={16} />}
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      {isLoading && !data ? (
        <div className="loading-panel" role="status">
          Loading your attendance…
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="metric-grid attendance-metrics" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginBottom: 20 }}>
            <article className={`metric-card metric-teal`}>
              <div className="metric-top">
                <span>Present</span>
                <span className="metric-icon"><CalendarCheck2 size={16} /></span>
              </div>
              <div className="metric-value-row">
                <strong>{summary.present}</strong>
              </div>
              <p>Verified check-ins this month</p>
            </article>
            <article className={`metric-card metric-amber`}>
              <div className="metric-top">
                <span>Late / Absent</span>
                <span className="metric-icon"><Clock3 size={16} /></span>
              </div>
              <div className="metric-value-row">
                <strong>{summary.late + summary.absent}</strong>
              </div>
              <p>Working days without a check-in</p>
            </article>
            <article className={`metric-card metric-teal`}>
              <div className="metric-top">
                <span>Leave Balance</span>
                <span className="metric-icon"><PlaneTakeoff size={16} /></span>
              </div>
              <div className="metric-value-row">
                <strong>{balances.reduce((acc, b) => acc + Math.max(0, b.remaining), 0)}</strong>
              </div>
              <p>Days available across leave types</p>
            </article>
          </div>

          {/* Sign In / Sign Out + Tabs */}
          <div className="attendance-employee">
            <div className="employee-signin">
              <FaceCheckIn
                todayRecord={todayRecord}
                shiftStart="09:00"
                shiftEnd="17:00"
                graceMinutes={15}
                onCheckedIn={handleSession}
                onCheckedOut={handleSession}
              />
            </div>

            <div className="employee-tabs">
              <button
                className={`emp-tab ${activeTab === "attendance" ? "emp-tab-active" : ""}`}
                onClick={() => setActiveTab("attendance")}
              >
                <CalendarCheck2 size={15} aria-hidden="true" />
                My Attendance
              </button>
              <button
                className={`emp-tab ${activeTab === "leave" ? "emp-tab-active" : ""}`}
                onClick={() => setActiveTab("leave")}
              >
                <Coffee size={15} aria-hidden="true" />
                Leave Requests
              </button>
            </div>

            {activeTab === "attendance" && (
              <section className="panel emp-attendance-panel">
                <div className="panel-toolbar">
                  <div>
                    <p className="eyebrow">MY ATTENDANCE</p>
                    <h2>Check-in history</h2>
                    <p>{records.length} {records.length === 1 ? "record" : "records"} this month</p>
                  </div>
                </div>
                {records.length === 0 ? (
                  <div className="empty-state" style={{ textAlign: "left", padding: 20 }}>
                    <h3>No check-ins yet</h3>
                    <p>Sign in above to record your attendance for today.</p>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Time</th>
                          <th>Status</th>
                          <th>Method</th>
                        </tr>
                      </thead>
                      <tbody>
                        {records.map((r) => (
                          <tr key={`${r.workDate}-${r.checkInTime}`}>
                            <td data-label="Date">{formatDateLabel(r.workDate)}</td>
                            <td data-label="Time">{r.checkInTime}</td>
                            <td data-label="Status">
                              <span className={`status-pill ${r.status === "Late" ? "status-pending" : "status-active"}`}>
                                <i />{r.status}
                              </span>
                            </td>
                            <td data-label="Method">{r.verificationMethod ?? "face-cam"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {activeTab === "leave" && (
              <>
                <section className="panel leave-form-panel">
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">REQUEST TIME OFF</p>
                      <h2>Apply for leave</h2>
                      <p>Weekends are skipped. An administrator reviews every request.</p>
                    </div>
                  </div>

                  <form className="data-form leave-form" onSubmit={submitLeave}>
                    <label className="field">
                      <span>Leave type</span>
                      <select
                        value={form.leaveType}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            leaveType: event.target.value as LeaveType,
                          }))
                        }
                      >
                        {LEAVE_TYPES.map((type) => (
                          <option key={type} value={type}>{type}</option>
                        ))}
                      </select>
                    </label>

                    <div className="leave-days-chip" aria-live="polite">
                      <strong>{requestedDays}</strong>
                      <span>{requestedDays === 1 ? "working day" : "working days"}</span>
                    </div>

                    <label className="field">
                      <span>From</span>
                      <input
                        type="date"
                        value={startDate}
                        min={workDate}
                        required
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            startDate: event.target.value,
                            endDate: endDate < event.target.value ? event.target.value : endDate,
                          }))
                        }
                      />
                    </label>

                    <label className="field">
                      <span>To</span>
                      <input
                        type="date"
                        value={endDate}
                        min={startDate || workDate}
                        required
                        onChange={(event) =>
                          setForm((current) => ({ ...current, endDate: event.target.value }))
                        }
                      />
                    </label>

                    <label className="field field-wide">
                      <span>Reason</span>
                      <textarea
                        value={form.reason}
                        required
                        minLength={5}
                        maxLength={500}
                        rows={3}
                        placeholder="Share a short reason so your administrator can review it."
                        onChange={(event) =>
                          setForm((current) => ({ ...current, reason: event.target.value }))
                        }
                      />
                    </label>

                    <div className="form-actions">
                      <button
                        className="button button-primary"
                        type="submit"
                        disabled={submitting || requestedDays === 0}
                      >
                        {submitting ? (
                          <Loader2 size={16} className="spin" aria-hidden="true" />
                        ) : (
                          <Send size={16} aria-hidden="true" />
                        )}
                        {submitting ? "Submitting…" : "Submit request"}
                      </button>
                    </div>
                  </form>
                </section>

                <section className="panel leave-history-panel">
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">YOUR REQUESTS</p>
                      <h2>Leave history</h2>
                      <p>{leaves.length} {leaves.length === 1 ? "request" : "requests"} on record</p>
                    </div>
                  </div>

                  {leaves.length === 0 ? (
                    <div className="empty-state">
                      <h3>No leave requests yet</h3>
                      <p>Your applications and their review status will appear here.</p>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Type</th>
                            <th>Dates</th>
                            <th>Days</th>
                            <th>Status</th>
                            <th>Reviewed by</th>
                          </tr>
                        </thead>
                        <tbody>
                          {leaves.map((leave) => (
                            <tr key={leave.id}>
                              <td data-label="Type">
                                <strong className="leave-type">{leave.leaveType}</strong>
                              </td>
                              <td data-label="Dates">
                                {formatDateLabel(leave.startDate)} – {formatDateLabel(leave.endDate)}
                              </td>
                              <td data-label="Days">{leave.days}</td>
                              <td data-label="Status">
                                <span className={`status-pill ${statusClass(leave.status)}`}>
                                  <i />
                                  {leave.status}
                                </span>
                              </td>
                              <td data-label="Reviewed by">
                                {leave.reviewedByName ?? (leave.status === "Pending" ? "Awaiting review" : "—")}
                                {leave.reviewerNote && (
                                  <small className="review-note">“{leave.reviewerNote}”</small>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}