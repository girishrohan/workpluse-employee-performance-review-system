import { SettingsView } from "@/components/settings-view";
import { requirePageRole } from "@/lib/auth/dal";

export default async function SettingsPage() {
  const session = await requirePageRole(["admin", "hr"]);

  return (
    <SettingsView
      mode="settings"
      userId={session.userId}
      email={session.email}
      fullName={session.fullName}
      role={session.role}
      employeeCode={session.employeeCode}
    />
  );
}
