import { SettingsView } from "@/components/settings-view";
import { requirePageRole } from "@/lib/auth/dal";

export default async function ProfilePage() {
  const session = await requirePageRole(["admin", "hr", "employee"]);

  return (
    <SettingsView
      mode="profile"
      userId={session.userId}
      email={session.email}
      fullName={session.fullName}
      role={session.role}
      employeeCode={session.employeeCode}
    />
  );
}
