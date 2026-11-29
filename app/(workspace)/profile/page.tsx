import type { Metadata } from "next";
import { ProfileView } from "@/components/profile-view";
import { requirePageRole } from "@/lib/auth/dal";
import { ROLES } from "@/lib/auth/roles";
import { getProfileSummary } from "@/lib/profile";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "My profile",
  description: "Your WorkPulse profile, linked employee record, and feedback summary.",
  path: "/profile",
  noIndex: true,
});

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
