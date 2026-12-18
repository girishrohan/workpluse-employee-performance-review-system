import type { Metadata } from "next";
import { AttendanceWorkspace } from "@/components/attendance/attendance-workspace";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Attendance & leave",
  description: "Face-verified check-ins, leave applications, and calendar tracking in WorkPulse.",
  path: "/attendance",
  noIndex: true,
});

export default async function AttendancePage() {
  const session = await requirePageRole(["admin", "hr", "manager", "employee"]);

  return (
    <AttendanceWorkspace
      role={session.role}
      employeeName={session.fullName}
      employeeCode={session.employeeCode}
    />
  );
}
