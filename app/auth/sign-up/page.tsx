import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";
import { AuthLoading } from "@/components/auth-loading";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Create your workspace",
  description: "Create a private WorkPulse workspace for employee reviews, feedback, and performance growth.",
  path: "/auth/sign-up",
});

export default function SignUpPage() {
  return (
    <Suspense fallback={<AuthLoading />}>
      <AuthForm mode="sign-up" />
    </Suspense>
  );
}
