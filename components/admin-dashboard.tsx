"use client";

import Link from "next/link";
import useSWR from "swr";
import { Activity, ArrowRight, Building2, CalendarClock, Clock3, Settings, ShieldCheck, Users } from "lucide-react";

const fetcher = (url: string) => fetch(url).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Failed"); return d; });

export function AdminDashboard({ fullName }: { fullName?: string }) {
  const { data: usersData } = useSWR<{ users: any[] }>("/api/admin/users", fetcher);
  const { data: attendanceData } = useSWR<any>("/api/attendance/admin-summary", fetcher);
  const { data: workspaceData } = useSWR<any>("/api/workspace?type=all", fetcher);

  const users = usersData?.users ?? [];
  const employees = workspaceData?.employees ?? [];
  const cycles = workspaceData?.cycles ?? [];
  const activeUsers = users.filter((u: any) => Number(u.is_active ?? 1) === 1).length;
  const admins = users.filter((u: any) => u.role === "admin" || u.role === "super_admin").length;
  const attendance = attendanceData?.summary;
  const presentToday = attendance?.present ?? attendance?.presentToday ?? 0;

  const cards = [
    { label: "Total users", value: users.length, foot: `${activeUsers} active · ${admins} admins`, icon: <Users size={18} />, accent: "teal" },
    { label: "Employees in directory", value: employees.length, foot: "Organization records", icon: <Building2 size={18} />, accent: "navy" },
    { label: "Present today", value: presentToday, foot: "Organization attendance", icon: <Clock3 size={18} />, accent: "amber" },
    { label: "Review cycles", value: cycles.length, foot: "Workspace cycles configured", icon: <CalendarClock size={18} />, accent: "plum" },
  ];

  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <span className="welcome-kicker"><ShieldCheck size={14} /> SYSTEM ADMINISTRATION</span>
          <h2>Welcome back{fullName ? `, ${fullName.split(" ")[0]}` : ""}. Your system is in view.</h2>
          <p>Manage users, roles, organization operations, and system settings. Recruitment pipelines are managed by HR.</p>
          <Link href="/settings" className="banner-link">Open settings <ArrowRight size={15} /></Link>
        </div>
        <div className="welcome-art" aria-hidden="true"><span className="welcome-ring ring-one" /><span className="welcome-ring ring-two" /><span className="welcome-ring ring-three" /><div className="welcome-mark">W</div></div>
      </section>

      <section className="metric-grid">
        {cards.map((c) => (
          <article key={c.label} className={`metric-card metric-${c.accent}`}>
            <div className="metric-top"><span>{c.label}</span><span className="metric-icon">{c.icon}</span></div>
            <div className="metric-value-row"><strong>{String(c.value)}</strong></div>
            <p>{c.foot}</p>
          </article>
        ))}
      </section>

      <div className="dashboard-grid">
        <section className="panel dashboard-panel">
          <div className="panel-toolbar"><div><h2>Administration</h2><p>System controls and governance</p></div></div>
          <div className="cycle-list cycle-list-compact">
            <Link className="cycle-row" href="/settings"><div className="cycle-icon"><Settings size={17} /></div><div className="cycle-info"><h3>System settings</h3><p>Security, integrations, retention, and audit logs</p></div><ArrowRight size={16} /></Link>
            <Link className="cycle-row" href="/settings#users"><div className="cycle-icon"><Users size={17} /></div><div className="cycle-info"><h3>Users & roles</h3><p>Provision, deactivate, and assign roles</p></div><ArrowRight size={16} /></Link>
            <Link className="cycle-row" href="/attendance"><div className="cycle-icon"><Clock3 size={17} /></div><div className="cycle-info"><h3>Attendance operations</h3><p>Organization-wide attendance and leave oversight</p></div><ArrowRight size={16} /></Link>
            <Link className="cycle-row" href="/employees"><div className="cycle-icon"><Building2 size={17} /></div><div className="cycle-info"><h3>Employee directory</h3><p>Org structure and employee records</p></div><ArrowRight size={16} /></Link>
          </div>
        </section>

        <section className="panel dashboard-panel">
          <div className="panel-toolbar"><div><h2>Recent users</h2><p>Accounts in the system</p></div><Link className="text-link" href="/settings#users">Manage users <ArrowRight size={15} /></Link></div>
          {users.length ? (
            <div className="feedback-list">
              {users.slice(0, 6).map((u: any) => (
                <div className="feedback-item" key={u.id}>
                  <span className="person-avatar">{String(u.full_name || u.email || "?").slice(0,1).toUpperCase()}</span>
                  <div className="feedback-copy"><strong>{u.full_name || u.email}</strong><span>{u.email}</span></div>
                  <span className={`status-pill ${Number(u.is_active ?? 1) === 1 ? "status-active" : "status-danger"}`}><i />{u.role}</span>
                </div>
              ))}
            </div>
          ) : <div className="empty-state"><span className="empty-state-icon"><Activity size={19} /></span><h3>No users loaded</h3><p>Open Settings to manage users.</p></div>}
        </section>
      </div>
    </>
  );
}
