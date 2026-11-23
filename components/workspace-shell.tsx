"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Activity,
  ArrowUpRight,
  Bell,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  Cog,
  LayoutDashboard,
  LogOut,
  Menu,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { WorkspaceUserProvider } from "@/components/workspace-user";
import { ROLE_LABELS, canViewDirectory } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: readonly UserRole[];
};

const ALL_ROLES: readonly UserRole[] = ["admin", "hr", "employee"];
const PEOPLE_ROLES: readonly UserRole[] = ["admin", "hr"];

const navigation: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, roles: ALL_ROLES },
  { href: "/employees", label: "Employees", icon: Users, roles: PEOPLE_ROLES },
  { href: "/cycles", label: "Review cycles", icon: CalendarDays, roles: ALL_ROLES },
  { href: "/assessments", label: "Assessments", icon: ClipboardCheck, roles: ALL_ROLES },
  { href: "/profile", label: "My profile", icon: UserRound, roles: ALL_ROLES },
  { href: "/settings", label: "Settings", icon: Cog, roles: ALL_ROLES },
];

export function WorkspaceShell({
  children,
  email,
  userId,
  role,
  fullName,
  employeeCode,
}: {
  children: React.ReactNode;
  email: string;
  userId: string;
  role: UserRole;
  fullName?: string;
  employeeCode?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const navigationItems = navigation.filter((item) => item.roles.includes(role));
  const displayName = fullName?.trim() || email.split("@")[0];
  const accountMenuId = "workspace-account-menu";
  const accountTriggerId = "workspace-account-trigger";

  useEffect(() => {
    if (!accountOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [accountOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    accountMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [accountOpen]);

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

    const items = Array.from(
      accountMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    );
    if (items.length === 0) return;

    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    const nextIndex =
      currentIndex === -1
        ? 0
        : event.key === "ArrowDown"
          ? (currentIndex + 1) % items.length
          : (currentIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  function closeNavigation() {
    setMenuOpen(false);
    setAccountOpen(false);
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Always send the browser to the login page, even if logout timed out.
    }
    router.replace("/auth/login");
    router.refresh();
  }

  return (
    <div className="workspace-frame">
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <Link href="/dashboard" className="brand-lockup" aria-label="WorkPulse overview">
          <span className="brand-mark">W</span>
          <span>workpulse</span>
        </Link>
        <div className="workspace-switcher">
          <span className="workspace-avatar">{email.slice(0, 1).toUpperCase()}</span>
          <span className="workspace-name">
            <strong>My workspace</strong>
            <small>{canViewDirectory(role) ? "Team workspace" : "Personal workspace"}</small>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navigationItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href === "/dashboard" && pathname === "/");
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setMenuOpen(false)}
                className={`nav-link ${active ? "nav-link-active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={18} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
                <span>{label}</span>
                {active && <span className="nav-active-mark" />}
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <span className="note-icon"><Activity size={16} /></span>
            <div><strong>Keep growing</strong><span>Small steps make lasting progress.</span></div>
          </div>

          <div className="account-control" ref={accountRef}>
            <button
              id={accountTriggerId}
              className="profile-button"
              type="button"
              onClick={() => setAccountOpen((open) => !open)}
              aria-haspopup="menu"
              aria-controls={accountMenuId}
              aria-expanded={accountOpen}
            >
              <span className="profile-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
              <span className="profile-copy">
                <strong>{displayName}</strong>
                <small>{email}</small>
              </span>
              <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </button>

            {accountOpen && (
              <div
                id={accountMenuId}
                className="profile-menu"
                role="menu"
                aria-labelledby={accountTriggerId}
                ref={accountMenuRef}
                onKeyDown={handleMenuKeyDown}
              >
                <div className="account-menu-identity">
                  <span className="profile-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <strong>{displayName}</strong>
                    <span>{email}</span>
                    <small>
                      <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
                      {employeeCode && <em>{employeeCode}</em>}
                    </small>
                  </div>
                </div>
                <div className="account-menu-divider" />
                <p className="account-menu-label">YOUR ACCOUNT</p>
                <Link href="/profile" role="menuitem" onClick={closeNavigation}>
                  <UserRound size={16} aria-hidden="true" />
                  <span>
                    <strong>My profile</strong>
                    <small>Identity and feedback summary</small>
                  </span>
                </Link>
                <Link href="/settings" role="menuitem" onClick={closeNavigation}>
                  <Cog size={16} aria-hidden="true" />
                  <span>
                    <strong>Settings</strong>
                    <small>Security and preferences</small>
                  </span>
                </Link>
                <div className="account-menu-divider" />
                <button
                  className="account-signout"
                  type="button"
                  role="menuitem"
                  onClick={signOut}
                  disabled={signingOut}
                >
                  <LogOut size={16} aria-hidden="true" />
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
      {menuOpen && (
        <div
          className="mobile-menu-backdrop"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <div className="main-column">
        <header className="topbar">
          <button
            className="mobile-menu-toggle"
            type="button"
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{navigationItems.find((item) => item.href === pathname)?.label ?? "Overview"}</strong>
          </div>
          <div className="topbar-actions">
            <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
            <span className="secure-label"><span className="secure-dot" /> Private workspace</span>
            <button className="icon-button" type="button" aria-label="Notifications" title="Notifications are coming soon">
              <Bell size={18} />
            </button>
            <Link className="help-link" href="/settings">Settings <ArrowUpRight size={14} /></Link>
          </div>
        </header>
        <main className="workspace-main">
          <WorkspaceUserProvider userId={userId} role={role}>{children}</WorkspaceUserProvider>
        </main>
        <footer className="workspace-footer">
          <span>WorkPulse</span>
          <span>Performance with purpose</span>
          <span>© {new Date().getFullYear()} WorkPulse</span>
        </footer>
      </div>
    </div>
  );
}
