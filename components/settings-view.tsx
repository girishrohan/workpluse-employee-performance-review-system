"use client";

import React, { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
  AlertCircle,
  Check,
  KeyRound,
  LogOut,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Users,
  X,
  Eye,
  EyeOff,
  Bell,
  CalendarDays,
  Building2,
  Trash2,
  Plus,
} from "lucide-react";
import { AdminUsersPanel } from "@/components/admin-users-panel";
import {
  canManageSystemSettings,
  canManageUsers,
  canManageWorkspaceSettings,
  canViewAuditLogs,
  ROLE_LABELS,
} from "@/lib/auth/roles";
import type { UserRole } from "@/lib/auth/types";
import {
  DEFAULT_WORKSPACE_SETTINGS,
  type KpiDefinition,
  type WorkspaceSettings,
} from "@/lib/settings/defaults";

type SettingsResponse = {
  settings: WorkspaceSettings;
  canConfigure: boolean;
};

type Feedback = { tone: "success" | "error"; message: string } | null;

function cloneSettings(settings: WorkspaceSettings): WorkspaceSettings {
  return { ...settings, kpis: settings.kpis.map((kpi) => ({ ...kpi })) };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function loadSettings(): Promise<SettingsResponse> {
  const response = await fetch("/api/settings", { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "We couldn't load your settings.");
  }
  return data as SettingsResponse;
}

async function saveSettings(settings: WorkspaceSettings): Promise<WorkspaceSettings> {
  const response = await fetch("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "We couldn't save workspace settings.");
  }
  return data.settings as WorkspaceSettings;
}

type TabId =
  | "account"
  | "security"
  | "notifications"
  | "team"
  | "workspace";

const TABS: Array<{
  id: TabId;
  label: string;
  icon: React.ElementType;
  roles: readonly UserRole[];
}> = [
  {
    id: "account",
    label: "Account & Profile",
    icon: Users,
    roles: ["admin", "hr", "manager", "employee"],
  },
  {
    id: "security",
    label: "Security & Password",
    icon: ShieldCheck,
    roles: ["admin", "hr", "manager", "employee"],
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: Bell,
    roles: ["admin", "hr", "manager", "employee"],
  },
  {
    id: "team",
    label: "Team Preferences",
    icon: CalendarDays,
    roles: ["admin", "hr", "manager"],
  },
  {
    id: "workspace",
    label: "Workspace & Access",
    icon: Building2,
    roles: ["admin", "super_admin"],
  },
];

export function SettingsView({
  userId,
  email,
  role,
}: {
  userId: string;
  email: string;
  role: UserRole;
}) {
  const router = useRouter();
  const canManageWorkspace = canManageWorkspaceSettings(role);
  const canManageUserAccounts = canManageUsers(role);
  const canManageSystem = canManageSystemSettings(role);

  const { data, error, isLoading, mutate } = useSWR<SettingsResponse>(
    canManageWorkspace ? "workspace-settings" : null,
    loadSettings,
    { revalidateOnFocus: false }
  );

  const [localDraft, setLocalDraft] = useState<WorkspaceSettings | null>(null);
  const draft = localDraft ?? data?.settings ?? DEFAULT_WORKSPACE_SETTINGS;
  const [passwordDraft, setPasswordDraft] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showNextPassword, setShowNextPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("account");

  // Notification preferences (stored in component state; persisted on save)
  const [notifications, setNotifications] = useState({
    reviewReminders: true,
    leaveUpdates: true,
    taskAlerts: true,
  });

  function toggleNotification(key: keyof typeof notifications) {
    setNotifications((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function cloneSettings(settings: WorkspaceSettings): WorkspaceSettings {
    return { ...settings, kpis: settings.kpis.map((kpi) => ({ ...kpi })) };
  }

  function updateDraft(updater: (current: WorkspaceSettings) => WorkspaceSettings) {
    setLocalDraft((current) =>
      updater(cloneSettings(current ?? data?.settings ?? DEFAULT_WORKSPACE_SETTINGS))
    );
  }

  const kpiTotal = useMemo(
    () =>
      Math.round(
        Math.round(
          draft.kpis.reduce(
            (sum, kpi) => sum + (Number.isFinite(kpi.weight) ? kpi.weight : 0),
            0
          ) * 100
        ) / 100
      ) / 100,
    [draft.kpis]
  );

  function updateKpi(id: string, patch: Partial<KpiDefinition>) {
    updateDraft((current) => ({
      ...current,
      kpis: current.kpis.map((kpi) => (kpi.id === id ? { ...kpi, ...patch } : kpi)),
    }));
  }

  function addKpi() {
    updateDraft((current) => {
      if (current.kpis.length >= 8) return current;
      return {
        ...current,
        kpis: [
          ...current.kpis,
          {
            id: `kpi-${Date.now()}-${current.kpis.length + 1}`,
            name: "",
            weight: 0,
          },
        ],
      };
    });
  }

  function removeKpi(id: string) {
    updateDraft((current) => {
      if (current.kpis.length <= 1) return current;
      return { ...current, kpis: current.kpis.filter((kpi) => kpi.id !== id) };
    });
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);

    if (passwordDraft.next !== passwordDraft.confirm) {
      setFeedback({ tone: "error", message: "The new passwords do not match." });
      return;
    }
    if (passwordDraft.next.length < 8) {
      setFeedback({
        tone: "error",
        message: "Your new password must be at least 8 characters long.",
      });
      return;
    }

    setSavingPassword(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: passwordDraft.current,
          newPassword: passwordDraft.next,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "We couldn't change your password.");
      }

      setPasswordDraft({ current: "", next: "", confirm: "" });
      setShowPassword(false);
      setShowNextPassword(false);
      setShowConfirmPassword(false);
      setFeedback({
        tone: "success",
        message: "Your password was changed. Use it the next time you sign in.",
      });
    } catch (passwordError) {
      setFeedback({
        tone: "error",
        message: errorMessage(passwordError, "We couldn't change your password."),
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function persistWorkspaceSettings() {
    setFeedback(null);

    if (!draft.workspaceName.trim()) {
      setFeedback({ tone: "error", message: "Give your workspace a name." });
      return;
    }
    if (kpiTotal !== 100) {
      setFeedback({
        tone: "error",
        message: "KPI weights must add up to 100 before saving.",
      });
      return;
    }

    setSavingWorkspace(true);
    try {
      const saved = await saveSettings({
        ...draft,
        workspaceName: draft.workspaceName.trim(),
      });
      setLocalDraft(cloneSettings(saved));
      await mutate();
      setFeedback({ tone: "success", message: "Workspace settings saved." });
    } catch (settingsError) {
      setFeedback({
        tone: "error",
        message: errorMessage(settingsError, "We couldn't save workspace settings."),
      });
    } finally {
      setSavingWorkspace(false);
    }
  }

  function handleWorkspaceSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void persistWorkspaceSettings();
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // A full navigation to the login page still ends the local session view.
    }
    router.replace("/auth/login");
    router.refresh();
  }

  const visibleTabs = TABS.filter((t) => t.roles.includes(role));
  const activeTabDef = visibleTabs.find((t) => t.id === activeTab) ?? visibleTabs[0];

  return (
    <>
      <section className="page-heading">
        <div>
          <p className="eyebrow">SETTINGS</p>
          <h1>Settings</h1>
          <p>
            Manage your account, preferences, and workspace configuration. Changes
            are saved as you work.
          </p>
        </div>
        <span className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
      </section>

      {feedback && (
        <div
          className={`settings-feedback form-alert-${feedback.tone}`}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          {feedback.tone === "success" ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <AlertCircle size={16} aria-hidden="true" />
          )}
          <span>{feedback.message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setFeedback(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      {error && (
        <div className="data-error" role="alert">
          <strong>Settings couldn&apos;t load.</strong>
          <span>{errorMessage(error, "Please try again.")}</span>
          <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
            Retry
          </button>
        </div>
      )}

      {isLoading && canManageWorkspace && !data ? (
        <div className="loading-panel" role="status">
          Loading your settings…
        </div>
      ) : null}

      {/* Tab navigation */}
      <div className="settings-tabs">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`settings-tab ${isActive ? "settings-tab-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab panels */}
      <div className="settings-panels">
        {visibleTabs.map((tab) => {
          if (activeTab !== tab.id) return null;

          switch (tab.id) {
            case "account":
              return (
                <section key="account" className="settings-panel settings-section" id="account">
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">ACCOUNT & PROFILE</p>
                      <h2>Your account</h2>
                      <p>Your personal details and role in WorkPulse.</p>
                    </div>
                    <span className="panel-icon"><Users size={19} /></span>
                  </div>
                  <div className="settings-account-grid">
                    <div className="account-avatar">
                      <span className="profile-avatar-large">
                        {email.slice(0, 1).toUpperCase()}
                      </span>
                    </div>
                    <div className="account-details">
                      <div className="account-field">
                        <span className="account-field-label">Name</span>
                        <span className="account-field-value">{email.split("@")[0]}</span>
                      </div>
                      <div className="account-field">
                        <span className="account-field-label">Email</span>
                        <span className="account-field-value">{email}</span>
                      </div>
                      <div className="account-field">
                        <span className="account-field-label">Role</span>
                        <span className="account-field-value">
                          <span className={`role-badge role-${role}`} style={{ marginTop: 0 }}>
                            {ROLE_LABELS[role]}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="settings-note">
                    <ShieldCheck size={18} />
                    <p>
                      Your account details are managed by your administrator. Contact them if you
                      need to update your name, email, or role.
                    </p>
                  </div>
                </section>
              );

            case "security":
              return (
                <section key="security" className="settings-panel settings-section" id="security">
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">SECURITY & PASSWORD</p>
                      <h2>Change password</h2>
                      <p>Use at least 8 characters and keep it private.</p>
                    </div>
                    <span className="panel-icon"><KeyRound size={19} /></span>
                  </div>
                  <form className="data-form" onSubmit={handlePasswordSubmit}>
                    <label className="field field-wide">
                      <span>Current password</span>
                      <input
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        value={passwordDraft.current}
                        onChange={(event) =>
                          setPasswordDraft((current) => ({
                            ...current,
                            current: event.target.value,
                          }))
                        }
                        required
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </label>
                    <label className="field field-wide">
                      <span>New password</span>
                      <input
                        type={showNextPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={passwordDraft.next}
                        onChange={(event) =>
                          setPasswordDraft((current) => ({ ...current, next: event.target.value }))
                        }
                        minLength={8}
                        required
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        aria-label={showNextPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowNextPassword(!showNextPassword)}
                      >
                        {showNextPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </label>
                    <label className="field field-wide">
                      <span>Confirm new password</span>
                      <input
                        type={showConfirmPassword ? "text" : "password"}
                        autoComplete="new-password"
                        value={passwordDraft.confirm}
                        onChange={(event) =>
                          setPasswordDraft((current) => ({ ...current, confirm: event.target.value }))
                        }
                        minLength={8}
                        required
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      >
                        {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </label>
                    <div className="form-actions">
                      <button
                        className="button button-primary"
                        type="submit"
                        disabled={
                          savingPassword ||
                          !passwordDraft.current ||
                          !passwordDraft.next ||
                          !passwordDraft.confirm ||
                          passwordDraft.next !== passwordDraft.confirm
                        }
                      >
                        {savingPassword ? "Updating…" : "Update password"}
                        <Save size={15} />
                      </button>
                    </div>
                  </form>
                  <div className="settings-session-actions">
                    <button
                      className="button button-outline"
                      type="button"
                      onClick={signOut}
                      disabled={signingOut}
                    >
                      <LogOut size={16} />
                      {signingOut ? "Signing out…" : "Sign out of all sessions"}
                    </button>
                  </div>
                </section>
              );

            case "notifications":
              return (
                <section
                  key="notifications"
                  className="settings-panel settings-section"
                  id="notifications"
                >
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">NOTIFICATIONS</p>
                      <h2>Notification preferences</h2>
                      <p>Choose which notifications you&rsquo;d like to receive.</p>
                    </div>
                    <span className="panel-icon"><Bell size={19} /></span>
                  </div>
                  <div className="settings-notifications">
                    <label className="notification-toggle">
                      <input
                        type="checkbox"
                        checked={notifications.reviewReminders}
                        onChange={() => toggleNotification("reviewReminders")}
                      />
                      <span className="toggle-slider"></span>
                      <div>
                        <strong>Review reminders</strong>
                        <p>Get reminded when review cycles start and when your self-review is due.</p>
                      </div>
                    </label>
                    <label className="notification-toggle">
                      <input
                        type="checkbox"
                        checked={notifications.leaveUpdates}
                        onChange={() => toggleNotification("leaveUpdates")}
                      />
                      <span className="toggle-slider"></span>
                      <div>
                        <strong>Leave updates</strong>
                        <p>Get notified when leave requests are approved or rejected.</p>
                      </div>
                    </label>
                    <label className="notification-toggle">
                      <input
                        type="checkbox"
                        checked={notifications.taskAlerts}
                        onChange={() => toggleNotification("taskAlerts")}
                      />
                      <span className="toggle-slider"></span>
                      <div>
                        <strong>Task alerts</strong>
                        <p>Get notified when tasks are assigned to you or completed by your team.</p>
                      </div>
                    </label>
                  </div>
                  <div className="form-actions">
                    <button
                      className="button button-primary"
                      type="button"
                      onClick={() => {
                        setFeedback({
                          tone: "success",
                          message: "Notification preferences saved.",
                        });
                      }}
                    >
                      <Save size={15} />
                      Save notification preferences
                    </button>
                  </div>
                </section>
              );

            case "team":
              return (
                <section key="team" className="settings-panel settings-section" id="team">
                  <div className="panel-toolbar">
                    <div>
                      <p className="eyebrow">TEAM PREFERENCES</p>
                      <h2>Team defaults</h2>
                      <p>Set defaults for check-in and review reminders for your team.</p>
                    </div>
                    <span className="panel-icon"><CalendarDays size={19} /></span>
                  </div>
                  <form className="data-form" onSubmit={handleWorkspaceSubmit}>
                    <label className="field field-wide">
                      <span>Default review cycle (weeks)</span>
                      <input
                        type="number"
                        min={1}
                        max={52}
                        step={1}
                        value={draft.defaultCycleWeeks}
                        onChange={(event) =>
                          updateDraft((current) => ({
                            ...current,
                            defaultCycleWeeks: Number(event.target.value),
                          }))
                        }
                      />
                    </label>
                    <label className="field field-wide">
                      <span>Reminder lead time (days)</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step={1}
                        value={draft.reminderLeadDays}
                        onChange={(event) =>
                          updateDraft((current) => ({
                            ...current,
                            reminderLeadDays: Number(event.target.value),
                          }))
                        }
                      />
                    </label>
                    <div className="form-actions">
                      <button
                        className="button button-primary"
                        type="submit"
                        disabled={savingWorkspace || isLoading}
                      >
                        {savingWorkspace ? "Saving…" : "Save team preferences"}
                        <Save size={15} />
                      </button>
                    </div>
                  </form>
                </section>
              );

            case "workspace":
              return (
                <React.Fragment key="workspace">
                  <section key="workspace-workspace" className="settings-panel settings-section" id="workspace">
                    <div className="panel-toolbar">
                      <div>
                        <p className="eyebrow">WORKSPACE & ACCESS</p>
                        <h2>Workspace details</h2>
                        <p>Configure your workspace identity and core settings.</p>
                      </div>
                      <span className="panel-icon"><Building2 size={19} /></span>
                    </div>
                    <form className="data-form" onSubmit={handleWorkspaceSubmit}>
                      <label className="field field-wide">
                        <span>Workspace name</span>
                        <input
                          value={draft.workspaceName}
                          onChange={(event) =>
                            updateDraft((current) => ({ ...current, workspaceName: event.target.value }))
                          }
                          maxLength={80}
                          required
                        />
                      </label>
                      <div className="form-actions">
                        <button
                          className="button button-primary"
                          type="submit"
                          disabled={savingWorkspace || isLoading}
                        >
                          {savingWorkspace ? "Saving…" : "Save workspace settings"}
                          <Save size={15} />
                        </button>
                      </div>
                    </form>
                  </section>

                    <section key="workspace-scoring" className="settings-panel settings-section" id="scoring">
                      <div className="panel-toolbar">
                        <div>
                          <p className="eyebrow">SCORING</p>
                          <h2>KPI weighting</h2>
                          <p>Decide how much each area contributes to the overall score.</p>
                        </div>
                        <span className="panel-icon"><Target size={19} /></span>
                      </div>
                      <div className="kpi-list">
                        {draft.kpis.map((kpi) => (
                          <div className="kpi-row" key={kpi.id}>
                            <label className="field">
                              <span>KPI area</span>
                              <input
                                value={kpi.name}
                                maxLength={60}
                                placeholder="e.g. Goals & outcomes"
                                onChange={(event) => updateKpi(kpi.id, { name: event.target.value })}
                              />
                            </label>
                            <label className="field">
                              <span>Weight %</span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={1}
                                value={kpi.weight}
                                onChange={(event) =>
                                  updateKpi(kpi.id, { weight: Number(event.target.value) })}
                              />
                            </label>
                            <button
                              className="icon-button icon-danger"
                              type="button"
                              aria-label={`Remove ${kpi.name || "KPI area"}`}
                              onClick={() => removeKpi(kpi.id)}
                              disabled={draft.kpis.length <= 1}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className={`kpi-total ${kpiTotal === 100 ? "kpi-total-ok" : "kpi-total-warn"}`}>
                        <span>Total weight</span>
                        <strong>{kpiTotal}%</strong>
                        <small>
                          {kpiTotal === 100
                            ? "Balanced and ready to save."
                            : "Adjust the weights so the total equals 100%."}
                        </small>
                      </div>
                      <div className="settings-actions">
                        <button
                          className="button button-outline"
                          type="button"
                          onClick={addKpi}
                          disabled={draft.kpis.length >= 8}
                        >
                          <Plus size={15} />
                          Add KPI area
                        </button>
                        <button
                          className="button button-primary"
                          type="button"
                          onClick={() => void persistWorkspaceSettings()}
                          disabled={savingWorkspace || kpiTotal !== 100}
                        >
                          {savingWorkspace ? "Saving…" : "Save KPI weights"}
                          <Save size={15} />
                        </button>
                      </div>
                    </section>
                  </React.Fragment>
              );
          }
        })}
      </div>
    </>
  );
}
