import { WorkspaceShell } from "@/components/workspace-shell";
import { requireSession } from "@/lib/auth/dal";

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await requireSession();

  return (
    <WorkspaceShell
      email={session.email}
      userId={session.userId}
      role={session.role}
      fullName={session.fullName}
      employeeCode={session.employeeCode}
    >
      {children}
    </WorkspaceShell>
  );
}
