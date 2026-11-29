import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { InfoPage } from "@/components/info-page";
import { pageMetadata } from "@/lib/seo";

type LegalPage = {
  title: string;
  description: string;
  intro: string;
  sections: { heading: string; paragraphs: string[] }[];
};

const legalPages: Record<string, LegalPage> = {
  privacy: {
    title: "Privacy Policy",
    description: "How WorkPulse handles account details, employee records, and review feedback.",
    intro: "We keep your workspace private. This policy explains what we store, why we store it, and how to ask for changes.",
    sections: [
      {
        heading: "What we store",
        paragraphs: [
          "WorkPulse stores account details such as your name, email address, role, and a password hash. Workspace administrators and HR partners can also add employee records and review assessments.",
        ],
      },
      {
        heading: "How we use data",
        paragraphs: [
          "We use this information only to run the workspace: sign you in, enforce roles, show review cycles and feedback, and keep a record of changes. We do not sell workspace data or use employee records for advertising.",
        ],
      },
      {
        heading: "Access and retention",
        paragraphs: [
          "Access is limited by role. Administrators can remove accounts and records; removed data is deleted from the active workspace. Backups, where configured, follow the same retention schedule as the production database.",
        ],
      },
      {
        heading: "Your choices",
        paragraphs: [
          "You can update your profile and password from your account settings. For data export or deletion requests, contact us through the <contact page>.",
        ],
      },
    ],
  },
  terms: {
    title: "Terms of Service",
    description: "The terms that govern use of the WorkPulse performance review workspace.",
    intro: "By using WorkPulse, you agree to use it lawfully, protect your credentials, and respect the privacy of the people whose records you can see.",
    sections: [
      {
        heading: "Your account",
        paragraphs: [
          "You are responsible for keeping your sign-in details confidential and for notifying your administrator if you believe your account has been misused.",
        ],
      },
      {
        heading: "Workspace content",
        paragraphs: [
          "You retain ownership of the employee information and feedback you enter. You grant WorkPulse only the rights needed to store and display that content inside your workspace.",
        ],
      },
      {
        heading: "Acceptable use",
        paragraphs: [
          "Do not attempt to bypass role restrictions, access another person's records without permission, or interfere with the service for other users.",
        ],
      },
      {
        heading: "Availability",
        paragraphs: [
          "We aim to keep the service available, but reviews and records can be affected by maintenance or factors outside our control. Keep important documents backed up according to your organization's policy.",
        ],
      },
    ],
  },
  cookies: {
    title: "Cookie Policy",
    description: "Which cookies WorkPulse uses and why.",
    intro: "WorkPulse uses a small number of cookies to keep you signed in and to keep the workspace secure.",
    sections: [
      {
        heading: "Session cookie",
        paragraphs: [
          "A signed session cookie identifies your authenticated session. It is required for sign-in and role-based access; without it, protected pages redirect to the login screen.",
        ],
      },
      {
        heading: "Security cookies",
        paragraphs: [
          "We may set short-lived cookies to protect against cross-site request forgery and to remember security-related preferences. These do not track you across other websites.",
        ],
      },
      {
        heading: "Analytics",
        paragraphs: [
          "WorkPulse does not set advertising cookies and does not sell browsing data. If analytics are enabled for a deployment, they are configured by the workspace owner and described separately.",
        ],
      },
    ],
  },
  security: {
    title: "Security",
    description: "How WorkPulse protects accounts, sessions, and review data.",
    intro: "Security is built into the way WorkPulse handles sign-in, sessions, and role checks.",
    sections: [
      {
        heading: "Passwords",
        paragraphs: [
          "Passwords are stored as salted hashes, never as plain text. Password-change and reset links are single-use and expire automatically.",
        ],
      },
      {
        heading: "Sessions",
        paragraphs: [
          "Sessions are signed and expire after a fixed window. Changing your password invalidates earlier sessions, and sign-out ends the session on the server.",
        ],
      },
      {
        heading: "Access control",
        paragraphs: [
          "Pages and API routes check roles before returning data. Employees see their own profile and feedback; administrators and HR partners can manage people, cycles, and assessments.",
        ],
      },
      {
        heading: "Reporting a concern",
        paragraphs: [
          "If you believe your account or workspace has been compromised, contact us through the <contact page> and ask your administrator to reset access immediately.",
        ],
      },
    ],
  },
};

export function generateStaticParams() {
  return Object.keys(legalPages).map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = legalPages[slug];
  if (!page) return pageMetadata({ title: "Page not found", description: "This page does not exist.", path: "/legal", noIndex: true });

  return pageMetadata({
    title: page.title,
    description: page.description,
    path: `/legal/${slug}`,
  });
}

export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = legalPages[slug];
  if (!page) notFound();

  return (
    <InfoPage eyebrow="LEGAL" title={page.title} intro={page.intro}>
      <p className="info-updated">Last reviewed: January 2026</p>
      {page.sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph}>
              {paragraph.split("<contact page>")[0]}
              {paragraph.includes("<contact page>") && <Link href="/contact">contact page</Link>}
              {paragraph.includes("<contact page>") && paragraph.split("<contact page>")[1]}
            </p>
          ))}
        </section>
      ))}
    </InfoPage>
  );
}
