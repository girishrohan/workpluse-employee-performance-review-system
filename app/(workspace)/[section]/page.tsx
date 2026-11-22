import { notFound } from "next/navigation";
import { WorkspaceView, type WorkspaceSection } from "@/components/workspace-view";
import { requirePageRole } from "@/lib/auth/dal";

const sections = new Set<WorkspaceSection>(["employees", "cycles", "assessments"]);

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!sections.has(section as WorkspaceSection)) notFound();

  // The people directory is workspace-wide: employees must not be able to
  // browse other people's records by guessing this URL.
  await requirePageRole(section === "employees" ? ["admin", "hr"] : ["admin", "hr", "employee"]);

  return <WorkspaceView section={section as WorkspaceSection} />;
}
