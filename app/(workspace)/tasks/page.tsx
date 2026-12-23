import type { Metadata } from "next";
import { TasksView } from "@/components/tasks/tasks-view";
import { requirePageRole } from "@/lib/auth/dal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Department tasks",
  description: "Assign, track, and complete department tasks with email updates in WorkPulse.",
  path: "/tasks",
  noIndex: true,
});

export default async function TasksPage() {
  const session = await requirePageRole(["admin", "manager", "employee"]);

  // Admins reuse the manager task UI (assign + track), employees see their own tasks.
  return <TasksView role={session.role === "employee" ? "employee" : "manager"} fullName={session.fullName} />;
}
