"use client";

import { useState } from "react";
import useSWR from "swr";
import {
  CalendarCheck2,
  CalendarX2,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  type AdminAttendancePayload,
  type AttendanceStatus,
  type LeaveRequestRecord,
  type LeaveStatus,
} from "@/lib/attendance/types";
import { formatDateLabel } from "@/lib/attendance/time";

type Notice = { tone: "success" | "error"; text: string } | null;

const STATUS_OPTIONS: Array<{ value: "" | AttendanceStatus; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "Present", label: "Present" },
  { value: "Late", label: "Late" },
  { value: "Absent", label: "Absent" },
  { value: "On Leave", label: "On leave" },
];

const LEAVE_TABS: Array<{ value: "" | LeaveStatus; label: string }> = [
  { value: "", label: "All" },
  { value: "Pending", label: "Pending" },
  { value: "Approved", label: "Approved" },
  { value: "Rejected", label: "Rejected" },
];

async function loadSummary(url: string): Promise<AdminAttendancePayload> {
  const response = await fetch(url, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "We couldn't load the attendance tracker.");
  }
  return payload as AdminAttendancePayload;
}

function rosterTone(status: AttendanceStatus): string {
  if (status === "Present") return "status-active";
  if (status === "Late") return "status-pending";
  if (status === "On Leave") return "status-leave";
  return "status-danger";
}

function leaveTone(status: LeaveStatus): string {
  if (status === "Approved") return "status-active";
  if (status === "Pending") return "status-pending";
  if (status === "Rejected") return "status-danger";
  return "status-muted";
}

export function AdminAttendanceTracker() {
  const [date, setDate] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState<"" | AttendanceStatus>("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [leaveTab, setLeaveTab] = useState<"" | LeaveStatus>("Pending");
  const [notice, setNotice] = useState<Notice>(null);
  const [reviewing, setReviewing] = useState<LeaveRequestRecord | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);

  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (department) params.set("department", department);
  if (status) params.set("status", status);
  const key = `/api/attendance/admin-summary?${params.toString()}`;

  const { data, error, isLoading, mutate } = useSWR<AdminAttendancePayload>(key, loadSummary, {
    keepPreviousData: true,
    revalidateOnFocus: true,
  });

  const activeDate = date || data?.date || "";
  const counts = data?.counts;
  const visibleLeaves = (data?.leaves ?? []).filter((leave) =>
    leaveTab ? leave.status === leaveTab : true
  );
  const pendingCount = data?.leaveSummary.pending ?? 0;

  const PAGE_SIZE = 25;
  const searchTerm = query.trim().toLowerCase();
  const rosterRows = (data?.roster ?? []).filter((row) =>
    searchTerm
      ? row.employeeName.toLowerCase().includes(searchTerm) ||
        row.employeeCode.toLowerCase().includes(searchTerm)
      : true
  );
  const totalPages = Math.max(1, Math.ceil(rosterRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rosterRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const firstRow = rosterRows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(currentPage * PAGE_SIZE, rosterRows.length);

  // A freshly migrated or empty database is not an error: show a calm zero
  // state instead of the critical error banner.
  const hasNoRecords = Boolean(data) && (counts?.total ?? 0) === 0;
  const hasNoCheckIns =
    Boolean(data) && (counts?.total ?? 0) > 0 && (counts?.present ?? 0) === 0 && (counts?.late ?? 0) === 0;
  const zeroStateTitle = date
    ? "No attendance records recorded for this date yet"
    : "No attendance records recorded for today yet";

  async function decide(leave: LeaveRequestRecord, decision: "Approved" | "Rejected", note = "") {
    setReviewBusy(true);
    setActionId(leave.id);
    setNotice(null);
    try {
      const response = await fetch("/api/leaves/review", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaveId: leave.id, status: decision, note }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "We couldn't save that review.");

      setNotice({ tone: "success", text: payload.message ?? `Leave ${decision.toLowerCase()}.` });
      setReviewing(null);
      setReviewNote("");
      await mutate();
    } catch (reviewError) {
      setNotice({
        tone: "error",
        text:
          reviewError instanceof Error
            ? reviewError.message
            : "We couldn't save that review. Please try again.",
      });
    } finally {
      setReviewBusy(false);
      setActionId(null);
    }
  }

  if (error && !data) {
    return (
      <div className="data-error" role="alert">
        <strong>The attendance tracker couldn&apos;t load.</strong>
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
          <p className="eyebrow">ORGANIZATION ATTENDANCE</p>
          <h1>Who&apos;s in, who&apos;s away.</h1>
          <p>
            Track check-ins across every department, review leave requests, and act on
            what needs attention. Office time {data?.timezone ?? "your office timezone"} · late after{" "}
            {data?.lateAfter ?? "09:15"}.
          </p>
        </div>
        <div className="heading-actions">
          <span className="employee-chip">
            <ShieldCheck size={14} aria-hidden="true" /> Administrator
          </span>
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
          {notice.tone === "success" ? <Check size={16} /> : <CircleAlert size={16} />}
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <div className="tracker-toolbar panel" role="group" aria-label="Attendance filters">
        <label className="field tracker-field">
          <span>Date</span>
          <input
            type="date"
            value={activeDate}
            onChange={(event) => {
              setDate(event.target.value);
              setPage(1);
            }}
            aria-label="Attendance date"
          />
        </label>
        <label className="field tracker-field">
          <span>Department</span>
          <select
            value={department}
            onChange={(event) => {
              setDepartment(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All departments</option>
            {(data?.departments ?? []).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="field tracker-field">
          <span>Status</span>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as "" | AttendanceStatus);
              setPage(1);
            }}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.label} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button button-outline button-sm tracker-reset"
          type="button"
          onClick={() => {
            setDate("");
            setDepartment("");
            setStatus("");
            setQuery("");
            setPage(1);
          }}
        >
          Clear filters
        </button>
      </div>

      {isLoading && !data ? (
        <div className="loading-panel" role="status">
          Loading the organization tracker…
        </div>
      ) : (
        <>
          <div className="metric-grid attendance-metrics">
            <article className="metric-card metric-teal">
              <div className="metric-top">
                <span>Present</span>
                <span className="metric-icon"><CalendarCheck2 size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{counts?.present ?? 0}</strong></div>
              <p>{counts?.rate ?? 0}% of the active roster checked in</p>
            </article>
            <article className="metric-card metric-amber">
              <div className="metric-top">
                <span>Late</span>
                <span className="metric-icon"><Clock3 size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{counts?.late ?? 0}</strong></div>
              <p>Checked in after the office cutoff</p>
            </article>
            <article className="metric-card metric-rose">
              <div className="metric-top">
                <span>Absent</span>
                <span className="metric-icon"><CalendarX2 size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{counts?.absent ?? 0}</strong></div>
              <p>No check-in and no approved leave</p>
            </article>
            <article className="metric-card metric-navy">
              <div className="metric-top">
                <span>On leave</span>
                <span className="metric-icon"><CalendarCheck2 size={18} /></span>
              </div>
              <div className="metric-value-row"><strong>{counts?.onLeave ?? 0}</strong></div>
              <p>{pendingCount} leave {pendingCount === 1 ? "request" : "requests"} awaiting review</p>
            </article>
          </div>

          {hasNoCheckIns && (
            <div className="panel empty-state" role="status">
              <span className="empty-state-icon"><CalendarX2 size={19} /></span>
              <h3>{zeroStateTitle}</h3>
              <p>Check-ins will appear here as employees verify with the face camera. You can also pick another date to review history.</p>
            </div>
          )}

          <section className="panel tracker-roster" aria-labelledby="roster-title">
            <div className="panel-toolbar tracker-roster-head">
              <div>
                <p className="eyebrow">DAILY ROSTER</p>
                <h2 id="roster-title">{formatDateLabel(activeDate)}</h2>
                <p>
                  {counts?.total ?? 0} people in view · {counts?.notMarked ?? 0} not marked
                </p>
              </div>
              <label className="search-field tracker-search">
                <Search size={15} aria-hidden="true" />
                <span className="sr-only">Search the roster</span>
                <input
                  value={query}
                  placeholder="Search name or ID"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
            </div>

            {rosterRows.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon"><CalendarX2 size={19} /></span>
                <h3>{hasNoRecords ? zeroStateTitle : "No one matches these filters"}</h3>
                <p>
                  {hasNoRecords
                    ? "Check-ins will appear here as employees verify with the face camera. You can also pick another date to review history."
                    : "Try another date, department, status, name or employee ID."}
                </p>
              </div>
            ) : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>EMPLOYEE</th>
                        <th>DEPARTMENT</th>
                        <th>STATUS</th>
                        <th>CHECK-IN</th>
                        <th>VERIFIED BY</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((row) => (
                        <tr key={`${row.employeeId}-${row.employeeName}`}>
                          <td data-label="Employee">
                            <div className="person-cell">
                              <span className="person-avatar">
                                {row.employeeName
                                  .split(" ")
                                  .map((part) => part[0])
                                  .slice(0, 2)
                                  .join("")
                                  .toUpperCase()}
                              </span>
                              <span>
                                <strong>{row.employeeName}</strong>
                                <small>{row.employeeCode}</small>
                              </span>
                            </div>
                          </td>
                          <td data-label="Department">{row.department}</td>
                          <td data-label="Status">
                            <span className={`status-pill ${rosterTone(row.status)}`}>
                              <i />
                              {row.status}
                            </span>
                            {row.leaveType && <small className="review-note">{row.leaveType} leave</small>}
                          </td>
                          <td data-label="Check-in">{row.checkInTime ?? "—"}</td>
                          <td data-label="Verified by">
                            {row.verificationMethod === "face-cam"
                              ? "Face camera"
                              : row.verificationMethod ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="table-pagination">
                  <span>
                    Showing {firstRow}–{lastRow} of {rosterRows.length}
                  </span>
                  <div className="pagination-actions">
                    <button
                      type="button"
                      className="button button-outline button-sm"
                      onClick={() => setPage(Math.max(1, currentPage - 1))}
                      disabled={currentPage <= 1}
                    >
                      <ChevronLeft size={14} aria-hidden="true" />
                      Previous
                    </button>
                    <span className="pagination-page">
                      Page {currentPage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      className="button button-outline button-sm"
                      onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                      disabled={currentPage >= totalPages}
                    >
                      Next
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="panel tracker-leaves" aria-labelledby="leaves-title">
            <div className="panel-toolbar tracker-leaves-head">
              <div>
                <p className="eyebrow">LEAVE QUEUE</p>
                <h2 id="leaves-title">Review requests</h2>
                <p>
                  {data?.leaveSummary.pending ?? 0} pending · {data?.leaveSummary.approved ?? 0} approved ·{" "}
                  {data?.leaveSummary.rejected ?? 0} rejected
                </p>
              </div>
              <div className="leave-tabs" role="tablist" aria-label="Filter leave requests">
                {LEAVE_TABS.map((tab) => {
                  const count = tab.value
                    ? (data?.leaves ?? []).filter((leave) => leave.status === tab.value).length
                    : data?.leaves.length ?? 0;
                  return (
                    <button
                      key={tab.label}
                      type="button"
                      role="tab"
                      aria-selected={leaveTab === tab.value}
                      className={`leave-tab ${leaveTab === tab.value ? "leave-tab-active" : ""}`}
                      onClick={() => setLeaveTab(tab.value)}
                    >
                      {tab.label}
                      <span>{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {visibleLeaves.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon"><CalendarCheck2 size={19} /></span>
                <h3>Nothing waiting here</h3>
                <p>Leave requests that match this view will appear here.</p>
              </div>
            ) : (
              <div className="leave-list">
                {visibleLeaves.map((leave) => (
                  <article key={leave.id} className="leave-card">
                    <div className="leave-card-head">
                      <div className="person-cell">
                        <span className="person-avatar">
                          {leave.employeeName
                            .split(" ")
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join("")
                            .toUpperCase()}
                        </span>
                        <span>
                          <strong>{leave.employeeName}</strong>
                          <small>{leave.department}</small>
                        </span>
                      </div>
                      <span className={`status-pill ${leaveTone(leave.status)}`}>
                        <i />
                        {leave.status}
                      </span>
                    </div>

                    <div className="leave-card-meta">
                      <span className="leave-chip leave-chip-type">{leave.leaveType}</span>
                      <span className="leave-chip">
                        {leave.startDate === leave.endDate
                          ? formatDateLabel(leave.startDate)
                          : `${formatDateLabel(leave.startDate)} – ${formatDateLabel(leave.endDate)}`}
                      </span>
                      <span className="leave-chip">
                        {leave.days} {leave.days === 1 ? "day" : "days"}
                      </span>
                    </div>

                    <p className="leave-card-reason">{leave.reason}</p>

                    {leave.reviewedByName && (
                      <small className="review-note">
                        Reviewed by {leave.reviewedByName}
                        {leave.reviewerNote ? `: “${leave.reviewerNote}”` : ""}
                      </small>
                    )}

                    {leave.status === "Pending" ? (
                      <div className="leave-card-actions">
                        <button
                          type="button"
                          className="button button-primary button-sm"
                          onClick={() => decide(leave, "Approved")}
                          disabled={reviewBusy}
                        >
                          {actionId === leave.id ? (
                            <Loader2 size={14} className="spin" aria-hidden="true" />
                          ) : (
                            <Check size={14} aria-hidden="true" />
                          )}
                          Approve
                        </button>
                        <button
                          type="button"
                          className="button button-outline button-sm"
                          onClick={() => {
                            setReviewing(leave);
                            setReviewNote("");
                          }}
                          disabled={reviewBusy}
                        >
                          <X size={14} aria-hidden="true" />
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="reviewed-mark">
                        Reviewed{" "}
                        {leave.reviewedAt ? formatDateLabel(leave.reviewedAt.slice(0, 10)) : "—"}
                      </span>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {reviewing && (
        <div className="confirm-backdrop" onClick={() => !reviewBusy && setReviewing(null)}>
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="reject-title">Reject this leave request?</h2>
            <p>
              {reviewing.employeeName} requested {reviewing.days}{" "}
              {reviewing.days === 1 ? "day" : "days"} of {reviewing.leaveType.toLowerCase()} leave.
              Add a short note so the reason is clear.
            </p>
            <label className="field reject-note">
              <span>Review note</span>
              <textarea
                value={reviewNote}
                rows={3}
                maxLength={500}
                autoFocus
                placeholder="Explain why this request cannot be approved."
                onChange={(event) => setReviewNote(event.target.value)}
              />
            </label>
            <div className="confirm-actions">
              <button
                type="button"
                className="button button-outline"
                onClick={() => setReviewing(null)}
                disabled={reviewBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => decide(reviewing, "Rejected", reviewNote)}
                disabled={reviewBusy || reviewNote.trim().length < 3}
              >
                {reviewBusy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <X size={15} aria-hidden="true" />}
                Reject request
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
