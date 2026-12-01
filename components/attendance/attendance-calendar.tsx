"use client";

import { ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";
import {
  WEEKDAY_LABELS,
  formatMonthLabel,
  monthMatrix,
  parseDateOnly,
  shiftMonth,
} from "@/lib/attendance/time";
import type { AttendanceRecord, LeaveRequestRecord } from "@/lib/attendance/types";

type DayTone = "present" | "late" | "absent" | "leave" | "pending" | "none" | "weekend";

type DayInfo = {
  tone: DayTone;
  label: string;
  detail: string | null;
};

function resolveDay(
  date: string,
  month: string,
  today: string,
  records: Map<string, AttendanceRecord>,
  leaves: LeaveRequestRecord[]
): DayInfo {
  if (!date.startsWith(month)) return { tone: "none", label: "", detail: null };

  const inPast = date < today;
  const isToday = date === today;
  const record = records.get(date);

  if (record) {
    const tone: DayTone = record.status === "Late" ? "late" : "present";
    return {
      tone,
      label: record.status,
      detail: record.checkInTime,
    };
  }

  const approved = leaves.find(
    (leave) => leave.status === "Approved" && leave.startDate <= date && leave.endDate >= date
  );
  if (approved) {
    return { tone: "leave", label: "On leave", detail: approved.leaveType };
  }

  const pending = leaves.find(
    (leave) => leave.status === "Pending" && leave.startDate <= date && leave.endDate >= date
  );
  if (pending) {
    return { tone: "pending", label: "Requested", detail: pending.leaveType };
  }

  const weekday = parseDateOnly(date)?.getUTCDay() ?? 0;
  const weekend = weekday === 0 || weekday === 6;
  if (weekend) return { tone: "weekend", label: "", detail: null };
  if (inPast) return { tone: "absent", label: "Absent", detail: null };
  if (isToday) return { tone: "none", label: "Not marked", detail: null };
  return { tone: "none", label: "", detail: null };
}

export function AttendanceCalendar({
  month,
  today,
  records,
  leaves,
  onMonthChange,
  isLoading,
}: {
  month: string;
  today: string;
  records: AttendanceRecord[];
  leaves: LeaveRequestRecord[];
  onMonthChange: (month: string) => void;
  isLoading?: boolean;
}) {
  const recordMap = new Map(records.map((record) => [record.workDate, record]));
  const weeks = monthMatrix(month);

  return (
    <section className="panel attendance-calendar" aria-labelledby="calendar-title">
      <div className="panel-toolbar calendar-toolbar">
        <div>
          <p className="eyebrow">YOUR MONTH</p>
          <h2 id="calendar-title">{formatMonthLabel(month)}</h2>
          <p>Present, late, absent and leave days in one view.</p>
        </div>
        <div className="calendar-nav">
          <button
            type="button"
            className="icon-button"
            aria-label="Previous month"
            onClick={() => onMonthChange(shiftMonth(month, -1))}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="button button-outline button-sm"
            onClick={() => onMonthChange(today.slice(0, 7))}
          >
            <CalendarDays size={15} aria-hidden="true" />
            Today
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Next month"
            onClick={() => onMonthChange(shiftMonth(month, 1))}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={`calendar-grid ${isLoading ? "calendar-loading" : ""}`}>
        {WEEKDAY_LABELS.map((label) => (
          <span key={label} className="calendar-weekday" aria-hidden="true">
            {label}
          </span>
        ))}

        {weeks.flat().map((cell) => {
          const info = resolveDay(cell.date, month, today, recordMap, leaves);
          const outside = !cell.date.startsWith(month);
          const isToday = cell.date === today;
          const readable = `${cell.date}${info.label ? ` · ${info.label}` : ""}${
            info.detail ? `, ${info.detail}` : ""
          }`;

          return (
            <div
              key={cell.date}
              className={`calendar-cell cal-${info.tone} ${outside ? "cal-outside" : ""} ${
                isToday ? "cal-today" : ""
              }`}
              aria-label={readable}
            >
              <span className="cal-day">{cell.day}</span>
              {info.label && !outside && (
                <span className="cal-badge">
                  <i aria-hidden="true" />
                  {info.label}
                </span>
              )}
              {info.detail && !outside && <span className="cal-detail">{info.detail}</span>}
            </div>
          );
        })}
      </div>

      <div className="calendar-legend" aria-label="Calendar legend">
        <span><i className="legend-present" />Present</span>
        <span><i className="legend-late" />Late</span>
        <span><i className="legend-absent" />Absent</span>
        <span><i className="legend-leave" />On leave</span>
        <span><i className="legend-pending" />Requested</span>
      </div>
    </section>
  );
}
