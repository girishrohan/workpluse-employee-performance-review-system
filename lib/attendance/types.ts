/**
 * Shared attendance + leave types.
 *
 * This module is deliberately free of `server-only` imports so client
 * components can reuse the exact shapes the route handlers return.
 */

export type AttendanceStatus = 'Present' | 'Late' | 'Absent' | 'On Leave';

export type LeaveType =
  | 'Annual'
  | 'Sick'
  | 'Casual'
  | 'Unpaid'
  | 'Parental'
  | 'Bereavement';

export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';

export const LEAVE_TYPES: readonly LeaveType[] = [
  'Annual',
  'Sick',
  'Casual',
  'Unpaid',
  'Parental',
  'Bereavement',
] as const;

/** Paid allowances are counted in working days per calendar year. */
export const LEAVE_ALLOWANCES: Record<LeaveType, number> = {
  Annual: 18,
  Sick: 10,
  Casual: 6,
  Unpaid: 0,
  Parental: 0,
  Bereavement: 5,
};

export interface AttendanceRecord {
  id: string;
  employeeId: string | null;
  employeeCode: string | null;
  employeeName: string;
  department: string;
  workDate: string;
  checkInAt: string;
  checkInTime: string;
  checkOutAt: string | null;
  checkOutTime: string | null;
  workingHours: number | null;
  shiftFlag: string | null;
  shiftStatus: string | null;
  status: AttendanceStatus;
  verificationMethod: string;
  faceConfidence: number | null;
  notes: string | null;
  createdAt: string | null;
}

export interface LeaveRequestRecord {
  id: string;
  employeeId: string | null;
  employeeCode: string | null;
  employeeName: string;
  department: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  reviewedByName: string | null;
  reviewerNote: string | null;
  reviewedAt: string | null;
  createdAt: string | null;
}

export interface LeaveBalance {
  leaveType: LeaveType;
  allowance: number;
  approved: number;
  pending: number;
  remaining: number;
}

export interface AttendanceTotals {
  present: number;
  late: number;
  absent: number;
  onLeave: number;
  notMarked: number;
  total: number;
  rate: number;
}

export interface MyAttendancePayload {
  month: string;
  timezone: string;
  lateAfter: string;
  workDate: string;
  todayRecord: AttendanceRecord | null;
  records: AttendanceRecord[];
  leaves: LeaveRequestRecord[];
  balances: LeaveBalance[];
  summary: AttendanceTotals;
}

export interface AttendanceRosterRow {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  status: AttendanceStatus;
  checkInTime: string | null;
  checkInAt: string | null;
  verificationMethod: string | null;
  leaveType: LeaveType | null;
}

export interface AdminAttendancePayload {
  date: string;
  timezone: string;
  lateAfter: string;
  counts: AttendanceTotals;
  departments: string[];
  roster: AttendanceRosterRow[];
  leaves: LeaveRequestRecord[];
  leaveSummary: { pending: number; approved: number; rejected: number };
}
