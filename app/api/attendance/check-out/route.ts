import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { ATTENDANCE_TIMEZONE, checkOut } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

export const dynamic = 'force-dynamic';

/** Face-cam check-out for employees and HR partners. */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['employee', 'hr', 'manager']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await checkOut(auth.session, {
      faceVerified: body?.faceVerified === true,
      confidence: typeof body?.confidence === 'number' ? body.confidence : undefined,
    });

    return NextResponse.json({
      ...result,
      timezone: ATTENDANCE_TIMEZONE,
      message: result.alreadyMarked
        ? `You already checked out at ${result.record.checkOutTime}.`
        : `Checked out at ${result.record.checkOutTime}. Working hours: ${result.record.workingHours ?? 0}h.`,
    });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
