import { WorkspaceView } from "@/components/workspace-view";
import { requirePageRole } from "@/lib/auth/dal";

export default async function DashboardPage() {
  await requirePageRole(["admin", "hr", "employee"]);
  return <WorkspaceView section="dashboard" />;
}
