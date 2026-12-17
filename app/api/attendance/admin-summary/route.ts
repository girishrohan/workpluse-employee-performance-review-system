import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDataScope } from '@/lib/auth/scope';
import { getAdminAttendance } from '@/lib/attendance/service';
import { attendanceErrorResponse } from '@/lib/attendance/http';

/** Attendance tracker (org-wide for admins/HR, department-scoped for managers). */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'super_admin', 'hr', 'manager']);
  if (auth.response) return auth.response;

  try {
    const params = request.nextUrl.searchParams;
    const requestedDepartment = params.get('department');

    let department = requestedDepartment;
    if (auth.session.role === 'manager') {
      const scope = await getDataScope({ role: auth.session.role, employeeCode: auth.session.employeeCode });
      department = scope.department ?? '__no_department__';
    }

    return NextResponse.json(
      await getAdminAttendance({
        date: params.get('date'),
        department,
        status: params.get('status'),
      })
    );
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
