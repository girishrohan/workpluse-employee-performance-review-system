import type { Metadata } from "next";
import { SettingsView } from "@/components/settings-view";
import { requirePageRole } from "@/lib/auth/dal";
import { ROLES } from "@/lib/auth/roles";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Settings",
  description: "Manage your WorkPulse security and workspace preferences.",
  path: "/settings",
  noIndex: true,
});

export default async function SettingsPage() {
  const session = await requirePageRole(ROLES);

  return (
    <SettingsView
      userId={session.userId}
      email={session.email}
      role={session.role}
    />
  );
}
