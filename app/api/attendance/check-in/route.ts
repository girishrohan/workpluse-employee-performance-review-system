import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { ATTENDANCE_TIMEZONE, LATE_AFTER, checkIn } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

export const dynamic = 'force-dynamic';

/** Face-cam check-in for employees and HR partners. */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['employee', 'hr', 'manager']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await checkIn(auth.session, {
      faceVerified: body?.faceVerified === true,
      confidence: typeof body?.confidence === 'number' ? body.confidence : undefined,
    });

    return NextResponse.json({
      ...result,
      timezone: ATTENDANCE_TIMEZONE,
      lateAfter: LATE_AFTER,
      message: result.alreadyMarked
        ? `You already checked in at ${result.record.checkInTime}.`
        : `Checked in at ${result.record.checkInTime} — ${result.record.status.toLowerCase()}.`,
    });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
