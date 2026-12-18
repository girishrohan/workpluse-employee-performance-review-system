import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { WorkspaceView, type WorkspaceSection } from "@/components/workspace-view";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

export const dynamic = 'force-dynamic';

const sections = new Set<string>(["employees", "cycles", "assessments", "reviews", "my-reviews", "team-reviews", "review-management"]);

const sectionMetadata: Record<string, { title: string; description: string }> = {
  employees: { title: "Employees", description: "Manage the WorkPulse people directory." },
  cycles: { title: "Review cycles", description: "Plan and track WorkPulse performance review cycles." },
  assessments: { title: "Assessments", description: "Review recorded scores and written feedback in WorkPulse." },
  reviews: { title: "Review governance", description: "Manage review stages, calibration, approvals, and outcomes." },
  "my-reviews": { title: "My Reviews", description: "Your review progress, feedback, and final results." },
  "team-reviews": { title: "Team Reviews", description: "Evaluate your direct reports and track your own review." },
  "review-management": { title: "Review Management", description: "Manage review cycles, evaluations, calibration, and release." },
};

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }): Promise<Metadata> {
  const { section } = await params;
  const details = sectionMetadata[section];
  if (!details) {
    return pageMetadata({ title: "Page not found", description: "This workspace page could not be found.", path: `/${section}`, noIndex: true });
  }
  return pageMetadata({ ...details, path: `/${section}`, noIndex: true });
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.has(section)) notFound();

  const session = await requirePageRole(section === "employees" ? ["super_admin", "admin", "hr", "manager"] : ["super_admin", "admin", "hr", "manager", "employee"]);
  const role = session.role;
  const reviewSections = new Set(["cycles", "assessments", "reviews", "my-reviews", "team-reviews", "review-management"]);

  if (reviewSections.has(section)) {
    if (role === "employee" && section !== "my-reviews") redirect("/my-reviews");
    if (role === "manager" && section !== "team-reviews" && section !== "my-reviews") redirect("/team-reviews");
    if (role === "hr" && section !== "review-management") redirect("/review-management");
    if ((role === "admin" || role === "super_admin") && section !== "reviews") redirect("/reviews");
  }

  if (section === "reviews" && !(role === "admin" || role === "super_admin" || role === "hr")) {
    if (role === "employee") redirect("/my-reviews");
    if (role === "manager") redirect("/team-reviews");
    redirect("/dashboard");
  }

  // Managers can also view their own review via my-reviews; allow it.
  if (section === "my-reviews" && role !== "employee" && role !== "manager") {
    if (role === "hr") redirect("/review-management");
    if (role === "admin" || role === "super_admin") redirect("/reviews");
    redirect("/dashboard");
  }
  if (section === "team-reviews" && role !== "manager") {
    if (role === "employee") redirect("/my-reviews");
    if (role === "hr") redirect("/review-management");
    if (role === "admin" || role === "super_admin") redirect("/reviews");
    redirect("/dashboard");
  }
  if (section === "review-management" && role !== "hr") {
    if (role === "employee") redirect("/my-reviews");
    if (role === "manager") redirect("/team-reviews");
    if (role === "admin" || role === "super_admin") redirect("/reviews");
    redirect("/dashboard");
  }

  return <WorkspaceView section={section as WorkspaceSection} />;
}
