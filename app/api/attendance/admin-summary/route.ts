import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getAdminAttendance } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

export const dynamic = 'force-dynamic';

/** Attendance tracker: org-wide for admins/HR, department-scoped for managers,
 * self-scoped for employees. */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['admin','super_admin','hr','manager','employee']);
  if (auth.response) return auth.response;

  try {
    const params = request.nextUrl.searchParams;
    return NextResponse.json(
      await getAdminAttendance({
        date: params.get('date'),
        department: params.get('department'),
        status: params.get('status'),
        role: auth.session.role,
        employeeCode: auth.session.employeeCode,
        employeeId: auth.session.userId,
        targetEmployeeId: params.get('target_employee_id') || undefined,
        targetEmployeeCode: params.get('target_employee_code') || undefined,
      })
    );
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
