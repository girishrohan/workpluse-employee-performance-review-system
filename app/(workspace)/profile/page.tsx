import { ProfileView } from "@/components/profile-view";
import { requirePageRole } from "@/lib/auth/dal";
import { getProfileSummary } from "@/lib/profile";
import { ROLES } from "@/lib/auth/roles";

export default async function ProfilePage() {
  const session = await requirePageRole(ROLES);
  const summary = await getProfileSummary(session);

  return (
    <ProfileView
      key={session.fullName}
      email={session.email}
      fullName={session.fullName}
      role={session.role}
      employeeCode={session.employeeCode}
      summary={summary}
    />
  );
}
