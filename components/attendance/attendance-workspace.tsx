"use client";

import { useState } from "react";
import { CalendarCheck2, CalendarDays, Users } from "lucide-react";
import { PersonalAttendance } from "@/components/attendance/personal-attendance";
import { AdminAttendanceTracker } from "@/components/attendance/admin-attendance-tracker";
import { canViewOrgAttendance } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";

type Tab = "my" | "leave" | "team";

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

  const tabs: Array<{ id: Tab; label: string; icon: typeof CalendarDays; show: boolean }> = [
    { id: "my", label: "My Attendance", icon: CalendarCheck2, show: !isAdminOnlyView },
    { id: "leave", label: "Leave Requests", icon: CalendarDays, show: !isAdminOnlyView },
    { id: "team", label: "Team Attendance", icon: Users, show: showTeam },
  ];
  const visibleTabs = tabs.filter((t) => t.show);

  return (
    <div className="attendance-workspace">
      {visibleTabs.length > 1 && (
        <div className="attendance-tabs" role="tablist" aria-label="Attendance sections">
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`attendance-tab ${active ? "attendance-tab-active" : ""}`}
                onClick={() => setTab(t.id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {tab === "team" && showTeam ? (
        <AdminAttendanceTracker />
      ) : (
        <PersonalAttendance
          employeeName={employeeName}
          employeeCode={employeeCode}
        />
      )}
    </div>
  );
}
