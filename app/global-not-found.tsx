import type { Metadata, Viewport } from "next";
import { DM_Sans, Manrope } from "next/font/google";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InfoPage } from "@/components/info-page";
import { getSiteUrl, pageMetadata } from "@/lib/seo";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-dm-sans",
});

const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-manrope",
});

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  ...pageMetadata({
    title: "Page not found",
    description: "The page you were looking for could not be found.",
    path: "/404",
    noIndex: true,
  }),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#102a43",
};

export default function GlobalNotFound() {
  return (
    <html lang="en" className={`${dmSans.variable} ${manrope.variable}`}>
      <body>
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
      </body>
    </html>
  );
}
