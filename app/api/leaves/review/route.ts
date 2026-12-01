import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { reviewLeave } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

/** Approve or reject a pending leave request. Administrators only. */
export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser(['admin']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const leave = await reviewLeave(auth.session, {
      leaveId: body?.leaveId ?? body?.leave_id,
      status: body?.status,
      note: body?.note ?? body?.reviewerNote ?? body?.reviewer_note,
    });
    return NextResponse.json({
      leave,
      message:
        leave.status === 'Approved'
          ? `${leave.employeeName}'s leave was approved.`
          : `${leave.employeeName}'s leave was rejected.`,
    });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
