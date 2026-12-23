import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getMyAttendance } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

export const dynamic = 'force-dynamic';

/** Personal attendance + leave calendar for employees and HR partners. */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['employee', 'hr', 'manager']);
  if (auth.response) return auth.response;

  try {
    const month = request.nextUrl.searchParams.get('month');
    return NextResponse.json(await getMyAttendance(auth.session, month));
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
