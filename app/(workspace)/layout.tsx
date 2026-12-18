import type { Metadata } from "next";
import { SwrProvider } from "@/components/swr-provider";
import { WorkspaceShell } from "@/components/workspace-shell";
import { requireSession } from "@/lib/auth/dal";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await requireSession();

  return (
    <SwrProvider>
      <WorkspaceShell
        email={session.email}
        userId={session.userId}
        role={session.role}
        fullName={session.fullName}
        employeeCode={session.employeeCode}
      >
        {children}
      </WorkspaceShell>
    </SwrProvider>
  );
}
