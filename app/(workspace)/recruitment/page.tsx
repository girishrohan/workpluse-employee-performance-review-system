import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePageRole } from "@/lib/auth/dal";
import { RecruitmentWorkspace } from "@/components/recruitment-workspace";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Recruitment",
  description: "Manage fresher applications, CVs, and interview scheduling.",
  path: "/recruitment",
  noIndex: true,
});

export default async function RecruitmentPage() {
  const session = await requirePageRole(["hr"]);
  if (session.role !== "hr") redirect("/dashboard");
  return <RecruitmentWorkspace hrName={session.fullName || "HR Team"} />;
}
