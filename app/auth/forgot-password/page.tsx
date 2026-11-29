import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthLoading } from "@/components/auth-loading";
import { ForgotPasswordForm } from "@/components/forgot-password-form";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Reset your password",
  description: "Request a single-use link to reset your WorkPulse password.",
  path: "/auth/forgot-password",
  noIndex: true,
});

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<AuthLoading />}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
