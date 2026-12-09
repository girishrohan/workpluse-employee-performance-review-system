import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { listLeaves } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

/**
 * Role-aware leave listing. Administrators see the organization queue;
 * employees and HR partners only ever see their own requests.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
  if (auth.response) return auth.response;

  try {
    const status = request.nextUrl.searchParams.get('status');
    const result = await listLeaves(auth.session, { status });
    return NextResponse.json(result);
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
