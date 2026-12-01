"use client";

import { useMemo, useState, type FormEvent } from "react";
import useSWR from "swr";
import {
  CalendarCheck2,
  CalendarPlus,
  CircleAlert,
  Clock3,
  Coffee,
  Loader2,
  PlaneTakeoff,
  RefreshCw,
  Send,
  SunMedium,
  TrendingUp,
} from "lucide-react";
import { FaceCheckIn } from "@/components/attendance/face-check-in";
import { AttendanceCalendar } from "@/components/attendance/attendance-calendar";
import {
  LEAVE_TYPES,
  type AttendanceRecord,
  type LeaveStatus,
  type LeaveType,
  type MyAttendancePayload,
} from "@/lib/attendance/types";
import { formatDateLabel, isWeekend, parseDateOnly, percent } from "@/lib/attendance/time";

type Notice = { tone: "success" | "error"; text: string } | null;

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

  // Derive the visible dates instead of syncing them in an effect: an untouched
  // form always points at the office "today" returned by the server.
  const startDate = form.startDate || workDate;
  const endDate = form.endDate || startDate;

  const requestedDays = useMemo(
    () => countWorkingDays(startDate, endDate),
    [startDate, endDate]
  );

  const firstName = employeeName.split(" ")[0] || "there";
  const rate = data?.summary.rate ?? 0;

  const handleCheckedIn = (record: AttendanceRecord) => {
    setNotice({
      tone: "success",
      text: `Checked in at ${record.checkInTime} · ${record.status}. Your calendar is up to date.`,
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
        text: `Request sent for ${requestedDays} ${
          requestedDays === 1 ? "day" : "days"
        }. An administrator will review it.`,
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
            Check in with the face camera, plan leave, and keep your month in view.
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
          {notice.tone === "success" ? <CalendarCheck2 size={16} /> : <CircleAlert size={16} />}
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
          <div className="attendance-top">
            <FaceCheckIn
              todayRecord={todayRecord}
              lateAfter={data?.lateAfter ?? "09:15"}
              onCheckedIn={handleCheckedIn}
            />

            <div className="attendance-side">
              <section className="panel today-card" aria-labelledby="today-title">
                <div className="panel-toolbar">
                  <div>
                    <p className="eyebrow">TODAY</p>
                    <h2 id="today-title">{formatDateLabel(workDate)}</h2>
                  </div>
                  <span className="panel-icon">
                    <SunMedium size={19} aria-hidden="true" />
                  </span>
                </div>
                <div className="today-body">
                  <div className="today-status">
                    <span
                      className={`status-pill ${
                        todayRecord
                          ? todayRecord.status === "Late"
                            ? "status-pending"
                            : "status-active"
                          : "status-muted"
                      }`}
                    >
                      <i />
                      {todayRecord ? todayRecord.status : "Not marked yet"}
                    </span>
                    {todayRecord && (
                      <strong>
                        <Clock3 size={14} aria-hidden="true" /> {todayRecord.checkInTime}
                      </strong>
                    )}
                  </div>
                  <div className="today-stats">
                    <div>
                      <span>Month rate</span>
                      <strong>{rate}%</strong>
                    </div>
                    <div>
                      <span>Present</span>
                      <strong>{data?.summary.present ?? 0}</strong>
                    </div>
                    <div>
                      <span>Late</span>
                      <strong>{data?.summary.late ?? 0}</strong>
                    </div>
                    <div>
                      <span>Leave</span>
                      <strong>{data?.summary.onLeave ?? 0}</strong>
                    </div>
                  </div>
                </div>
              </section>

              <section className="panel balances-card" aria-labelledby="balances-title">
                <div className="panel-toolbar">
                  <div>
                    <p className="eyebrow">LEAVE BALANCE</p>
                    <h2 id="balances-title">Days you can still use</h2>
                  </div>
                  <span className="panel-icon">
                    <PlaneTakeoff size={19} aria-hidden="true" />
                  </span>
                </div>
                <div className="balances-list">
                  {(data?.balances ?? []).map((balance) => {
                    const used = balance.approved + balance.pending;
                    const ratio = balance.allowance ? percent(used, balance.allowance) : 0;
                    return (
                      <div className="balance-row" key={balance.leaveType}>
                        <div className="balance-top">
                          <span>{balance.leaveType}</span>
                          <strong>
                            {balance.allowance === 0 ? "Unlimited" : `${balance.remaining} left`}
                          </strong>
                        </div>
                        <div className="balance-meter" aria-hidden="true">
                          <span style={{ width: `${Math.min(100, ratio)}%` }} />
                        </div>
                        <small>
                          {balance.approved} approved
                          {balance.pending > 0 ? ` · ${balance.pending} pending` : ""}
                        </small>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>

          <div className="metric-grid attendance-metrics">
            <MetricCard
              label="Present"
              value={data?.summary.present ?? 0}
              foot="Verified check-ins this month"
              icon={<CalendarCheck2 size={18} />}
              accent="teal"
            />
            <MetricCard
              label="Late"
              value={data?.summary.late ?? 0}
              foot={`After ${data?.lateAfter ?? "09:15"} office time`}
              icon={<Clock3 size={18} />}
              accent="amber"
            />
            <MetricCard
              label="Absent"
              value={data?.summary.absent ?? 0}
              foot="Working days without a check-in"
              icon={<CircleAlert size={18} />}
              accent="rose"
            />
            <MetricCard
              label="Attendance rate"
              value={`${rate}%`}
              foot={`${data?.summary.onLeave ?? 0} on approved leave`}
              icon={<TrendingUp size={18} />}
              accent="navy"
            />
          </div>

          {activeMonth && (
            <AttendanceCalendar
              month={activeMonth}
              today={workDate}
              records={records}
              leaves={leaves}
              onMonthChange={setMonth}
              isLoading={isLoading}
            />
          )}

          <div className="attendance-bottom">
            <section className="panel leave-form-panel" aria-labelledby="leave-form-title">
              <div className="panel-toolbar">
                <div>
                  <p className="eyebrow">REQUEST TIME OFF</p>
                  <h2 id="leave-form-title">Apply for leave</h2>
                  <p>Weekends are skipped. An administrator reviews every request.</p>
                </div>
                <span className="panel-icon">
                  <CalendarPlus size={19} aria-hidden="true" />
                </span>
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
                      <option key={type} value={type}>
                        {type}
                      </option>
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

            <section className="panel leave-history-panel" aria-labelledby="leave-history-title">
              <div className="panel-toolbar">
                <div>
                  <p className="eyebrow">YOUR REQUESTS</p>
                  <h2 id="leave-history-title">Leave history</h2>
                  <p>
                    {leaves.length} {leaves.length === 1 ? "request" : "requests"} on record
                  </p>
                </div>
                <span className="panel-icon">
                  <Coffee size={19} aria-hidden="true" />
                </span>
              </div>

              {leaves.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-state-icon">
                    <Coffee size={19} />
                  </span>
                  <h3>No leave requests yet</h3>
                  <p>Your applications and their review status will appear here.</p>
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>TYPE</th>
                        <th>DATES</th>
                        <th>DAYS</th>
                        <th>STATUS</th>
                        <th>REVIEWED BY</th>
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
          </div>
        </>
      )}
    </>
  );
}

function MetricCard({
  label,
  value,
  foot,
  icon,
  accent,
}: {
  label: string;
  value: number | string;
  foot: string;
  icon: React.ReactNode;
  accent: "teal" | "amber" | "rose" | "navy";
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
