"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useSWRConfig } from "swr";
import {
  Activity,
  ArrowUpRight,
  Briefcase,
  ChevronLeft,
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
import { ROLE_LABELS } from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";

const COLLAPSED_WIDTH = 72;
const EXPANDED_WIDTH = 260;

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: readonly UserRole[];
};

const ALL_ROLES: readonly UserRole[] = ["admin", "hr", "manager", "employee"];
const PEOPLE_ROLES: readonly UserRole[] = ["admin", "hr", "manager"];
const TASK_ROLES: readonly UserRole[] = ["manager", "employee"];
const HR_ROLES: readonly UserRole[] = ["hr"];

const navSections: Array<{ id: string; label: string; items: NavItem[] }> = [
  {
    id: "apps",
    label: "APPS",
    items: [
      { href: "/dashboard", label: "Home", icon: LayoutDashboard, roles: ALL_ROLES },
      { href: "/employees", label: "Employees", icon: Users, roles: PEOPLE_ROLES },
      { href: "/tasks", label: "Tasks", icon: ListChecks, roles: TASK_ROLES },
      { href: "/my-reviews", label: "My Reviews", icon: ClipboardCheck, roles: ["employee"] },
      { href: "/team-reviews", label: "Team Reviews", icon: ClipboardCheck, roles: ["manager"] },
      { href: "/review-management", label: "Review Management", icon: ClipboardCheck, roles: ["hr"] },
      { href: "/reviews", label: "Review hub", icon: Activity, roles: ["admin", "super_admin"] },
      { href: "/attendance", label: "Attendance", icon: Clock3, roles: ALL_ROLES },
    ],
  },
  {
    id: "explore",
    label: "EXPLORE",
    items: [{ href: "/recruitment", label: "Recruitment", icon: Briefcase, roles: HR_ROLES }],
  },
];

const accountItems: Array<{ href: string | null; label: string; icon: typeof LayoutDashboard }> = [
  { href: "/profile", label: "My profile", icon: UserRound },
  { href: "/settings", label: "Settings", icon: Cog },
  { href: null, label: "Sign out", icon: LogOut },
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
  const [collapsed, setCollapsed] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);

  const visibleSections = navSections.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.roles.includes(role)),
  }));

  const displayName = fullName?.trim() || email.split("@")[0];
  const accountMenuId = "workspace-account-menu";
  const accountTriggerId = "workspace-account-trigger";

  const activeItem =
    visibleSections.flatMap((s) => s.items).find((item) => item.href === pathname);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    const sync = () => setIsMobile(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setAccountOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (accountRef.current && !accountRef.current.contains(target)) {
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

  function closeNavigation() {
    setAccountOpen(false);
    if (isMobile) setCollapsed(false);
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

  function toggleCollapse() {
    // Pure state toggle — no layout property reads (getBoundingClientRect / offsetWidth)
    // to avoid forced reflows. Widths are CSS constants animated by framer-motion.
    setCollapsed((prev) => !prev);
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

  const sidebarWidth = collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;

  return (
    <div className="workspace-frame">
      <motion.aside
        id="workspace-sidebar"
        ref={sidebarRef}
        className={`sidebar panda ${collapsed ? "sidebar-collapsed" : "sidebar-expanded"}`}
        aria-hidden={isMobile && !collapsed}
        inert={isMobile && !collapsed}
        initial={{ width: COLLAPSED_WIDTH }}
        animate={{ width: sidebarWidth }}
        transition={{ type: "spring", stiffness: 320, damping: 32, duration: 0.35 }}
        style={{ overflowX: collapsed ? "hidden" : "visible" }}
      >
        {/* Top header: brand + collapse toggle */}
        <header className="panda-header" ref={sidebarRef}>
          <Link
            href="/dashboard"
            className="panda-brand"
            aria-label="WorkPulse home"
            onClick={closeNavigation}
          >
            <span className="brand-mark" aria-hidden="true" />
            {!collapsed && <span className="panda-brand-text">WorkPulse</span>}
          </Link>
          <button
            type="button"
            className="panda-collapse-btn"
            onClick={toggleCollapse}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
          >
            <motion.span
              initial={{ rotate: 0 }}
              animate={{ rotate: collapsed ? 180 : 0 }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className="collapse-chevron"
              aria-hidden="true"
            >
              <ChevronLeft size={16} />
            </motion.span>
          </button>
        </header>

        <nav className="panda-nav" aria-label="Main navigation">
          {visibleSections.map((section) => {
            const items = section.items.filter((item) => item.roles.includes(role));
            if (items.length === 0) return null;
            return (
              <section key={section.id} className="panda-section">
                <h2 className="panda-section-header">{section.label}</h2>
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || (item.href === "/dashboard" && pathname === "/");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`panda-link ${active ? "panda-link-active" : ""}`}
                      onClick={closeNavigation}
                      aria-current={active ? "page" : undefined}
                      title={item.label}
                    >
                      <span className="panda-link-icon">
                        <Icon size={18} strokeWidth={active ? 2 : 1.4} aria-hidden="true" />
                      </span>
                      {!collapsed && <span className="panda-link-label">{item.label}</span>}
                    </Link>
                  );
                })}
              </section>
            );
          })}
        </nav>

        <div className="panda-bottom" ref={accountRef}>
          <div className="account-section">
            <button
              id={accountTriggerId}
              className="panda-account-btn"
              type="button"
              onClick={() => setAccountOpen((open) => !open)}
              aria-haspopup="menu"
              aria-controls={accountMenuId}
              aria-expanded={accountOpen}
              aria-label="Account menu"
              title={displayName}
            >
              <span className="profile-avatar">{displayName.slice(0, 1).toUpperCase()}</span>
              {!collapsed && <span className="panda-account-label">Account</span>}
            </button>

            {accountOpen && (
              <div
                id={accountMenuId}
                className="account-menu panda-account-menu"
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
                {accountItems.map((item) => {
                  if (item.href === null) {
                    return (
                      <button
                        key={item.label}
                        className="account-signout"
                        type="button"
                        role="menuitem"
                        onClick={signOut}
                        disabled={signingOut}
                      >
                        <LogOut size={16} aria-hidden="true" />
                        <span>{signingOut ? "Signing out..." : "Sign out"}</span>
                      </button>
                    );
                  }
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      role="menuitem"
                      onClick={closeNavigation}
                    >
                      <item.icon size={16} aria-hidden="true" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </motion.aside>

      {isMobile && collapsed && (
        <button
          type="button"
          className="mobile-menu-backdrop"
          aria-label="Close navigation"
          onClick={() => setCollapsed(false)}
        />
      )}

      <motion.div
        className="main-column panda-main-column"
        initial={{ marginLeft: COLLAPSED_WIDTH }}
        animate={{ marginLeft: sidebarWidth }}
        transition={{ type: "spring", stiffness: 320, damping: 32, duration: 0.35 }}
      >
        <header className="topbar">
          <button
            ref={menuToggleRef}
            type="button"
            className="mobile-menu-toggle"
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            onClick={toggleCollapse}
          >
            <X size={20} aria-hidden="true" />
          </button>
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{activeItem?.label ?? "Overview"}</strong>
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
      </motion.div>
    </div>
  );
}
