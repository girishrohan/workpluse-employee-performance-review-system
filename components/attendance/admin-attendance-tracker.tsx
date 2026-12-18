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
  PlaneTakeoff,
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
type View = "team" | "leaves";

const STATUS_OPTIONS: Array<{ value: "" | AttendanceStatus; label: string }> = [
  { value: "", label: "All" },
  { value: "Present", label: "Present" },
  { value: "Late", label: "Late" },
  { value: "Absent", label: "Absent" },
  { value: "On Leave", label: "On Leave" },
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

function estimateCheckOut(checkInTime: string | null): string {
  if (!checkInTime) return "—";
  const [h, m] = checkInTime.split(":").map(Number);
  if (h == null || m == null) return "—";
  const outH = (h + 8) % 24;
  return `${String(outH).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function estimateTotalHours(checkInTime: string | null): string {
  if (!checkInTime) return "—";
  return "8.0h";
}

export function AdminAttendanceTracker({
  role,
  employeeName,
  employeeCode,
}: {
  role: string;
  employeeName: string;
  employeeCode: string | null;
}) {
  const [date, setDate] = useState("");
  const [department, setDepartment] = useState("");
  const [status, setStatus] = useState<"" | AttendanceStatus>("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<View>("team");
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

  const activeDate = date || data?.date || new Date().toISOString().slice(0, 10);
  const counts = data?.counts;
  const pendingLeaves = (data?.leaves ?? []).filter((leave) => leave.status === "Pending");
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

  const hasNoRecords = Boolean(data) && (counts?.total ?? 0) === 0;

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

      setNotice({
        tone: "success",
        text: payload.message ?? `Leave ${decision.toLowerCase()}.`,
      });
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
      <section className="ta-header">
        <div>
          <h1>Team Attendance</h1>
          <p>Track check-ins across every department.</p>
        </div>
        <div className="ta-header-actions">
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

      {/* View Tabs */}
      <div className="ta-view-tabs">
        <button
          type="button"
          className={`ta-tab ${view === "team" ? "ta-tab-active" : ""}`}
          onClick={() => setView("team")}
          aria-label="Team Attendance"
        >
          Team Attendance
        </button>
        <button
          type="button"
          className={`ta-tab ${view === "leaves" ? "ta-tab-active" : ""}`}
          onClick={() => setView("leaves")}
          aria-label="Pending Leave Requests"
        >
          Pending Leave Requests
          <span className="ta-badge">{pendingCount}</span>
        </button>
      </div>

      {/* Top Summary Strip (always visible) */}
      <div className="ta-summary">
        <article className="ta-card ta-card-present">
          <div className="ta-card-label">Present</div>
          <div className="ta-card-value">{counts?.present ?? 0}</div>
          <div className="ta-card-foot">Checked in today</div>
        </article>
        <article className="ta-card ta-card-late">
          <div className="ta-card-label">Late</div>
          <div className="ta-card-value">{counts?.late ?? 0}</div>
          <div className="ta-card-foot">After office cutoff</div>
        </article>
        <article className="ta-card ta-card-absent">
          <div className="ta-card-label">Absent</div>
          <div className="ta-card-value">{counts?.absent ?? 0}</div>
          <div className="ta-card-foot">No check-in</div>
        </article>
        <article className="ta-card ta-card-leave">
          <div className="ta-card-label">On Leave</div>
          <div className="ta-card-value">{counts?.onLeave ?? 0}</div>
          <div className="ta-card-foot">{pendingCount} pending review</div>
        </article>
      </div>

      {view === "team" ? (
        <>
          {/* Compact Filter Bar */}
          <div className="ta-filter-bar">
            <div className="ta-filter-group">
              <label className="ta-filter-label">Date</label>
              <input
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setPage(1);
                }}
                aria-label="Attendance date"
              />
            </div>
            <div className="ta-filter-group">
              <label className="ta-filter-label">Department</label>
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
            </div>
            <div className="ta-filter-group">
              <label className="ta-filter-label">Status</label>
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
            </div>
            <div className="ta-filter-group ta-filter-search">
              <label className="ta-filter-label">Search</label>
              <div className="ta-search-wrap">
                <Search size={14} aria-hidden="true" />
                <input
                  value={query}
                  placeholder="Name or ID"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>
          </div>

          <section className="panel ta-roster-panel" aria-labelledby="roster-title">
            <div className="panel-toolbar ta-roster-head">
              <div>
                <h2 id="roster-title">{formatDateLabel(activeDate)}</h2>
                <p>
                  {counts?.total ?? 0} people in view
                  {(counts?.notMarked ?? 0) > 0 && ` · ${counts?.notMarked} not marked`}
                </p>
              </div>
            </div>

            {rosterRows.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon"><CalendarX2 size={19} /></span>
                <h3>{hasNoRecords ? "No attendance records recorded for today yet" : "No one matches these filters"}</h3>
                <p>
                  {hasNoRecords
                    ? "Check-ins will appear here as employees verify with the face camera."
                    : "Try another date, department, status, name or employee ID."}
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Department</th>
                      <th>Check-in / Check-out</th>
                      <th>Total Hours</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => (
                      <tr key={`${row.employeeId}-${row.employeeName}`}>
                        <td data-label="Employee">
                          <div className="person-cell ta-person-cell">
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
                        <td data-label="Check-in / Check-out">
                          {row.checkInTime ? `${row.checkInTime} / ${estimateCheckOut(row.checkInTime)}` : "— / —"}
                        </td>
                        <td data-label="Total Hours">{estimateTotalHours(row.checkInTime)}</td>
                        <td data-label="Status">
                          <span className={`status-pill ${rosterTone(row.status)}`}>
                            <i />
                            {row.status}
                            {row.leaveType && ` (${row.leaveType} leave)`}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="panel ta-leaves-panel" aria-labelledby="leaves-title">
            <div className="panel-toolbar ta-leave-head">
              <div>
                <h2 id="leaves-title">Pending Leave Requests</h2>
                <p>{pendingCount} request{pendingCount === 1 ? "" : "s"} awaiting your review</p>
              </div>
            </div>

            {pendingLeaves.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon"><CalendarCheck2 size={19} /></span>
                <h3>No pending leave requests</h3>
                <p>All leave requests have been reviewed.</p>
              </div>
            ) : (
              <div className="ta-leave-cards">
                {pendingLeaves.map((leave) => (
                  <article key={leave.id} className="ta-leave-card">
                    <div className="ta-leave-head">
                      <div className="ta-leave-person">
                        <span className="person-avatar">
                          {leave.employeeName
                            .split(" ")
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join("")
                            .toUpperCase()}
                        </span>
                        <div className="ta-leave-person-info">
                          <strong>{leave.employeeName}</strong>
                          <span className="ta-leave-person-id">{leave.employeeCode}</span>
                          <span className="ta-leave-person-dept">{leave.department}</span>
                        </div>
                      </div>
                      <span className={`status-pill status-pending`}>
                        <i />
                        Pending
                      </span>
                    </div>
                    <div className="ta-leave-meta">
                      <span className="ta-leave-chip ta-leave-chip-type">{leave.leaveType}</span>
                      <span className="ta-leave-chip">
                        {leave.startDate === leave.endDate
                          ? formatDateLabel(leave.startDate)
                          : `${formatDateLabel(leave.startDate)} – ${formatDateLabel(leave.endDate)}`}
                      </span>
                      <span className="ta-leave-chip">
                        {leave.days} {leave.days === 1 ? "day" : "days"}
                      </span>
                    </div>
                    <p className="ta-leave-reason">{leave.reason}</p>
                    <div className="ta-leave-actions">
                      <button
                        type="button"
                        className="button button-primary button-sm"
                        onClick={() => decide(leave, "Approved")}
                        disabled={reviewBusy || actionId === leave.id}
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
                        className="button button-outline button-sm ta-leave-reject"
                        onClick={() => {
                          setReviewing(leave);
                          setReviewNote("");
                        }}
                        disabled={reviewBusy || actionId === leave.id}
                      >
                        <X size={14} aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  </article>
                ))}
              </div>) }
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
