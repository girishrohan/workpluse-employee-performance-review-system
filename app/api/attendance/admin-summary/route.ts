import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getAdminAttendance } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

/** Organization-wide attendance tracker with leave review queues. */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['admin','super_admin']);
  if (auth.response) return auth.response;

  try {
    const params = request.nextUrl.searchParams;
    return NextResponse.json(
      await getAdminAttendance({
        date: params.get('date'),
        department: params.get('department'),
        status: params.get('status'),
      })
    );
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
