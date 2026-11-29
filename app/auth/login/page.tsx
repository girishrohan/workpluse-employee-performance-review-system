import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { AuthLoading } from "@/components/auth-loading";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Sign in",
  description: "Sign in to WorkPulse to review your cycles, feedback, and workspace settings.",
  path: "/auth/login",
  noIndex: true,
});

export default function LoginPage() {
  return (
    <Suspense fallback={<AuthLoading />}>
      <AuthForm mode="login" />
    </Suspense>
  );
}
