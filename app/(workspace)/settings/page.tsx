import { SettingsView } from "@/components/settings-view";
import { requirePageRole } from "@/lib/auth/dal";
import { ROLES } from "@/lib/auth/roles";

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
