import type { Metadata } from "next";
import { CareersApplyForm } from "@/components/careers-apply-form";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Careers — Apply to WorkPulse",
  description: "Freshers and candidates can apply to join WorkPulse. Submit your CV and interview details.",
  path: "/careers",
});

export default function CareersPage() {
  return (
    <main className="site-page">
      <SiteHeader />
      <section className="page-wrap" style={{ paddingTop: 32, paddingBottom: 48 }}>
        <div className="panel" style={{ maxWidth: 920, margin: "0 auto" }}>
          <p className="eyebrow">CAREERS</p>
          <h1 style={{ marginTop: 8 }}>Join WorkPulse</h1>
          <p style={{ marginTop: 8, maxWidth: 680, color: "var(--muted, #667085)" }}>
            We are looking for freshers and motivated candidates to join our team. Submit your CV and details below — our HR team will review your application and contact you by email.
          </p>
        </div>
        <div style={{ maxWidth: 920, margin: "20px auto 0" }}>
          <CareersApplyForm />
        </div>
      </section>
      <SiteFooter />
    </main>
  );
}
