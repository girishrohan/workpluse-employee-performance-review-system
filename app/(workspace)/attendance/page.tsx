import type { Metadata } from "next";
import { AdminAttendanceTracker } from "@/components/attendance/admin-attendance-tracker";
import { PersonalAttendance } from "@/components/attendance/personal-attendance";
import { requirePageRole } from "@/lib/auth/dal";
import { canViewOrgAttendance } from "@/lib/auth/roles";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Attendance & leave",
  description: "Face-verified check-ins, leave applications, and calendar tracking in WorkPulse.",
  path: "/attendance",
  noIndex: true,
});

export default async function AttendancePage() {
  const session = await requirePageRole(["admin", "hr", "manager", "employee"]);

  if (canViewOrgAttendance(session.role)) {
    return <AdminAttendanceTracker />;
  }

  return (
    <PersonalAttendance
      employeeName={session.fullName}
      employeeCode={session.employeeCode}
    />
  );
}
