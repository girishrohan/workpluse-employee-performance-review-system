"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, Briefcase, CalendarClock, CheckCircle2, FileText, UserPlus, Users, XCircle } from "lucide-react";

type Dashboard = { total: number; newCount: number; shortlisted: number; interviewsScheduled: number; selected: number; rejected: number; recent: Array<{ id: string; full_name: string; preferred_role: string; preferred_department: string; status: string; created_at: string }> };
const fetcher = (url: string) => fetch(url).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "Failed"); return d; });

export function HrDashboard({ fullName }: { fullName?: string }) {
  const { data } = useSWR<{ dashboard: Dashboard }>("/api/recruitment/applications?summary=1", fetcher);
  const d = data?.dashboard;

  const cards = [
    { label: "Total applicants", value: d?.total ?? 0, foot: "Freshers who applied", icon: <Users size={18} />, accent: "teal" },
    { label: "New CVs", value: d?.newCount ?? 0, foot: "Awaiting HR review", icon: <FileText size={18} />, accent: "navy" },
    { label: "Interviews scheduled", value: d?.interviewsScheduled ?? 0, foot: "Upcoming interviews", icon: <CalendarClock size={18} />, accent: "amber" },
    { label: "Shortlisted / Selected", value: `${d?.shortlisted ?? 0} / ${d?.selected ?? 0}`, foot: `${d?.rejected ?? 0} rejected`, icon: <CheckCircle2 size={18} />, accent: "plum" },
  ];

  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <span className="welcome-kicker"><Briefcase size={14} /> HR RECRUITMENT & PEOPLE OPS</span>
          <h2>Welcome back{fullName ? `, ${fullName.split(" ")[0]}` : ""}. Your hiring pipeline is ready.</h2>
          <p>Review fresher applications, schedule interviews, and move candidates toward onboarding.</p>
          <Link href="/recruitment" className="banner-link">Open recruitment <ArrowRight size={15} /></Link>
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
          <div className="panel-toolbar"><div><h2>Recent applications</h2><p>Freshers who submitted a CV</p></div><Link className="text-link" href="/recruitment">All candidates <ArrowRight size={15} /></Link></div>
          {(d?.recent?.length ?? 0) > 0 ? (
            <div className="feedback-list">
              {d!.recent.map((a) => (
                <div className="feedback-item" key={a.id}>
                  <span className="person-avatar">{a.full_name.slice(0,1).toUpperCase()}</span>
                  <div className="feedback-copy"><strong>{a.full_name}</strong><span>{a.preferred_role} — {a.preferred_department}</span></div>
                  <span className={`status-pill ${a.status === "selected" ? "status-active" : a.status === "rejected" ? "status-danger" : a.status === "new" ? "status-pending" : "status-muted"}`}><i />{a.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state"><span className="empty-state-icon"><UserPlus size={19} /></span><h3>No applications yet</h3><p>Share the careers page to start receiving fresher CVs.</p><Link className="text-link" href="/careers" target="_blank">Open careers page <ArrowRight size={15} /></Link></div>
          )}
        </section>

        <section className="panel dashboard-panel">
          <div className="panel-toolbar"><div><h2>HR quick actions</h2><p>Recruitment and people operations</p></div></div>
          <div className="cycle-list cycle-list-compact">
            <Link className="cycle-row" href="/recruitment"><div className="cycle-icon"><Briefcase size={17} /></div><div className="cycle-info"><h3>Recruitment pipeline</h3><p>Review CVs, shortlist, and schedule interviews</p></div><ArrowRight size={16} /></Link>
            <Link className="cycle-row" href="/employees"><div className="cycle-icon"><Users size={17} /></div><div className="cycle-info"><h3>Employee directory</h3><p>Manage employee records and onboarding</p></div><ArrowRight size={16} /></Link>
            <Link className="cycle-row" href="/cycles"><div className="cycle-icon"><CalendarClock size={17} /></div><div className="cycle-info"><h3>Review cycles</h3><p>Plan performance review cadence</p></div><ArrowRight size={16} /></Link>
          </div>
        </section>
      </div>
    </>
  );
}
