import type { Metadata } from "next";
import { TasksView } from "@/components/tasks/tasks-view";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const metadata: Metadata = pageMetadata({
  title: "Department tasks",
  description: "Assign, track, and complete department tasks with email updates in WorkPulse.",
  path: "/tasks",
  noIndex: true,
});

export default async function TasksPage() {
  const session = await requirePageRole(["admin", "manager", "employee", "super_admin"]);

  // Super admins reuse the admin task UI (department tasks only).
  const viewRole = (session.role === "super_admin" ? "admin" : session.role) as "admin" | "manager" | "employee";

  return <TasksView role={viewRole} fullName={session.fullName} />;
}
