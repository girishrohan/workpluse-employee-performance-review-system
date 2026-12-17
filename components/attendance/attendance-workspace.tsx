"use client";

import { useState } from "react";
import { CalendarCheck2, CalendarDays, Users } from "lucide-react";
import { PersonalAttendance } from "@/components/attendance/personal-attendance";
import { AdminAttendanceTracker } from "@/components/attendance/admin-attendance-tracker";
import type { UserRole } from "@/lib/auth/types";
import { canMarkAttendance, canApplyLeave, canReviewLeave } from "@/lib/auth/roles";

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
  const showPersonal = canMarkAttendance(role) || canApplyLeave(role);
  const showTeam = role === "manager" || role === "hr" || role === "admin" || role === "super_admin";
  const defaultTab: Tab = showPersonal ? "my" : "team";
  const [tab, setTab] = useState<Tab>(defaultTab);

  const tabs: Array<{ id: Tab; label: string; icon: typeof CalendarDays; show: boolean }> = [
    { id: "my", label: "My Attendance", icon: CalendarCheck2, show: showPersonal },
    { id: "leave", label: "Leave Requests", icon: CalendarDays, show: showPersonal },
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
        <AdminAttendanceTracker canReviewLeaves={canReviewLeave(role)} />
      ) : (
        <PersonalAttendance
          employeeName={employeeName}
          employeeCode={employeeCode}
          section={tab === "leave" ? "leave" : "attendance"}
          showHeading={visibleTabs.length <= 1}
        />
      )}
    </div>
  );
}
