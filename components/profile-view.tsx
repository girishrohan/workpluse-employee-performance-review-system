"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Check,
  ClipboardCheck,
  Cog,
  Save,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { ROLE_LABELS } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";
import type { ProfileFeedback, ProfilePerson, ProfileSummary } from "@/lib/profile/types";

const DATE_FORMATTER = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "WP";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? "" : "";
  return `${first}${last}`.toUpperCase() || "WP";
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const raw = String(value).trim();
  if (!raw) return "—";

  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T12:00:00Z`)
    : new Date(raw);

  return Number.isNaN(date.getTime()) ? "—" : DATE_FORMATTER.format(date);
}

function scoreTone(score: number): string {
  return score >= 80 ? "score-high" : score >= 60 ? "score-mid" : "score-low";
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="profile-detail">
      <span>{label}</span>
      <strong>{value || "—"}</strong>
    </div>
  );
}

function PersonLine({ person, emptyLabel }: { person: ProfilePerson | null; emptyLabel: string }) {
  if (!person) return <span className="profile-muted">{emptyLabel}</span>;
  return (
    <span className="profile-person-line">
      <strong>{person.name}</strong>
      {person.code && <small>{person.code}</small>}
      {person.jobTitle && <small>{person.jobTitle}</small>}
    </span>
  );
}

export function ProfileView({
  email,
  fullName,
  role,
  employeeCode,
  summary,
}: {
  email: string;
  fullName: string;
  role: UserRole;
  employeeCode: string | null;
  summary: ProfileSummary;
}) {
  const router = useRouter();
  const [profileName, setProfileName] = useState(fullName);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const displayName = profileName.trim() || fullName || email.split("@")[0];
  const employee = summary.employee;
  const latestFeedback: ProfileFeedback | undefined = summary.feedback[0];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);

    const nextName = profileName.trim();
    if (!nextName) {
      setFeedback({ tone: "error", message: "Enter your full name." });
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: nextName }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "We couldn't update your details.");
      }

      setFeedback({ tone: "success", message: "Your profile details were updated." });
      router.refresh();
    } catch (error) {
      setFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "We couldn't update your details.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="page-heading profile-heading">
        <div>
          <p className="eyebrow">YOUR IDENTITY</p>
          <h1>Your work, at a glance.</h1>
          <p>Personal details, reporting context, and the feedback that shapes your growth.</p>
        </div>
        <Link className="button button-outline" href="/settings">
          <Cog size={15} />
          Account settings
        </Link>
      </section>

      <section className="profile-hero" aria-label="Profile summary">
        <div className="profile-hero-avatar" aria-hidden="true">{initials(displayName)}</div>
        <div className="profile-hero-copy">
          <p className="eyebrow eyebrow-light">WORKPULSE PROFILE</p>
          <h2>{displayName}</h2>
          <div className="profile-hero-meta">
            <span><UserRound size={14} aria-hidden="true" />{email}</span>
            <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
            {employeeCode && <span className="profile-code-chip">{employeeCode}</span>}
          </div>
        </div>
        <a className="button button-primary" href="#personal-details">
          Edit details
          <ArrowUpRight size={15} />
        </a>
      </section>

      {feedback && (
        <div
          className={`settings-feedback form-alert-${feedback.tone}`}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          {feedback.tone === "success" ? <Check size={16} /> : <ShieldCheck size={16} />}
          <span>{feedback.message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setFeedback(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      <div className="profile-grid">
        <div className="profile-column">
          <section className="panel profile-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">WORK DETAILS</p>
                <h2>Your place in the team</h2>
                <p>Role and reporting information from your employee record.</p>
              </div>
              <span className="panel-icon"><Users size={19} /></span>
            </div>
            <div className="profile-detail-grid">
              <Detail label="Department" value={employee?.department ?? "Not linked"} />
              <Detail label="Designation" value={employee?.jobTitle ?? "Not assigned"} />
              <Detail label="Employee code" value={employee?.code ?? employeeCode ?? "Not linked"} />
              <Detail label="Employment status" value={employee?.status ?? "Active account"} />
              <Detail label="Start date" value={formatDate(employee?.hireDate)} />
              <Detail
                label="Experience"
                value={
                  employee
                    ? `${employee.experienceYears} ${employee.experienceYears === 1 ? "year" : "years"}`
                    : "—"
                }
              />
            </div>
          </section>

          <section className="panel profile-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">REVIEW SNAPSHOT</p>
                <h2>Your feedback, in focus</h2>
                <p>A private summary of the reviews shared with you.</p>
              </div>
              <span className="panel-icon"><Activity size={19} /></span>
            </div>
            <div className="review-snapshot">
              <div className="review-score">
                <strong>{summary.averageScore === null ? "—" : summary.averageScore.toFixed(1)}</strong>
                <span>Average score</span>
              </div>
              <div className="review-snapshot-copy">
                <h3>
                  {summary.feedback.length
                    ? `${summary.feedback.length} ${summary.feedback.length === 1 ? "review" : "reviews"} on record`
                    : "No reviews recorded yet"}
                </h3>
                <p>
                  {latestFeedback
                    ? `Latest: ${latestFeedback.cycleName} · ${formatDate(latestFeedback.createdAt)}`
                    : "Your review history will appear here when feedback is ready."}
                </p>
              </div>
              <Link className="button button-outline button-sm" href="/assessments">
                View feedback
                <ArrowUpRight size={14} />
              </Link>
            </div>

            {summary.feedback.length > 0 && (
              <div className="profile-feedback-list">
                {summary.feedback.slice(0, 3).map((item) => (
                  <article className="profile-feedback-item" key={item.id}>
                    <span className="person-avatar" aria-hidden="true"><ClipboardCheck size={15} /></span>
                    <div className="profile-feedback-copy">
                      <strong>{item.cycleName}</strong>
                      <span>{item.reviewer} · {formatDate(item.createdAt)}</span>
                      <p>{item.feedback || "No written feedback was added to this review."}</p>
                    </div>
                    <span className={`score-chip ${scoreTone(item.score)}`}>{item.score.toFixed(0)}</span>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        <div className="profile-column">
          <section className="panel profile-panel" id="personal-details">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">PERSONAL DETAILS</p>
                <h2>How you appear</h2>
                <p>Keep your workspace name current.</p>
              </div>
              <span className="panel-icon"><UserRound size={19} /></span>
            </div>
            <form className="data-form profile-form" onSubmit={handleSubmit}>
              <label className="field field-wide">
                <span>Full name</span>
                <input
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                  maxLength={120}
                  required
                  placeholder="Jordan Lee"
                />
              </label>
              <label className="field field-wide">
                <span>Email address</span>
                <input value={email} readOnly disabled />
              </label>
              <label className="field field-wide">
                <span>Employee code</span>
                <input value={employee?.code ?? employeeCode ?? "Not linked"} readOnly disabled />
              </label>
              <div className="form-actions">
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={saving || !profileName.trim() || profileName.trim() === fullName}
                >
                  {saving ? "Saving…" : "Save details"}
                  <Save size={15} />
                </button>
              </div>
            </form>
          </section>

          <section className="panel profile-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">REPORTING LINE</p>
                <h2>Who you work with</h2>
                <p>Your manager and direct team, when linked.</p>
              </div>
              <span className="panel-icon"><Users size={19} /></span>
            </div>
            <div className="profile-reporting">
              <div className="profile-reporting-row">
                <span><ShieldCheck size={14} aria-hidden="true" /> Reporting manager</span>
                <PersonLine person={employee?.manager ?? null} emptyLabel="No manager assigned" />
              </div>
              <div className="profile-reporting-row">
                <span><Users size={14} aria-hidden="true" /> Direct reports</span>
                {employee?.directReports.length ? (
                  <div className="profile-report-list">
                    {employee.directReports.map((person) => (
                      <PersonLine key={person.code || person.name} person={person} emptyLabel="Team member" />
                    ))}
                  </div>
                ) : (
                  <span className="profile-muted">No direct reports</span>
                )}
              </div>
            </div>
          </section>

          <section className="panel profile-panel profile-quick-links">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">QUICK LINKS</p>
                <h2>Keep moving</h2>
              </div>
              <span className="panel-icon"><CalendarDays size={19} /></span>
            </div>
            <div className="profile-link-list">
              <Link href="/settings">
                <Cog size={16} aria-hidden="true" />
                <span><strong>Settings</strong><small>Security and workspace preferences</small></span>
                <ArrowUpRight size={15} />
              </Link>
              <Link href="/assessments">
                <ClipboardCheck size={16} aria-hidden="true" />
                <span><strong>My feedback</strong><small>Review scores and written notes</small></span>
                <ArrowUpRight size={15} />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
