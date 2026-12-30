"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import {
  Activity,
  ArrowUpRight,
  Bell,
  Briefcase,
  CalendarDays,
  ChevronDown,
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

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: readonly UserRole[];
};

const ALL_ROLES: readonly UserRole[] = ["admin", "hr", "manager", "employee"];
const PEOPLE_ROLES: readonly UserRole[] = ["admin", "hr", "manager"];
/** Department tasks: managers and employees use it as before; admins can also
 * assign tasks to HR and Manager accounts (no employees). */
const TASK_ROLES: readonly UserRole[] = ["admin", "manager", "employee"];
const HR_ROLES: readonly UserRole[] = ["hr"];

const navigation: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, roles: ALL_ROLES },
  { href: "/employees", label: "Employees", icon: Users, roles: PEOPLE_ROLES },
  { href: "/recruitment", label: "Recruitment", icon: Briefcase, roles: HR_ROLES },
  { href: "/tasks", label: "Tasks", icon: ListChecks, roles: TASK_ROLES },
  { href: "/my-reviews", label: "My Reviews", icon: ClipboardCheck, roles: ["employee"] },
  { href: "/team-reviews", label: "Team Reviews", icon: ClipboardCheck, roles: ["manager"] },
  { href: "/review-management", label: "Review Management", icon: ClipboardCheck, roles: ["hr"] },
  { href: "/reviews", label: "Review hub", icon: Activity, roles: ["admin", "super_admin"] },
  { href: "/attendance", label: "Attendance", icon: Clock3, roles: ALL_ROLES },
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
  const { mutate: clearSwrCache } = useSWRConfig();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<{
    id: string;
    type: string;
    taskId: string | null;
    taskTitle: string | null;
    message: string;
    link: string | null;
    isRead: boolean;
    createdAt: string | null;
  }[]>([]);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);

  const navigationItems = navigation.filter((item) => item.roles.includes(role));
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
    closeNavigation();
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sidebarRef.current?.querySelector<HTMLElement>(".nav-link")?.focus();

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

  // Fetch unread notifications for all workspace roles.
  const canSeeNotifications =
    role === 'super_admin' || role === 'admin' || role === 'manager' || role === 'hr' || role === 'employee';
  const { data: notificationsData, mutate: mutateNotifications } = useSWR<
    { notifications: any[]; unreadCount: number },
    Error
  >(
    canSeeNotifications ? '/api/notifications?unread_only=1&limit=20' : null,
    async (url: string) => {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to fetch notifications');
      return res.json();
    },
    {
      refreshInterval: 10000,
      revalidateOnFocus: true,
      dedupingInterval: 2000,
    }
  );

  useEffect(() => {
    if (!notificationsData) return;
    setUnreadCount(Number(notificationsData.unreadCount ?? 0));
    setNotifications(Array.isArray(notificationsData.notifications) ? notificationsData.notifications : []);
  }, [notificationsData]);

  function closeNotification() {
    setNotificationsOpen(false);
  }

  async function markNotificationRead(notificationId: string) {
    try {
      const res = await fetch('/api/notifications', {
        method: 'PATCH',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notification_id: notificationId }),
      });
      if (!res.ok) return;
      const body = await res.json().catch(() => ({}));
      const updated = notifications.filter((n) => n.id !== notificationId);
      setNotifications(updated);
      setUnreadCount(
        typeof body.unreadCount === 'number'
          ? body.unreadCount
          : Math.max(0, unreadCount - 1)
      );
      await mutateNotifications();
    } catch {
      // Silent fail.
    }
  }

  async function goToTasks() {
    setNotificationsOpen(false);
    router.push('/tasks');
  }

  function closeNavigation() {
    setMenuOpen(false);
    setAccountOpen(false);
    setNotificationsOpen(false);
  }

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

  function handleSidebarKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (!menuOpen || event.key !== "Tab") return;

    const focusable = Array.from(
      sidebarRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ) ?? []
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) console.error("Sign-out request failed", response.status);
    } catch (error) {
      console.error("Sign-out request failed", error);
    }
    // Prevent cross-user stale data when another account signs in next.
    await clearSwrCache(() => true, undefined, { revalidate: false }).catch(() => undefined);
    router.replace("/auth/login");
    router.refresh();
  }

  return (
    <div className="workspace-frame">
      <aside
        id="workspace-sidebar"
        ref={sidebarRef}
        className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}
        aria-hidden={isMobile && !menuOpen}
        inert={isMobile && !menuOpen}
        onKeyDown={handleSidebarKeyDown}
      >
        <Link href="/dashboard" className="brand-lockup" aria-label="WorkPulse overview" onClick={closeNavigation}>
          <span className="brand-mark" aria-hidden="true" />
          <span>workpulse</span>
        </Link>
        <div className="workspace-switcher">
          <span className="workspace-avatar">{email.slice(0, 1).toUpperCase()}</span>
          <span className="workspace-name">
            <strong>My workspace</strong>
            <small>{canViewDirectory(role) ? "Team workspace" : "Personal workspace"}</small>
          </span>
        </div>
        <p className="nav-caption">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          {navigationItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href === "/dashboard" && pathname === "/");
            return (
              <Link
                key={href}
                href={href}
                onClick={closeNavigation}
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
            <span className="note-icon"><Activity size={16} aria-hidden="true" /></span>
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
                  {signingOut ? "Signing out..." : "Sign out"}
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
      {menuOpen && (
        <button
          type="button"
          className="mobile-menu-backdrop"
          aria-label="Close navigation"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <div className="main-column">
        <header className="topbar">
          <button
            ref={menuToggleRef}
            className="mobile-menu-toggle"
            type="button"
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            aria-controls="workspace-sidebar"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-slash">/</span>
            <strong>{navigationItems.find((item) => item.href === pathname)?.label ?? "Overview"}</strong>
          </div>
          <div className="topbar-actions">
            <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
            <span className="secure-label"><span className="secure-dot" /> Private workspace</span>
            {canSeeNotifications && (
              <button
                className="icon-button notification-button"
                type="button"
                aria-label={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell size={16} aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="notification-badge">{unreadCount}</span>
                )}
              </button>
            )}
            {notificationsOpen && (
              <div className="notification-dropdown">
                <div className="notification-dropdown-header">
                  <span>Notifications</span>
                  <button className="button button-outline button-sm" type="button" onClick={async () => {
                    try {
                      const res = await fetch('/api/notifications', {
                        method: 'PATCH',
                        cache: 'no-store',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ mark_all: true }),
                      });
                      if (res.ok) {
                        setNotifications([]);
                        setUnreadCount(0);
                        setNotificationsOpen(false);
                        await mutateNotifications();
                      }
                    } catch {
                      // Silent fail.
                    }
                  }}>Mark all read</button>
                </div>
                {notifications.length === 0 ? (
                  <p className="notification-empty">No new notifications.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      className="notification-item"
                      type="button"
                      onClick={() => {
                        markNotificationRead(n.id);
                        if (n.link) {
                          setNotificationsOpen(false);
                          router.push(n.link);
                        } else {
                          setNotificationsOpen(false);
                          router.push('/tasks');
                        }
                      }}
                    >
                      <span className="notification-item-title">{n.taskTitle || n.message}</span>
                      <span className="notification-item-message">{n.message}</span>
                      <span className="notification-item-time">
                        {n.createdAt ? new Date(n.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
            <Link className="help-link" href="/settings">Settings <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </div>
        </header>
        <main className="workspace-main">
          <Suspense fallback={null}>
            <ForbiddenNotice />
          </Suspense>
          <WorkspaceUserProvider userId={userId} role={role}>{children}</WorkspaceUserProvider>
        </main>
        <footer className="workspace-footer">
          <Link href="/dashboard">WorkPulse</Link>
          <span>Performance with purpose</span>
          <span>© {new Date().getFullYear()} WorkPulse</span>
        </footer>
      </div>
    </div>
  );
}

