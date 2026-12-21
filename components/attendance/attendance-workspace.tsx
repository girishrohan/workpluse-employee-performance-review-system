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
  const isAdmin = role === "admin" || role === "super_admin";
  const isHR = role === "hr";
  const isManager = role === "manager";
  const canViewTeam = canViewOrgAttendance(role);

  const showMyTab = !isAdmin; // Employee, HR, Manager all get personal attendance
  const showTeamTab = (isManager || isAdmin) && canViewTeam; // Manager + Admin get team tab
  const showPendingLeaves = isAdmin || isHR; // Admin + HR get pending leave requests

  const [tab, setTab] = useState<Tab>(
    isAdmin ? "team" : isManager ? "my" : "my"
  );

  const tabs: Array<{ id: Tab; label: string; icon: typeof CalendarDays; show: boolean; badge?: number }> = [
    { id: "my", label: "My Attendance", icon: CalendarCheck2, show: showMyTab },
    { id: "leave", label: "Leave Requests", icon: CalendarDays, show: showMyTab },
    { id: "team", label: "Team Attendance", icon: Users, show: showTeamTab },
    { id: "pending-leaves", label: "Pending Leave Requests", icon: CalendarDays, show: showPendingLeaves },
  ];

  return (
    <div className="attendance-workspace">
      {tab === "team" || tab === "pending-leaves" ? (
        <AdminAttendanceTracker role={role} employeeName={employeeName} employeeCode={employeeCode} />
      ) : (
        <PersonalAttendance employeeName={employeeName} employeeCode={employeeCode} />
      )}
    </div>
  );
}
