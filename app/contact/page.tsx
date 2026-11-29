import type { Metadata } from "next";
import Link from "next/link";
import { Mail, Phone } from "lucide-react";
import { InfoPage } from "@/components/info-page";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Contact WorkPulse",
  description: "Get in touch with the WorkPulse team for questions about your workspace, reviews, or account access.",
  path: "/contact",
});

export default function ContactPage() {
  return (
    <InfoPage
      eyebrow="CONTACT"
      title="We're here to help."
      intro="Use the details below to reach the team. For account access, ask your workspace administrator to invite you."
    >
      <div className="contact-grid">
        <div className="contact-card">
          <strong>Email support</strong>
          <p>For product questions, account help, or feedback.</p>
          <a href="mailto:hello@workpulse.app">
            <Mail size={14} aria-hidden="true" /> hello@workpulse.app
          </a>
        </div>
        <div className="contact-card">
          <strong>Call us</strong>
          <p>Monday to Friday, 9:00–17:00 UTC.</p>
          <a href="tel:+18005550142">
            <Phone size={14} aria-hidden="true" /> +1 (800) 555-0142
          </a>
        </div>
      </div>
      <h2>Before you write</h2>
      <p>
        Many access questions are answered on the <Link href="/help">help center</Link>. If you cannot sign in,
        include the email address on your account and the role you expected to have.
      </p>
    </InfoPage>
  );
}
