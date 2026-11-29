import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage } from "@/components/info-page";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "About WorkPulse",
  description: "Learn why WorkPulse exists: to make performance reviews clearer, calmer, and more useful for real teams.",
  path: "/about",
});

export default function AboutPage() {
  return (
    <InfoPage
      eyebrow="ABOUT WORKPULSE"
      title="Performance reviews should help people grow."
      intro="WorkPulse is a focused workspace for review cycles, employee records, and thoughtful feedback — without the noise of a full HR suite."
    >
      <h2>What we believe</h2>
      <p>
        A review is most useful when it is part of an ongoing conversation. We built WorkPulse to make
        that conversation easy to prepare, easy to find, and easy to act on.
      </p>
      <h2>What you get</h2>
      <ul>
        <li>A single people directory with roles, departments, and start dates.</li>
        <li>Review cycles with clear windows and statuses.</li>
        <li>Assessments that pair a score with written, specific feedback.</li>
        <li>Role-based access so people only see the records relevant to them.</li>
      </ul>
      <h2>Who it is for</h2>
      <p>
        Small and growing teams that want a calm, private place to run reviews. Administrators and HR
        partners manage the workspace; team members see their own profile and feedback.
      </p>
      <h2>Get started</h2>
      <p>
        Create a workspace from the <Link href="/auth/sign-up">sign-up page</Link>, or{" "}
        <Link href="/auth/login">sign in</Link> if your administrator has already invited you.
      </p>
    </InfoPage>
  );
}
