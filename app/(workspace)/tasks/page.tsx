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
  const session = await requirePageRole(["manager", "employee"]);

  return <TasksView role={session.role === "manager" ? "manager" : "employee"} fullName={session.fullName} />;
}
