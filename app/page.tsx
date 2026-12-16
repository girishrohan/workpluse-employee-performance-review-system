import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight, Users, CalendarDays, ClipboardCheck, Activity, TrendingUp, Shield } from "lucide-react";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Performance reviews made human",
  description: "Run reviews, track attendance, and keep employee records in one place.",
  path: "/",
});

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="marketing-page">
      {/* Hero Section */}
      <section className="hero">
        <div className="hero-background" aria-hidden="true">
          <div className="hero-gradient" />
          <div className="hero-grid" />
        </div>

        <div className="hero-content">
          <div className="hero-badge">
            <Users className="badge-sparkle" size={14} />
            <span>For HR, managers, and employees</span>
          </div>

          <h1 className="hero-title">
            Employee reviews, without the spreadsheet mess.
          </h1>

          <p className="hero-description">
            Bring reviews, progress, and people into focus — all in one thoughtful workspace.
            WorkPulse gives managers and HR a simple place to run reviews and keep records straight.
          </p>

          <div className="hero-actions">
            <Link href="/auth/sign-up" className="button button-primary button-lg">
              <ArrowRight size={18} />
              <span>Create account</span>
            </Link>
            <Link href="/auth/login" className="button button-outline button-lg">
              <span>Sign in</span>
            </Link>
          </div>

          <p className="hero-trust">
            Role-based access. Your team's data stays in your workspace.
          </p>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="dashboard-preview">
            <div className="preview-header">
              <div className="preview-dots">
                <span /><span /><span />
              </div>
              <div className="preview-title">WorkPulse Dashboard</div>
            </div>
            <div className="preview-content">
              <div className="preview-metric">
                <span className="metric-label">Active Team</span>
                <span className="metric-value">12</span>
              </div>
              <div className="preview-metric">
                <span className="metric-label">Avg Score</span>
                <span className="metric-value score-high">87</span>
              </div>
              <div className="preview-metric">
                <span className="metric-label">Open Cycles</span>
                <span className="metric-value">2</span>
              </div>
              <div className="preview-chart">
                <div className="chart-bar" style={{ "--height": "45%" } as CSSProperties} />
                <div className="chart-bar" style={{ "--height": "72%" } as CSSProperties} />
                <div className="chart-bar" style={{ "--height": "38%" } as CSSProperties} />
                <div className="chart-bar" style={{ "--height": "85%" } as CSSProperties} />
                <div className="chart-bar" style={{ "--height": "61%" } as CSSProperties} />
                <div className="chart-bar" style={{ "--height": "92%" } as CSSProperties} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="features" id="features">
        <div className="features-header">
          <p className="features-eyebrow">WHAT IT COVERS</p>
          <h2>The basics, done well</h2>
        </div>

        <div className="features-grid">
          <article className="feature-card">
            <div className="feature-icon teal">
              <Users size={24} />
            </div>
            <h3>Employee directory</h3>
            <p>Keep names, roles, departments, and start dates in one list. Find people quickly.</p>
          </article>

          <article className="feature-card">
            <div className="feature-icon navy">
              <CalendarDays size={24} />
            </div>
            <h3>Review cycles</h3>
            <p>Create review cycles with clear windows. Draft, activate, and complete — on your timeline.</p>
          </article>

          <article className="feature-card">
            <div className="feature-icon amber">
              <ClipboardCheck size={24} />
            </div>
            <h3>Assessments</h3>
            <p>Capture thoughtful feedback with scores, written feedback, and reviewer context — all in one place.</p>
          </article>

          <article className="feature-card">
            <div className="feature-icon purple">
              <TrendingUp size={24} />
            </div>
            <h3>Team overview</h3>
            <p>Track team health at a glance. Average scores, pending reviews, and cycle progress — no spreadsheets needed.</p>
          </article>

          <article className="feature-card">
            <div className="feature-icon green">
              <Activity size={24} />
            </div>
            <h3>Attendance and leave</h3>
            <p>Track check-ins and leave requests alongside performance data.</p>
          </article>

          <article className="feature-card">
            <div className="feature-icon blue">
              <Shield size={24} />
            </div>
            <h3>Access controls</h3>
            <p>Each role sees what it should: admins manage the system, HR manages reviews, managers see their team.</p>
          </article>
        </div>
      </section>

      {/* How it works */}
      <section className="how-it-works" id="how-it-works">
        <div className="how-header">
          <p className="how-eyebrow">HOW IT WORKS</p>
          <h2>Getting started</h2>
        </div>

        <div className="steps">
          <div className="step">
            <div className="step-number">01</div>
            <div className="step-content">
              <h3>Create an account</h3>
              <p>Sign up with your work email. No credit card, no trial timer — just start.</p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">02</div>
            <div className="step-content">
              <h3>Add employees</h3>
              <p>Add employees with their role, department, and start date.</p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">03</div>
            <div className="step-content">
              <h3>Open a review cycle</h3>
              <p>Define review windows — quarterly, bi-annual, or custom. Activate when ready.</p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">04</div>
            <div className="step-content">
              <h3>Write reviews</h3>
              <p>Enter scores and written feedback for each person.</p>
            </div>
          </div>

          <div className="step">
            <div className="step-number">05</div>
            <div className="step-content">
              <h3>Follow progress</h3>
              <p>Check completion, averages, and pending reviews from the dashboard.</p>
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="cta">
        <div className="cta-content">
          <h2>Ready to get started?</h2>
          <p>Create an account and add your first employee.</p>
          <Link href="/auth/sign-up" className="button button-primary button-lg cta-button">
            <ArrowRight size={18} />
            <span>Start free — no credit card</span>
          </Link>
        </div>
      </section>

      </main>
      <SiteFooter />
    </>
  );
}