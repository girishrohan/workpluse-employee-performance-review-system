import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage } from "@/components/info-page";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Help center",
  description: "Answers to common WorkPulse questions about sign-in, roles, review cycles, assessments, and privacy.",
  path: "/help",
});

const topics = [
  {
    question: "How do I sign in?",
    answer: "Use the email address your administrator added. If you forgot your password, use the Forgot password link on the sign-in page.",
  },
  {
    question: "What can each role do?",
    answer: "Administrators manage users, settings, people, cycles, and assessments. HR partners manage people and reviews. Team members see their own profile, cycles, and feedback.",
  },
  {
    question: "How do I reset a password?",
    answer: "Open the sign-in page, choose Forgot password, and follow the link sent to your account email. In local development the link is printed to the server console.",
  },
  {
    question: "Where do reviews live?",
    answer: "Administrators and HR partners create review cycles, then record assessments for employees. Team members can view their own feedback under Assessments.",
  },
  {
    question: "Who can see employee records?",
    answer: "Only administrators and HR partners can browse the people directory. A team member can see their own linked employee record on the profile page.",
  },
];

export default function HelpPage() {
  return (
    <InfoPage
      eyebrow="HELP CENTER"
      title="Answers for everyday WorkPulse questions."
      intro="Start here for sign-in, roles, reviews, and account basics. If you still need help, reach out through the contact page."
    >
      {topics.map((topic) => (
        <section key={topic.question}>
          <h2>{topic.question}</h2>
          <p>{topic.answer}</p>
        </section>
      ))}
      <h2>Still stuck?</h2>
      <p>
        Send the details to the team through the <Link href="/contact">contact page</Link>. Include the email
        address on your account and the page you were trying to open.
      </p>
    </InfoPage>
  );
}
