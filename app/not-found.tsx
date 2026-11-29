import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InfoPage } from "@/components/info-page";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Page not found",
  description: "The page you were looking for could not be found.",
  path: "/404",
  noIndex: true,
});

export default function NotFound() {
  return (
    <InfoPage
      eyebrow="ROUTE NOT FOUND"
      title="We couldn't find that page."
      intro="The link may be out of date, or the page may have moved. The routes below will get you back on track."
    >
      <p className="not-found-code" aria-hidden="true">404</p>
      <div className="not-found-actions">
        <Link className="button button-primary" href="/">
          Go to homepage
          <ArrowRight size={16} />
        </Link>
        <Link className="button button-outline" href="/auth/login">
          Sign in
        </Link>
        <Link className="button button-outline" href="/help">
          Visit the help center
        </Link>
      </div>
    </InfoPage>
  );
}
