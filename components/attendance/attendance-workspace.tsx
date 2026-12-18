"use client";

import { useState } from "react";
import { CalendarCheck2, CalendarDays, Users, ClockIcon } from "lucide-react";
import { PersonalAttendance } from "@/components/attendance/personal-attendance";
import { AdminAttendanceTracker } from "@/components/attendance/admin-attendance-tracker";
import { canViewOrgAttendance } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";

type Tab = "my" | "leave" | "team" | "pending-leaves";

export function AttendanceWorkspace({
  role,
  employeeName,
  employeeCode,
}: {
  role: UserRole;
  employeeName: string;
  employeeCode: string | null;
}) {
  const showTeam = canViewOrgAttendance(role);
  const isAdminOnlyView = role === "admin" || role === "super_admin";
  const [tab, setTab] = useState<Tab>(isAdminOnlyView ? "team" : "my");

  const tabs: Array<{ id: Tab; label: string; icon: typeof CalendarDays; show: boolean; badge?: number }> = [
    { id: "my", label: "My Attendance", icon: CalendarCheck2, show: !isAdminOnlyView },
    { id: "leave", label: "Leave Requests", icon: CalendarDays, show: !isAdminOnlyView },
    { id: "team", label: "Team Attendance", icon: Users, show: showTeam },
  ];

  return (
    <div className="attendance-workspace">
      <AdminAttendanceTracker role={role} employeeName={employeeName} employeeCode={employeeCode} />
    </div>
  );
}
