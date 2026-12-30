import 'server-only';
import { randomUUID } from 'crypto';
import { ensureAttendanceTables, getDb, type DbAdapter } from '@/lib/db/client';
import type { VerifiedSession } from '@/lib/auth/dal';
import {
  createLeaveDecisionNotification,
  createLeaveNotification,
} from '@/lib/tasks/service';
import {
  LEAVE_ALLOWANCES,
  LEAVE_TYPES,
  type AdminAttendancePayload,
  type AttendanceRecord,
  type AttendanceRosterRow,
  type AttendanceStatus,
  type AttendanceTotals,
  type LeaveBalance,
  type LeaveRequestRecord,
  type LeaveStatus,
  type LeaveType,
  type MyAttendancePayload,
} from './types';
import { FALLBACK_TIMEZONE, isWeekend, normalizeTimeZone, parseDateOnly, toDateKey } from './time';

/**
 * Office wall-clock configuration. Attendance is a wall-clock concept, so the
 * server — not the browser — decides which calendar day and whether a check-in
 * is late. Override with WORKSPACE_TIMEZONE / ATTENDANCE_LATE_AFTER on Vercel.
 *
 * The value is sanitized (whitespace/leading colons stripped, validated via
 * Intl) and falls back safely so a bad value can never crash the attendance
 * endpoints with a `RangeError: Invalid time zone`.
 */
function resolveAttendanceTimeZone(): string {
  const workspaceZone = normalizeTimeZone(process.env.WORKSPACE_TIMEZONE ?? '', '');
  if (workspaceZone) return workspaceZone;
  const configuredZone = normalizeTimeZone(process.env.TZ ?? '', '');
  if (configuredZone) return configuredZone;
  return FALLBACK_TIMEZONE;
}

export const ATTENDANCE_TIMEZONE = resolveAttendanceTimeZone();
export const LATE_AFTER = process.env.ATTENDANCE_LATE_AFTER?.trim() || '09:15';
export const SHIFT_START = process.env.ATTENDANCE_SHIFT_START?.trim() || '09:00';
export const SHIFT_END = process.env.ATTENDANCE_SHIFT_END?.trim() || '17:00';
export const SHIFT_GRACE_MINUTES = Number(process.env.ATTENDANCE_SHIFT_GRACE_MINUTES?.trim() || 15);

const MAX_LEAVE_DAYS = 45;

/**
 * Attendance reads must never take the page down. A fresh deployment can point
 * at a database that predates the attendance migration, and a transient
 * connection failure is equally possible. Table creation is idempotent and runs
 * once per server process; every read below degrades to empty data instead of a
 * 500 so the UI can show a zero state.
 */
let attendanceSchemaPromise: Promise<void> | null = null;

async function attendanceDb(): Promise<DbAdapter> {
  const db = await getDb();
  if (!attendanceSchemaPromise) {
    attendanceSchemaPromise = ensureAttendanceTables(db).catch((error) => {
      console.error('[Attendance] Could not prepare schema:', error);
      attendanceSchemaPromise = null;
    });
  }
  await attendanceSchemaPromise;
  return db;
}

async function safeAll<T>(label: string, run: () => Promise<T[]>): Promise<T[]> {
  try {
    return await run();
  } catch (error) {
    console.error(`[Attendance] ${label} query failed; returning empty data:`, error);
    return [];
  }
}

async function safeGet<T>(
  label: string,
  run: () => Promise<T | undefined>
): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    console.error(`[Attendance] ${label} query failed; treating as missing:`, error);
    return undefined;
  }
}

export class AttendanceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.name = 'AttendanceError';
    this.status = status;
    this.code = code;
  }
}

export interface OfficeNow {
  /** Office calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Office clock, `HH:mm`. */
  time: string;
  minutes: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function officeNow(at: Date = new Date()): OfficeNow {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: normalizeTimeZone(ATTENDANCE_TIMEZONE, FALLBACK_TIMEZONE),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);

  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  const hour = Number(read('hour'));
  const minute = Number(read('minute'));

  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    time: `${pad(hour)}:${pad(minute)}`,
    minutes: hour * 60 + minute,
  };
}

function cutoffMinutes(): number {
  const match = /^(\d{2}):(\d{2})$/.exec(LATE_AFTER);
  if (!match) return 9 * 60 + 15;
  return Number(match[1]) * 60 + Number(match[2]);
}

function shiftStartMinutes(): number {
  const match = /^(\d{2}):(\d{2})$/.exec(SHIFT_START);
  if (!match) return 9 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

function shiftEndMinutes(): number {
  const match = /^(\d{2}):(\d{2})$/.exec(SHIFT_END);
  if (!match) return 17 * 60;
  return Number(match[1]) * 60 + Number(match[2]);
}

function timeToMinutes(time: string | null): number | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatMinutes(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = Math.round(totalMinutes % 60);
  return `${h}h ${m}m`;
}

/**
 * Derive the shift-compliance flag for a completed attendance record.
 * A full shift is >= 8 hours. Below 8 hours is flagged as "Early Leave" when
 * the employee checked out before shift end, otherwise "Short Shift".
 */
function computeShiftFlag(checkOutTime: string | null, workingHours: number | null): string | null {
  if (workingHours == null) return null;
  const shiftEndMin = shiftEndMinutes();
  if (workingHours < 8) {
    if (checkOutTime) {
      const co = timeToMinutes(checkOutTime);
      if (co != null && co < shiftEndMin) return 'Early Leave';
    }
    return 'Short Shift';
  }
  return null;
}

/**
 * Derive the human-readable shift status badge from worked hours.
 * >= 8 hrs: Full Day
 * 4 hrs – 7 hrs 59 mins: Half Day
 * < 4 hrs: Very Short Period
 */
function computeShiftStatus(workingHours: number | null): string | null {
  if (workingHours == null) return null;
  if (workingHours >= 8) return 'Full Day';
  if (workingHours >= 4) return 'Half Day';
  return 'Very Short Period';
}

function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

function asDateKey(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && parseDateOnly(text) ? text : null;
}

/**
 * Legacy imports stored employee ids as REAL values ("602.0"). Normalize them
 * so attendance rows, roster rows and joins all compare as the same string.
 */
function normalizeId(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  return /^\d+\.0+$/.test(text) ? text.replace(/\.0+$/, '') : text;
}

function isLeaveType(value: unknown): value is LeaveType {
  return typeof value === 'string' && (LEAVE_TYPES as readonly string[]).includes(value);
}

export interface AttendanceIdentity {
  userId: string;
  employeeId: string | null;
  employeeCode: string | null;
  employeeName: string;
  department: string;
}

type EmployeeLinkRow = {
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
};

/**
 * Resolve the employee record behind a session. HR partners may not have a
 * linked employee row, so the session's own identity is the safety net.
 */
export async function resolveIdentity(session: VerifiedSession): Promise<AttendanceIdentity> {
  const db = await attendanceDb();
  let employee: EmployeeLinkRow | undefined;

  if (session.employeeCode) {
    employee = await safeGet('employee link by code', () =>
      db.get<EmployeeLinkRow>(
        'SELECT employee_id, employee_code, employee_name, department FROM employees WHERE employee_code = ?',
        session.employeeCode
      )
    );
  }
  if (!employee) {
    employee = await safeGet('employee link by email', () =>
      db.get<EmployeeLinkRow>(
        'SELECT employee_id, employee_code, employee_name, department FROM employees WHERE LOWER(email) = LOWER(?)',
        session.email
      )
    );
  }

  return {
    userId: session.userId,
    employeeId: normalizeId(employee?.employee_id),
    employeeCode: employee?.employee_code ?? session.employeeCode ?? null,
    employeeName: employee?.employee_name ?? session.fullName,
    department: employee?.department ?? 'Unassigned',
  };
}

/* -------------------------------------------------------------------------- */
/*  Row mapping                                                               */
/* -------------------------------------------------------------------------- */

type AttendanceRow = {
  attendance_id: string;
  user_id: string;
  employee_id: string | null;
  employee_code: string | null;
  employee_name: string;
  department: string | null;
  work_date: string;
  check_in_at: string;
  check_in_time: string;
  check_out_at: string | null;
  check_out_time: string | null;
  working_hours: number | null;
  shift_flag: string | null;
  status: string;
  verification_method: string | null;
  face_confidence: number | null;
  notes: string | null;
  created_at: string | null;
};

type LeaveRow = {
  leave_id: string;
  user_id: string;
  employee_id: string | null;
  employee_code: string | null;
  employee_name: string;
  department: string | null;
  leave_type: string;
  start_date: string;
  end_date: string;
  days: number;
  reason: string;
  status: string;
  reviewed_by_name: string | null;
  reviewer_note: string | null;
  reviewed_at: string | null;
  created_at: string | null;
};

function mapAttendance(row: AttendanceRow): AttendanceRecord {
  const checkInMinutes = timeToMinutes(row.check_in_time);
  const checkOutMinutes = timeToMinutes(row.check_out_time);
  let workingHours: number | null = null;
  if (checkInMinutes != null && checkOutMinutes != null && checkOutMinutes >= checkInMinutes) {
    workingHours = Math.round(((checkOutMinutes - checkInMinutes) / 60) * 100) / 100;
  } else if (row.working_hours != null) {
    workingHours = Number(row.working_hours);
  }

  const shiftFlag = row.shift_flag != null ? String(row.shift_flag) : computeShiftFlag(row.check_out_time, workingHours);
  const shiftStatus = computeShiftStatus(workingHours);

  return {
    id: row.attendance_id,
    employeeId: normalizeId(row.employee_id),
    employeeCode: asText(row.employee_code),
    employeeName: row.employee_name,
    department: asText(row.department) ?? 'Unassigned',
    workDate: row.work_date,
    checkInAt: row.check_in_at,
    checkInTime: row.check_in_time,
    checkOutAt: asText(row.check_out_at),
    checkOutTime: asText(row.check_out_time),
    workingHours,
    shiftFlag,
    shiftStatus,
    status: row.status as AttendanceStatus,
    verificationMethod: row.verification_method ?? 'face-cam',
    faceConfidence: row.face_confidence === null ? null : Number(row.face_confidence),
    notes: asText(row.notes),
    createdAt: asText(row.created_at),
  };
}

function mapLeave(row: LeaveRow): LeaveRequestRecord {
  return {
    id: row.leave_id,
    employeeId: normalizeId(row.employee_id),
    employeeCode: asText(row.employee_code),
    employeeName: row.employee_name,
    department: asText(row.department) ?? 'Unassigned',
    leaveType: row.leave_type as LeaveType,
    startDate: row.start_date,
    endDate: row.end_date,
    days: Number(row.days),
    reason: row.reason,
    status: row.status as LeaveStatus,
    reviewedByName: asText(row.reviewed_by_name),
    reviewerNote: asText(row.reviewer_note),
    reviewedAt: asText(row.reviewed_at),
    createdAt: asText(row.created_at),
  };
}

/* -------------------------------------------------------------------------- */
/*  Date arithmetic                                                           */
/* -------------------------------------------------------------------------- */

/** Inclusive list of Monday–Friday dates between two `YYYY-MM-DD` values. */
export function workingDatesBetween(start: string, end: string): string[] {
  const from = parseDateOnly(start);
  const to = parseDateOnly(end);
  if (!from || !to || to < from) return [];

  const dates: string[] = [];
  const cursor = new Date(from);
  while (cursor <= to && dates.length <= 366) {
    const key = toDateKey(cursor);
    if (!isWeekend(key)) dates.push(key);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function monthBounds(month: string): { start: string; end: string } {
  return { start: `${month}-01`, end: `${month}-31` };
}

function leaveCoversDate(leave: LeaveRequestRecord, date: string): boolean {
  return leave.status !== 'Cancelled' && leave.startDate <= date && leave.endDate >= date;
}

/* -------------------------------------------------------------------------- */
/*  Check-in                                                                  */
/* -------------------------------------------------------------------------- */

export interface CheckInResult {
  alreadyMarked: boolean;
  record: AttendanceRecord;
}

export async function checkIn(
  session: VerifiedSession,
  input: { faceVerified: boolean; confidence?: number }
): Promise<CheckInResult> {
  if (!input.faceVerified) {
    throw new AttendanceError(
      'Face verification is required before checking in.',
      400,
      'FACE_NOT_VERIFIED'
    );
  }

  const db = await attendanceDb();
  const identity = await resolveIdentity(session);
  const now = officeNow();

  const existing = await db.get<AttendanceRow>(
    'SELECT * FROM attendance WHERE user_id = ? AND work_date = ?',
    identity.userId,
    now.date
  );
  if (existing) {
    throw new AttendanceError(
      'You have already checked in today. Check-out is available after your shift starts.',
      409,
      'ALREADY_CHECKED_IN'
    );
  }

  const onLeave = await db.get<LeaveRow>(
    `SELECT * FROM leave_requests
      WHERE user_id = ? AND status = 'Approved' AND start_date <= ? AND end_date >= ?
      LIMIT 1`,
    identity.userId,
    now.date,
    now.date
  );
  if (onLeave) {
    throw new AttendanceError(
      'You are on approved leave today, so no check-in is needed.',
      409,
      'ON_APPROVED_LEAVE'
    );
  }

  const status = now.minutes > shiftStartMinutes() + SHIFT_GRACE_MINUTES ? 'Late' : 'Present';
  const minutesLate = status === 'Late' ? now.minutes - (shiftStartMinutes() + SHIFT_GRACE_MINUTES) : 0;
  const confidence =
    typeof input.confidence === 'number' && Number.isFinite(input.confidence)
      ? Math.min(1, Math.max(0, input.confidence))
      : null;

  await db.run(
    `INSERT INTO attendance
       (attendance_id, user_id, employee_id, employee_code, employee_name, department,
        work_date, check_in_at, check_in_time, status, verification_method, face_confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'face-cam', ?)`,
    randomUUID(),
    identity.userId,
    identity.employeeId,
    identity.employeeCode,
    identity.employeeName,
    identity.department,
    now.date,
    `${now.date}T${now.time}:00`,
    now.time,
    status,
    confidence
  );

  const record = await db.get<AttendanceRow>(
    'SELECT * FROM attendance WHERE user_id = ? AND work_date = ?',
    identity.userId,
    now.date
  );
  if (!record) {
    throw new AttendanceError('Check-in could not be saved. Please try again.', 500, 'SAVE_FAILED');
  }

  return { alreadyMarked: false, record: mapAttendance(record) };
}

export interface CheckOutResult {
  alreadyMarked: boolean;
  record: AttendanceRecord;
}

export async function checkOut(
  session: VerifiedSession,
  input: { faceVerified: boolean; confidence?: number }
): Promise<CheckOutResult> {
  if (!input.faceVerified) {
    throw new AttendanceError(
      'Face verification is required before checking out.',
      400,
      'FACE_NOT_VERIFIED'
    );
  }

  const db = await attendanceDb();
  const identity = await resolveIdentity(session);
  const now = officeNow();

  const existing = await db.get<AttendanceRow>(
    'SELECT * FROM attendance WHERE user_id = ? AND work_date = ?',
    identity.userId,
    now.date
  );
  if (!existing) {
    throw new AttendanceError(
      'No check-in found for today. Please check in first.',
      400,
      'NO_CHECK_IN'
    );
  }

  if (existing.check_out_at) {
    throw new AttendanceError(
      'You have already checked out today.',
      409,
      'ALREADY_CHECKED_OUT'
    );
  }

  const confidence =
    typeof input.confidence === 'number' && Number.isFinite(input.confidence)
      ? Math.min(1, Math.max(0, input.confidence))
      : null;

  const checkInMinutes = timeToMinutes(existing.check_in_time);
  let workingHours: number | null = null;
  if (checkInMinutes != null) {
    workingHours = Math.round(((now.minutes - checkInMinutes) / 60) * 100) / 100;
  }
  const shiftFlag = computeShiftFlag(now.time, workingHours);

  await db.run(
    `UPDATE attendance
       SET check_out_at = ?, check_out_time = ?, working_hours = ?, shift_flag = ?, updated_at = ?
     WHERE user_id = ? AND work_date = ?`,
    `${now.date}T${now.time}:00`,
    now.time,
    workingHours,
    shiftFlag,
    new Date().toISOString(),
    identity.userId,
    now.date
  );

  const record = await db.get<AttendanceRow>(
    'SELECT * FROM attendance WHERE user_id = ? AND work_date = ?',
    identity.userId,
    now.date
  );
  if (!record) {
    throw new AttendanceError('Check-out could not be saved. Please try again.', 500, 'SAVE_FAILED');
  }

  return { alreadyMarked: false, record: mapAttendance(record) };
}

/* -------------------------------------------------------------------------- */
/*  Personal attendance + leave calendar                                      */
/* -------------------------------------------------------------------------- */

function computeBalances(leaves: LeaveRequestRecord[], year: string): LeaveBalance[] {
  return LEAVE_TYPES.map((leaveType) => {
    const allowance = LEAVE_ALLOWANCES[leaveType];
    const inYear = leaves.filter(
      (leave) => leave.leaveType === leaveType && leave.startDate.startsWith(year)
    );
    const approved = inYear
      .filter((leave) => leave.status === 'Approved')
      .reduce((total, leave) => total + leave.days, 0);
    const pending = inYear
      .filter((leave) => leave.status === 'Pending')
      .reduce((total, leave) => total + leave.days, 0);

    return {
      leaveType,
      allowance,
      approved,
      pending,
      remaining: allowance === 0 ? 0 : Math.max(0, allowance - approved - pending),
    };
  });
}

function computeTotals(
  dates: string[],
  attendanceByDate: Map<string, AttendanceRecord>,
  leaves: LeaveRequestRecord[]
): AttendanceTotals {
  let present = 0;
  let late = 0;
  let onLeave = 0;
  let absent = 0;

  for (const date of dates) {
    const record = attendanceByDate.get(date);
    if (record) {
      if (record.status === 'Late') late += 1;
      else present += 1;
      continue;
    }
    if (leaves.some((leave) => leave.status === 'Approved' && leaveCoversDate(leave, date))) {
      onLeave += 1;
      continue;
    }
    absent += 1;
  }

  const total = present + late + onLeave + absent;
  return {
    present,
    late,
    absent,
    onLeave,
    notMarked: absent,
    total,
    rate: total === 0 ? 0 : Math.round(((present + late) / total) * 100),
  };
}

export async function getMyAttendance(
  session: VerifiedSession,
  requestedMonth?: string | null
): Promise<MyAttendancePayload> {
  const db = await attendanceDb();
  const now = officeNow();
  const month = /^\d{4}-\d{2}$/.test(requestedMonth ?? '') ? requestedMonth! : now.date.slice(0, 7);
  const { start, end } = monthBounds(month);
  const identity = await resolveIdentity(session);

  const [records, leaveRows, todayRow] = await Promise.all([
    safeAll('my attendance month', () =>
      db.all<AttendanceRow[]>(
        `SELECT * FROM attendance
          WHERE user_id = ? AND work_date >= ? AND work_date <= ?
          ORDER BY work_date ASC`,
        identity.userId,
        start,
        end
      )
    ),
    safeAll('my leave requests', () =>
      db.all<LeaveRow[]>(
        `SELECT * FROM leave_requests
          WHERE user_id = ? AND status != 'Cancelled'
          ORDER BY start_date DESC`,
        identity.userId
      )
    ),
    safeGet('my attendance today', () =>
      db.get<AttendanceRow>(
        'SELECT * FROM attendance WHERE user_id = ? AND work_date = ?',
        identity.userId,
        now.date
      )
    ),
  ]);

  const attendance = records.map(mapAttendance);
  const leaves = leaveRows.map(mapLeave);
  const attendanceByDate = new Map(attendance.map((record) => [record.workDate, record]));

  const monthStart = start < now.date ? start : now.date;
  const monthEnd = end < now.date ? end : now.date;
  const elapsed = monthStart <= monthEnd ? workingDatesBetween(monthStart, monthEnd) : [];
  const summary = computeTotals(elapsed, attendanceByDate, leaves);

  return {
    month,
    timezone: ATTENDANCE_TIMEZONE,
    lateAfter: LATE_AFTER,
    workDate: now.date,
    todayRecord: todayRow ? mapAttendance(todayRow) : null,
    records: attendance,
    leaves,
    balances: computeBalances(leaves, now.date.slice(0, 4)),
    summary,
  };
}

/* -------------------------------------------------------------------------- */
/*  Leave applications                                                        */
/* -------------------------------------------------------------------------- */

export interface ApplyLeaveInput {
  leaveType: unknown;
  startDate: unknown;
  endDate: unknown;
  reason: unknown;
}

export async function applyLeave(
  session: VerifiedSession,
  input: ApplyLeaveInput
): Promise<LeaveRequestRecord> {
  if (!isLeaveType(input.leaveType)) {
    throw new AttendanceError('Choose a valid leave type.', 400, 'INVALID_LEAVE_TYPE');
  }

  const startDate = asDateKey(input.startDate);
  const endDate = asDateKey(input.endDate);
  if (!startDate || !endDate) {
    throw new AttendanceError('Choose a valid start and end date.', 400, 'INVALID_DATES');
  }
  if (endDate < startDate) {
    throw new AttendanceError('The end date cannot be before the start date.', 400, 'INVALID_RANGE');
  }

  const now = officeNow();
  if (startDate < now.date) {
    throw new AttendanceError('Leave must start today or later.', 400, 'PAST_DATE');
  }

  const workingDates = workingDatesBetween(startDate, endDate);
  if (workingDates.length === 0) {
    throw new AttendanceError(
      'That range only contains weekend days. Pick at least one working day.',
      400,
      'NO_WORKING_DAYS'
    );
  }
  if (workingDates.length > MAX_LEAVE_DAYS) {
    throw new AttendanceError(
      `A single request cannot exceed ${MAX_LEAVE_DAYS} working days.`,
      400,
      'TOO_MANY_DAYS'
    );
  }

  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length < 5) {
    throw new AttendanceError('Add a short reason (at least 5 characters).', 400, 'REASON_REQUIRED');
  }
  if (reason.length > 500) {
    throw new AttendanceError('Keep the reason under 500 characters.', 400, 'REASON_TOO_LONG');
  }

  const db = await attendanceDb();
  const identity = await resolveIdentity(session);
  const days = workingDates.length;

  const overlap = await db.get<{ leave_id: string }>(
    `SELECT leave_id FROM leave_requests
      WHERE user_id = ? AND status IN ('Pending', 'Approved')
        AND NOT (end_date < ? OR start_date > ?)
      LIMIT 1`,
    identity.userId,
    startDate,
    endDate
  );
  if (overlap) {
    throw new AttendanceError(
      'One of those dates is already covered by another leave request.',
      409,
      'OVERLAP'
    );
  }

  const allowance = LEAVE_ALLOWANCES[input.leaveType];
  if (allowance > 0) {
    const existingRows = await db.all<LeaveRow[]>(
      `SELECT * FROM leave_requests
        WHERE user_id = ? AND leave_type = ? AND status IN ('Pending', 'Approved')
          AND start_date >= ?`,
      identity.userId,
      input.leaveType,
      `${now.date.slice(0, 4)}-01-01`
    );
    const used = existingRows
      .map(mapLeave)
      .reduce((total, leave) => total + leave.days, 0);
    const remaining = Math.max(0, allowance - used);
    if (days > remaining) {
      throw new AttendanceError(
        `That request needs ${days} ${input.leaveType.toLowerCase()} days, but only ${remaining} remain for the year.`,
        400,
        'INSUFFICIENT_BALANCE'
      );
    }
  }

  const leaveId = randomUUID();
  await db.run(
    `INSERT INTO leave_requests
       (leave_id, user_id, employee_id, employee_code, employee_name, department,
        leave_type, start_date, end_date, days, reason, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`,
    leaveId,
    identity.userId,
    identity.employeeId,
    identity.employeeCode,
    identity.employeeName,
    identity.department,
    input.leaveType,
    startDate,
    endDate,
    days,
    reason
  );

  const row = await db.get<LeaveRow>('SELECT * FROM leave_requests WHERE leave_id = ?', leaveId);
  if (!row) {
    throw new AttendanceError('Leave request could not be saved.', 500, 'SAVE_FAILED');
  }

  // Notify all administrators of the new leave request (best-effort).
  try {
    const adminRows = await db.all<{ id: string; full_name: string }[]>(
      `SELECT id, full_name FROM users WHERE LOWER(role) = 'admin' AND is_active = 1`
    );
    for (const admin of adminRows) {
      await createLeaveNotification(db, {
        leaveId: row.leave_id,
        leaveType: row.leave_type,
        startDate: row.start_date,
        endDate: row.end_date,
        reason: row.reason,
        recipientUserId: admin.id,
        senderUserId: identity.userId,
        senderName: identity.employeeName,
      });
    }
  } catch (notifErr) {
    console.error('[Attendance] Leave notification creation failed (non-fatal):', notifErr);
  }

  return mapLeave(row);
}

/* -------------------------------------------------------------------------- */
/*  Leave listing + review                                                    */
/* -------------------------------------------------------------------------- */

export async function listLeaves(
  session: VerifiedSession,
  filters: { status?: string | null } = {}
): Promise<{ leaves: LeaveRequestRecord[]; balances: LeaveBalance[] }> {
  const db = await attendanceDb();
  const now = officeNow();
  const status = filters.status && /^(Pending|Approved|Rejected|Cancelled)$/.test(filters.status)
    ? filters.status
    : null;

  const rows = await safeAll('leave listing', () =>
    session.role === 'admin'
      ? db.all<LeaveRow[]>(
          `SELECT * FROM leave_requests
            ${status ? 'WHERE status = ?' : ''}
            ORDER BY CASE status WHEN 'Pending' THEN 0 ELSE 1 END, created_at DESC
            LIMIT 200`,
          ...(status ? [status] : [])
        )
      : db.all<LeaveRow[]>(
          `SELECT * FROM leave_requests
            WHERE user_id = ? ${status ? 'AND status = ?' : ''}
            ORDER BY start_date DESC`,
          ...(status ? [session.userId, status] : [session.userId])
        )
  );

  const leaves = rows.map(mapLeave);
  const yearRows = await safeAll('leave balances', () =>
    session.role === 'admin'
      ? db.all<LeaveRow[]>(
          "SELECT * FROM leave_requests WHERE start_date >= ? AND status != 'Cancelled'",
          `${now.date.slice(0, 4)}-01-01`
        )
      : db.all<LeaveRow[]>(
          "SELECT * FROM leave_requests WHERE user_id = ? AND status != 'Cancelled'",
          session.userId
        )
  );

  return { leaves, balances: computeBalances(yearRows.map(mapLeave), now.date.slice(0, 4)) };
}

export async function reviewLeave(
  session: VerifiedSession,
  input: { leaveId: unknown; status: unknown; note: unknown }
): Promise<LeaveRequestRecord> {
  const leaveId = typeof input.leaveId === 'string' ? input.leaveId.trim() : '';
  if (!leaveId) {
    throw new AttendanceError('A leave request id is required.', 400, 'MISSING_LEAVE_ID');
  }
  if (input.status !== 'Approved' && input.status !== 'Rejected') {
    throw new AttendanceError(
      'Review a request as Approved or Rejected.',
      400,
      'INVALID_STATUS'
    );
  }
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > 500) {
    throw new AttendanceError('Keep the review note under 500 characters.', 400, 'NOTE_TOO_LONG');
  }
  if (input.status === 'Rejected' && note.length < 3) {
    throw new AttendanceError(
      'Add a short note explaining the rejection.',
      400,
      'REJECTION_NOTE_REQUIRED'
    );
  }

  const db = await attendanceDb();
  const existing = await db.get<LeaveRow>(
    'SELECT * FROM leave_requests WHERE leave_id = ?',
    leaveId
  );
  if (!existing) {
    throw new AttendanceError('That leave request could not be found.', 404, 'NOT_FOUND');
  }
  if (existing.status !== 'Pending') {
    throw new AttendanceError(
      `This request was already ${existing.status.toLowerCase()}.`,
      409,
      'ALREADY_REVIEWED'
    );
  }

  await db.run(
    `UPDATE leave_requests
        SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewer_note = ?,
            reviewed_at = ?, updated_at = CURRENT_TIMESTAMP
      WHERE leave_id = ?`,
    input.status,
    session.userId,
    session.fullName,
    note || null,
    new Date().toISOString(),
    leaveId
  );

  const row = await db.get<LeaveRow>('SELECT * FROM leave_requests WHERE leave_id = ?', leaveId);
  if (!row) {
    throw new AttendanceError('The review could not be saved.', 500, 'SAVE_FAILED');
  }

  // Notify the requester of the leave decision (best-effort).
  try {
    await createLeaveDecisionNotification(db, {
      leaveId: row.leave_id,
      leaveType: row.leave_type,
      startDate: row.start_date,
      endDate: row.end_date,
      status: input.status,
      note: note || null,
      recipientUserId: row.user_id,
      senderUserId: session.userId,
      senderName: session.fullName,
    });
  } catch (notifErr) {
    console.error('[Attendance] Leave decision notification creation failed (non-fatal):', notifErr);
  }

  return mapLeave(row);
}

/* -------------------------------------------------------------------------- */
/*  Admin organization tracker                                                */
/* -------------------------------------------------------------------------- */

type RosterRow = {
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
};

export async function getAdminAttendance(
  filters: {
    date?: string | null;
    department?: string | null;
    status?: string | null;
    role?: string;
    employeeCode?: string | null;
    employeeId?: string | null;
    targetEmployeeId?: string | null;
    targetEmployeeCode?: string | null;
  }
): Promise<AdminAttendancePayload> {
  const db = await attendanceDb();
  const now = officeNow();
  const date = asDateKey(filters.date) ?? now.date;
  const department = asText(filters.department);
  const statusFilter = asText(filters.status);
  const role = filters.role;
  const employeeCode = filters.employeeCode;
  const employeeId = filters.employeeId;
  const targetEmployeeId = filters.targetEmployeeId;
  const targetEmployeeCode = filters.targetEmployeeCode;

  const isAdminOrHr = role === 'admin' || role === 'super_admin' || role === 'hr';
  const isManager = role === 'manager';
  const isEmployee = role === 'employee';

  // Build the base roster query
  let rosterQuery = `SELECT employee_id, employee_code, employee_name, department
     FROM employees
     WHERE LOWER(COALESCE(status, 'active')) NOT IN ('inactive', 'terminated')`;
  const rosterParams: any[] = [];

  if (!isAdminOrHr) {
    // Non-admin/HR: scope to department (manager) or own record (employee)
    if (isManager) {
      if (!department) return {
        date,
        timezone: ATTENDANCE_TIMEZONE,
        lateAfter: LATE_AFTER,
        counts: { present: 0, late: 0, absent: 0, onLeave: 0, notMarked: 0, total: 0, rate: 0 },
        departments: [],
        roster: [],
        leaves: [],
        leaveSummary: { pending: 0, approved: 0, rejected: 0 },
      };
      rosterQuery += ` AND department = ?`;
      rosterParams.push(department);
    } else if (isEmployee) {
      rosterQuery += ` AND employee_id = ?`;
      rosterParams.push(employeeId);
    }
  }

  // Admin/HR targeting a specific employee for review context
  if (isAdminOrHr) {
    if (targetEmployeeId) {
      rosterQuery += ` AND employee_id = ?`;
      rosterParams.push(targetEmployeeId);
    } else if (targetEmployeeCode) {
      rosterQuery += ` AND employee_code = ?`;
      rosterParams.push(targetEmployeeCode);
    }
  }

  const rosterRows = await safeAll('admin roster', () =>
    db.all<RosterRow[]>(rosterQuery, ...rosterParams)
  );

  const attendanceRows = await safeAll('admin attendance', () =>
    db.all<AttendanceRow[]>('SELECT * FROM attendance WHERE work_date = ?', date)
  );
  const leaveRows = await safeAll('admin leave queue', () =>
    db.all<LeaveRow[]>('SELECT * FROM leave_requests ORDER BY created_at DESC LIMIT 200')
  );

  const leaves = leaveRows.map(mapLeave);
  const attendance = attendanceRows.map(mapAttendance);

  const attendanceByEmployee = new Map<string, AttendanceRecord>();
  const attendanceByName = new Map<string, AttendanceRecord>();
  for (const record of attendance) {
    if (record.employeeId) attendanceByEmployee.set(record.employeeId, record);
    attendanceByName.set(record.employeeName, record);
  }

  const approvedToday = leaves.filter(
    (leave) => leave.status === 'Approved' && leaveCoversDate(leave, date)
  );

  const roster: AttendanceRosterRow[] = rosterRows.map((row) => {
    const employeeId = normalizeId(row.employee_id) ?? row.employee_code;
    const record =
      attendanceByEmployee.get(employeeId) ?? attendanceByName.get(row.employee_name);
    const leave = approvedToday.find(
      (item) => item.employeeId === employeeId || item.employeeName === row.employee_name
    );

    const status: AttendanceStatus = record
      ? record.status
      : leave
        ? 'On Leave'
        : 'Absent';

    return {
      employeeId,
      employeeCode: row.employee_code,
      employeeName: row.employee_name,
      department: asText(row.department) ?? 'Unassigned',
      status,
      checkInTime: record?.checkInTime ?? null,
      checkInAt: record?.checkInAt ?? null,
      verificationMethod: record?.verificationMethod ?? null,
      leaveType: leave?.leaveType ?? null,
    };
  });

  // Include attendance/leave rows from accounts without an employee record
  const knownEmployees = new Set(rosterRows.map((row) => normalizeId(row.employee_id)));
  const knownNames = new Set(rosterRows.map((row) => row.employee_name));
  for (const record of attendance) {
    if (record.employeeId && knownEmployees.has(record.employeeId)) continue;
    if (knownNames.has(record.employeeName)) continue;
    knownNames.add(record.employeeName);
    roster.push({
      employeeId: record.employeeId ?? `user:${record.id}`,
      employeeCode: record.employeeCode ?? '—',
      employeeName: record.employeeName,
      department: record.department,
      status: record.status,
      checkInTime: record.checkInTime,
      checkInAt: record.checkInAt,
      verificationMethod: record.verificationMethod,
      leaveType: null,
    });
  }

  // Apply department filter for org-wide viewers (admin/HR)
  const baseRoster = department && isAdminOrHr
    ? roster.filter((row) => row.department === department)
    : roster;

  const counts = {
    present: baseRoster.filter((row) => row.status === 'Present').length,
    late: baseRoster.filter((row) => row.status === 'Late').length,
    absent: baseRoster.filter((row) => row.status === 'Absent').length,
    onLeave: baseRoster.filter((row) => row.status === 'On Leave').length,
    notMarked: baseRoster.filter((row) => row.status === 'Absent').length,
    total: baseRoster.length,
    rate: 0,
  };
  counts.rate =
    counts.total === 0 ? 0 : Math.round(((counts.present + counts.late) / counts.total) * 100);

  const visibleRoster =
    statusFilter && ['Present', 'Late', 'Absent', 'On Leave'].includes(statusFilter)
      ? baseRoster.filter((row) => row.status === statusFilter)
      : baseRoster;

  const departments = Array.from(
    new Set(
      roster
        .map((row) => row.department)
        .filter((value): value is string => Boolean(value))
    )
  ).sort((a, b) => a.localeCompare(b));

  const visibleLeaves = department
    ? leaves.filter((leave) => leave.department === department)
    : leaves;

  return {
    date,
    timezone: ATTENDANCE_TIMEZONE,
    lateAfter: LATE_AFTER,
    counts,
    departments,
    roster: visibleRoster,
    leaves: visibleLeaves,
    leaveSummary: {
      pending: leaves.filter((leave) => leave.status === 'Pending').length,
      approved: leaves.filter((leave) => leave.status === 'Approved').length,
      rejected: leaves.filter((leave) => leave.status === 'Rejected').length,
    },
  };
}

/** Guard used by the admin route to make sure the date filter is sane. */
export function safeDateFilter(value: string | null): string | null {
  return asDateKey(value);
}
