import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceView, type WorkspaceSection } from "@/components/workspace-view";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

const sections = new Set<WorkspaceSection>(["employees", "cycles", "assessments", "reviews"]);

const sectionMetadata: Partial<Record<WorkspaceSection, { title: string; description: string }>> = {
  employees: {
    title: "Employees",
    description: "Manage the WorkPulse people directory.",
  },
  cycles: {
    title: "Review cycles",
    description: "Plan and track WorkPulse performance review cycles.",
  },
  assessments: {
    title: "Assessments",
    description: "Review recorded scores and written feedback in WorkPulse.",
  },
  reviews: {
    title: "Review governance",
    description: "Manage review stages, calibration, approvals, and outcomes.",
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ section: string }>;
}): Promise<Metadata> {
  const { section } = await params;
  const details = sectionMetadata[section as WorkspaceSection];

  if (!details) {
    return pageMetadata({
      title: "Page not found",
      description: "This workspace page could not be found.",
      path: `/${section}`,
      noIndex: true,
    });
  }

  return pageMetadata({
    ...details,
    path: `/${section}`,
    noIndex: true,
  });
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.has(section as WorkspaceSection)) notFound();

  await requirePageRole(section === "employees" ? ["super_admin", "admin", "hr", "manager"] : ["super_admin", "admin", "hr", "manager", "employee"]);

  return <WorkspaceView section={section as WorkspaceSection} />;
}
