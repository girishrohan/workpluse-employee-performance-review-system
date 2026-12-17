import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Employee reviews, without the spreadsheet mess.",
  description: "WorkPulse gives managers and HR one place to run reviews and keep records straight.",
  path: "/",
});

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main className="marketing-page">
        {/* Hero — Settled posture: headline left-aligned, one sentence, two actions */}
        <section className="hero">
          <div className="hero-content">
            <h1 className="hero-title">Employee reviews, without the spreadsheet mess.</h1>
            <p className="hero-description">
              WorkPulse gives managers and HR one place to run reviews and keep records straight.
            </p>
            <div className="hero-actions">
              <Link href="/auth/sign-up" className="button button-primary button-lg">
                Get started <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/auth/login" className="button button-outline button-lg">Sign in</Link>
            </div>
          </div>
        </section>

        {/* One strong section — what the workspace actually shows */}
        <section className="work-section" id="work">
          <div className="work-frame">
            <div className="work-head">
              <h2 className="work-title">What you see when you open it</h2>
              <p className="work-lede">A people directory, review cycles, attendance, and tasks — each in its own view, each scoped to your role.</p>
            </div>
            <div className="work-list">
              <div className="work-item">
                <span className="work-number">01</span>
                <div>
                  <h3>People directory</h3>
                  <p>Names, roles, departments, and start dates in one roster. Editable by admins and HR; visible to managers and employees within scope.</p>
                </div>
              </div>
              <div className="work-item">
                <span className="work-number">02</span>
                <div>
                  <h3>Review cycles</h3>
                  <p>Set review windows, track self, peer, and manager feedback, then release results. HR owns calibration; managers rate their team.</p>
                </div>
              </div>
              <div className="work-item">
                <span className="work-number">03</span>
                <div>
                  <h3>Attendance</h3>
                  <p>Face-verified check-ins, leave requests, and a monthly calendar. Employees check in; admins review and approve leave.</p>
                </div>
              </div>
              <div className="work-item">
                <span className="work-number">04</span>
                <div>
                  <h3>Department tasks</h3>
                  <p>Managers assign tasks to their team. Each task links to an employee record and carries its own status and notes.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Closing band — one action */}
        <section className="close-band">
          <div className="close-copy">
            <h2 className="close-head">Ready to run your first review cycle?</h2>
            <p>Create an account and add your first employee.</p>
          </div>
          <div className="close-action">
            <Link href="/auth/sign-up" className="button button-primary button-lg">Get started</Link>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
