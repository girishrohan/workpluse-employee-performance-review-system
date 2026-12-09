import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { applyLeave } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

/** Submit a leave request. Employees and HR partners only. */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['employee', 'hr', 'manager']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const leave = await applyLeave(auth.session, {
      leaveType: body?.leaveType ?? body?.leave_type,
      startDate: body?.startDate ?? body?.start_date,
      endDate: body?.endDate ?? body?.end_date,
      reason: body?.reason,
    });
    return NextResponse.json(
      { leave, message: 'Leave request submitted for administrator review.' },
      { status: 201 }
    );
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
