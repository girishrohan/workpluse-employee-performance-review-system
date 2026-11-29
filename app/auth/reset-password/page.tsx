import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthLoading } from "@/components/auth-loading";
import { ResetPasswordForm } from "@/components/reset-password-form";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Choose a new password",
  description: "Set a new password for your WorkPulse account using your single-use reset link.",
  path: "/auth/reset-password",
  noIndex: true,
});

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<AuthLoading />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
