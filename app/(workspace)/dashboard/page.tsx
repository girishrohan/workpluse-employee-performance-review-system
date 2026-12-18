import type { Metadata } from "next";
import { WorkspaceView } from "@/components/workspace-view";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

export const dynamic = 'force-dynamic';

export const metadata: Metadata = pageMetadata({
  title: "Dashboard",
  description: "Your WorkPulse performance overview.",
  path: "/dashboard",
  noIndex: true,
});

export default async function DashboardPage() {
  await requirePageRole(["super_admin", "admin", "hr", "manager", "employee"]);
  return <WorkspaceView section="dashboard" />;
}
