"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useSWRConfig } from "swr";
import {
  Activity,
  ArrowUpRight,
  Briefcase,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Cog,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { ForbiddenNotice } from "@/components/forbidden-notice";
import { WorkspaceUserProvider } from "@/components/workspace-user";
import { ROLE_LABELS, canViewDirectory } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";

type NavLeaf = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: readonly UserRole[];
  description?: string;
};

type NavGroup = {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: readonly UserRole[];
  items: NavLeaf[];
};

type NavEntry = NavLeaf | NavGroup;

function isGroup(entry: NavEntry): entry is NavGroup {
  return "items" in entry;
}

const ALL_ROLES: readonly UserRole[] = ["admin", "hr", "manager", "employee"];
const PEOPLE_ROLES: readonly UserRole[] = ["admin", "hr", "manager"];
const TASK_ROLES: readonly UserRole[] = ["manager", "employee"];
const HR_ROLES: readonly UserRole[] = ["hr"];

const navigation: NavEntry[] = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard, roles: ALL_ROLES, description: "Overview and key numbers" },
  {
    id: "people",
    label: "People",
    icon: Users,
    roles: PEOPLE_ROLES,
    items: [
      { href: "/employees", label: "Employees", icon: Users, roles: PEOPLE_ROLES, description: "Directory and records" },
      { href: "/recruitment", label: "Recruitment", icon: Briefcase, roles: HR_ROLES, description: "Applicants and interviews" },
    ],
  },
  { href: "/tasks", label: "Tasks", icon: ListChecks, roles: TASK_ROLES, description: "Department task assignments" },
  { href: "/my-reviews", label: "My Reviews", icon: ClipboardCheck, roles: ["employee"], description: "Your review steps" },
  { href: "/team-reviews", label: "Team Reviews", icon: ClipboardCheck, roles: ["manager"], description: "Team evaluations" },
  { href: "/review-management", label: "Review Management", icon: ClipboardCheck, roles: ["hr"], description: "Cycles, evaluations, release" },
  { href: "/reviews", label: "Review hub", icon: Activity, roles: ["admin", "super_admin"], description: "Review cycle overview" },
  { href: "/attendance", label: "Attendance", icon: Clock3, roles: ALL_ROLES, description: "Check-ins and leave" },
  {
    id: "account",
    label: "Settings",
    icon: Cog,
    roles: ALL_ROLES,
    items: [
      { href: "/profile", label: "My profile", icon: UserRound, roles: ALL_ROLES, description: "Your details" },
      { href: "/settings", label: "Settings", icon: Cog, roles: ALL_ROLES, description: "Security and preferences" },
    ],
  },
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
  const { mutate: clearSwrCache } = useSWRConfig();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [openFlyout, setOpenFlyout] = useState<string | null>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const flyoutCloseTimer = useRef<number | null>(null);

  const visibleNavigation = navigation
    .map((entry) => {
      if (!entry.roles.includes(role)) return null;
      if (isGroup(entry)) {
        const items = entry.items.filter((item) => item.roles.includes(role));
        if (items.length === 0) return null;
        if (items.length === 1) {
          const [only] = items;
          return { ...only, label: entry.label, icon: entry.icon, description: only.description } as NavLeaf;
        }
        return { ...entry, items } as NavGroup;
      }
      return entry;
    })
    .filter(Boolean) as NavEntry[];

  const displayName = fullName?.trim() || email.split("@")[0];
  const accountMenuId = "workspace-account-menu";
  const accountTriggerId = "workspace-account-trigger";

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => setIsMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setAccountOpen(false);
    setOpenFlyout(null);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLElement>(".rail-link, .rail-group-btn")?.focus();
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuToggleRef.current?.focus();
      }
    }
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!accountOpen && !openFlyout) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (accountOpen && accountRef.current && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
      if (openFlyout && sidebarRef.current && !sidebarRef.current.contains(target)) {
        setOpenFlyout(null);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountOpen(false);
        setOpenFlyout(null);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [accountOpen, openFlyout]);

  useEffect(() => {
    if (!accountOpen) return;
    accountMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [accountOpen]);

  function closeNavigation() {
    setMenuOpen(false);
    setAccountOpen(false);
    setOpenFlyout(null);
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(accountMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    const nextIndex = currentIndex === -1 ? 0 : event.key === "ArrowDown" ? (currentIndex + 1) % items.length : (currentIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  function handleSidebarKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (!menuOpen || event.key !== "Tab") return;
    const focusable = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function openGroup(id: string) {
    if (flyoutCloseTimer.current) window.clearTimeout(flyoutCloseTimer.current);
    setOpenFlyout(id);
  }
  function scheduleCloseGroup() {
    if (flyoutCloseTimer.current) window.clearTimeout(flyoutCloseTimer.current);
    flyoutCloseTimer.current = window.setTimeout(() => setOpenFlyout(null), 140);
  }
  function toggleGroup(id: string) {
    setOpenFlyout((current) => (current === id ? null : id));
  }

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) console.error("Sign-out request failed", response.status);
    } catch (error) {
      console.error("Sign-out request failed", error);
    }
    await clearSwrCache(() => true, undefined, { revalidate: false }).catch(() => undefined);
    router.replace("/auth/login");
    router.refresh();
  }

  const activeLabel =
    visibleNavigation.flatMap((entry) => (isGroup(entry) ? entry.items : [entry])).find((item) => item.href === pathname)?.label ?? "Overview";

  return (
    <div className="workspace-frame">
      <aside
        id="workspace-sidebar"
        ref={sidebarRef}
        className={`sidebar rail ${menuOpen ? "sidebar-open" : ""}`}
        aria-hidden={isMobile && !menuOpen}
        inert={isMobile && !menuOpen}
        onKeyDown={handleSidebarKeyDown}
      >
        <Link href="/dashboard" className="rail-brand" aria-label="WorkPulse home" onClick={closeNavigation}>
          <span className="brand-mark" aria-hidden="true" />
        </Link>

        <nav className="rail-nav" aria-label="Main navigation">
          {visibleNavigation.map((entry) => {
            if (isGroup(entry)) {
              const active = entry.items.some((item) => item.href === pathname);
              const expanded = openFlyout === entry.id;
              return (
                <div
                  key={entry.id}
                  className={`rail-group ${expanded ? "rail-group-open" : ""} ${active ? "rail-group-active" : ""}`}
                  onMouseEnter={() => { if (!isMobile) openGroup(entry.id); }}
                  onMouseLeave={() => { if (!isMobile) scheduleCloseGroup(); }}
                >
                  <button
                    type="button"
                    className={`rail-link rail-group-btn ${active ? "rail-link-active" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={expanded}
                    aria-label={entry.label}
                    onClick={() => toggleGroup(entry.id)}
                  >
                    <span className="rail-icon"><entry.icon size={20} strokeWidth={active ? 2.1 : 1.8} aria-hidden="true" /></span>
                    <span className="rail-label">{entry.label}</span>
                    <ChevronRight size={12} className="rail-caret" aria-hidden="true" />
                  </button>

                  <div className={`rail-flyout ${expanded ? "rail-flyout-open" : ""}`} role="menu" aria-label={entry.label}>
                    <div className="rail-flyout-head">
                      <strong>{entry.label}</strong>
                      <span>{entry.items.length} {entry.items.length === 1 ? "item" : "items"}</span>
                    </div>
                    {entry.items.map((item) => {
                      const itemActive = item.href === pathname;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          className={`rail-flyout-link ${itemActive ? "rail-flyout-link-active" : ""}`}
                          aria-current={itemActive ? "page" : undefined}
                          onClick={closeNavigation}
                        >
                          <span className="rail-flyout-icon"><item.icon size={16} aria-hidden="true" /></span>
                          <span className="rail-flyout-copy">
                            <strong>{item.label}</strong>
                            {item.description && <small>{item.description}</small>}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            }

            const Icon = entry.icon;
            const active = pathname === entry.href || (entry.href === "/dashboard" && pathname === "/");
            return (
              <Link
                key={entry.href}
                href={entry.href}
                onClick={closeNavigation}
                className={`rail-link ${active ? "rail-link-active" : ""}`}
                aria-current={active ? "page" : undefined}
                title={entry.label}
              >
                <span className="rail-icon"><Icon size={20} strokeWidth={active ? 2.1 : 1.8} aria-hidden="true" /></span>
                <span className="rail-label">{entry.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="rail-bottom">
          <div className="account-control" ref={accountRef}>
            <button
              id={accountTriggerId}
              className="rail-account-btn"
              type="button"
              onClick={() => setAccountOpen((open) => !open)}
              aria-haspopup="menu"
              aria-controls={accountMenuId}
              aria-expanded={accountOpen}
              aria-label="Account menu"
              title={displayName}
            >
              <span className="profile-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
              <span className="rail-label">Account</span>
            </button>

            {accountOpen && (
              <div
                id={accountMenuId}
                className="profile-menu rail-profile-menu"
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
                  <span><strong>My profile</strong><small>Identity and feedback summary</small></span>
                </Link>
                <Link href="/settings" role="menuitem" onClick={closeNavigation}>
                  <Cog size={16} aria-hidden="true" />
                  <span><strong>Settings</strong><small>Security and preferences</small></span>
                </Link>
                <div className="account-menu-divider" />
                <button className="account-signout" type="button" role="menuitem" onClick={signOut} disabled={signingOut}>
                  <LogOut size={16} aria-hidden="true" />
                  {signingOut ? "Signing out..." : "Sign out"}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      {menuOpen && <button type="button" className="mobile-menu-backdrop" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}

      <div className="main-column rail-main-column">
        <header className="topbar">
          <button ref={menuToggleRef} className="mobile-menu-toggle" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-controls="workspace-sidebar" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{activeLabel}</strong>
          </div>
          <div className="topbar-actions">
            <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
            <span className="secure-label"><span className="secure-dot" /> Private workspace</span>
            <Link className="help-link" href="/settings">Settings <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </div>
        </header>
        <main className="workspace-main">
          <Suspense fallback={null}><ForbiddenNotice /></Suspense>
          <WorkspaceUserProvider userId={userId} role={role}>{children}</WorkspaceUserProvider>
        </main>
        <footer className="workspace-footer">
          <Link href="/dashboard">WorkPulse</Link>
          <span>Employee reviews and people operations</span>
          <span>© {new Date().getFullYear()} WorkPulse</span>
        </footer>
      </div>
    </div>
  );
}
