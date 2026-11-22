"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
  AlertCircle,
  Check,
  KeyRound,
  LogOut,
  Plus,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { AdminUsersPanel } from "@/components/admin-users-panel";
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

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrator",
  hr: "HR partner",
  employee: "Employee",
};

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? "Workspace member";
}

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

export function SettingsView({
  mode = "settings",
  userId,
  email,
  fullName,
  role,
  employeeCode,
}: {
  mode?: "settings" | "profile";
  userId: string;
  email: string;
  fullName: string;
  role: string;
  employeeCode: string | null;
}) {
  const router = useRouter();
  const isProfilePage = mode === "profile";
  const { data, error, isLoading, mutate } = useSWR<SettingsResponse>(
    isProfilePage ? null : "workspace-settings",
    loadSettings,
    { revalidateOnFocus: false }
  );

  const [draft, setDraft] = useState<WorkspaceSettings>(() =>
    cloneSettings(DEFAULT_WORKSPACE_SETTINGS)
  );
  const [profileName, setProfileName] = useState(fullName);
  const [passwordDraft, setPasswordDraft] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);

  const canManageWorkspace = !isProfilePage && (data?.canConfigure ?? (role === "admin" || role === "hr"));
  const canManageUsers = !isProfilePage && role === "admin";

  useEffect(() => {
    if (data?.settings) setDraft(cloneSettings(data.settings));
  }, [data]);

  const kpiTotal = useMemo(
    () =>
      Math.round(
        draft.kpis.reduce(
          (sum, kpi) => sum + (Number.isFinite(kpi.weight) ? kpi.weight : 0),
          0
        ) * 100
      ) / 100,
    [draft.kpis]
  );

  function updateKpi(id: string, patch: Partial<KpiDefinition>) {
    setDraft((current) => ({
      ...current,
      kpis: current.kpis.map((kpi) => (kpi.id === id ? { ...kpi, ...patch } : kpi)),
    }));
  }

  function addKpi() {
    setDraft((current) => {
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
    setDraft((current) => {
      if (current.kpis.length <= 1) return current;
      return { ...current, kpis: current.kpis.filter((kpi) => kpi.id !== id) };
    });
  }

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    setSavingProfile(true);

    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: profileName.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "We couldn't update your profile.");
      }

      setFeedback({ tone: "success", message: "Your profile details were updated." });
      router.refresh();
    } catch (profileError) {
      setFeedback({
        tone: "error",
        message: errorMessage(profileError, "We couldn't update your profile."),
      });
    } finally {
      setSavingProfile(false);
    }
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
      setDraft(cloneSettings(saved));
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
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore network errors during logout.
    }
    router.replace("/auth/login");
    router.refresh();
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <p className="eyebrow">{isProfilePage ? "YOUR ACCOUNT" : "WORKSPACE PREFERENCES"}</p>
          <h1>{isProfilePage ? "Your profile and security." : "Settings that keep work in rhythm."}</h1>
          <p>
            {isProfilePage
              ? "Update how you appear, manage your password, and review your session."
              : "Manage your account, security, users, and the review defaults that guide your team."}
          </p>
        </div>
        <span className={`role-badge role-${role}`}>{roleLabel(role)}</span>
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

      {isLoading && !data ? (
        <div className="loading-panel" role="status">
          Loading your settings…
        </div>
      ) : null}

      <div className="settings-stack">
        <div className="settings-grid">
          <section className="panel settings-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">ACCOUNT</p>
                <h2>Your profile</h2>
                <p>How you appear across the workspace.</p>
              </div>
              <span className="panel-icon">
                <UserRound size={19} />
              </span>
            </div>
            <form className="data-form" onSubmit={handleProfileSubmit}>
              <label className="field field-wide">
                <span>Full name</span>
                <input
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                  maxLength={120}
                  required
                  placeholder="Jordan Lee"
                />
              </label>
              <label className="field">
                <span>Email address</span>
                <input value={email} readOnly disabled />
              </label>
              <label className="field">
                <span>Employee code</span>
                <input value={employeeCode ?? "Not linked"} readOnly disabled />
              </label>
              <div className="form-actions">
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={
                    savingProfile ||
                    !profileName.trim() ||
                    profileName.trim() === fullName
                  }
                >
                  {savingProfile ? "Saving…" : "Save profile"}
                  <Save size={15} />
                </button>
              </div>
            </form>
          </section>

          <section className="panel settings-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">SESSION</p>
                <h2>Signed in securely</h2>
                <p>Your current workspace session.</p>
              </div>
              <span className="panel-icon">
                <ShieldCheck size={19} />
              </span>
            </div>
            <div className="settings-session-list">
              <div className="settings-session-row">
                <span>Email</span>
                <strong>{email}</strong>
              </div>
              <div className="settings-session-row">
                <span>Role</span>
                <strong>{roleLabel(role)}</strong>
              </div>
              <div className="settings-session-row">
                <span>Session length</span>
                <strong>24 hours</strong>
              </div>
              <div className="settings-session-row">
                <span>Workspace</span>
                <strong>{draft.workspaceName || "My workspace"}</strong>
              </div>
            </div>
            <div className="settings-session-actions">
              <button className="button button-outline" type="button" onClick={signOut}>
                <LogOut size={16} />
                Sign out
              </button>
            </div>
          </section>
        </div>

        <div className="settings-grid">
          <section className="panel settings-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">SECURITY</p>
                <h2>Change password</h2>
                <p>Use at least 8 characters and keep it private.</p>
              </div>
              <span className="panel-icon">
                <KeyRound size={19} />
              </span>
            </div>
            <form className="data-form" onSubmit={handlePasswordSubmit}>
              <label className="field field-wide">
                <span>Current password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={passwordDraft.current}
                  onChange={(event) =>
                    setPasswordDraft((current) => ({ ...current, current: event.target.value }))
                  }
                  required
                />
              </label>
              <label className="field">
                <span>New password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordDraft.next}
                  onChange={(event) =>
                    setPasswordDraft((current) => ({ ...current, next: event.target.value }))
                  }
                  minLength={8}
                  required
                />
              </label>
              <label className="field">
                <span>Confirm new password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordDraft.confirm}
                  onChange={(event) =>
                    setPasswordDraft((current) => ({ ...current, confirm: event.target.value }))
                  }
                  minLength={8}
                  required
                />
              </label>
              <div className="form-actions">
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={
                    savingPassword ||
                    !passwordDraft.current ||
                    !passwordDraft.next ||
                    !passwordDraft.confirm
                  }
                >
                  {savingPassword ? "Updating…" : "Update password"}
                  <Save size={15} />
                </button>
              </div>
            </form>
          </section>

          {canManageWorkspace ? (
            <section className="panel settings-panel">
              <div className="panel-toolbar">
                <div>
                  <p className="eyebrow">WORKSPACE</p>
                  <h2>Workspace defaults</h2>
                  <p>Shared defaults for review planning across your team.</p>
                </div>
                <span className="panel-icon">
                  <SlidersHorizontal size={19} />
                </span>
              </div>
              <form className="data-form" onSubmit={handleWorkspaceSubmit}>
                <label className="field field-wide">
                  <span>Workspace name</span>
                  <input
                    value={draft.workspaceName}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, workspaceName: event.target.value }))
                    }
                    maxLength={80}
                    required
                  />
                </label>
                <label className="field">
                  <span>Default review cycle (weeks)</span>
                  <input
                    type="number"
                    min={1}
                    max={52}
                    step={1}
                    value={draft.defaultCycleWeeks}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        defaultCycleWeeks: Number(event.target.value),
                      }))
                    }
                  />
                </label>
                <label className="field">
                  <span>Reminder lead time (days)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={1}
                    value={draft.reminderLeadDays}
                    onChange={(event) =>
                      setDraft((current) => ({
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
                    {savingWorkspace ? "Saving…" : "Save workspace settings"}
                    <Save size={15} />
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <section className="panel settings-panel">
              <div className="panel-toolbar">
                <div>
                  <p className="eyebrow">WORKSPACE</p>
                  <h2>Managed by your admin team</h2>
                  <p>Review defaults and KPI weights are controlled by administrators and HR.</p>
                </div>
                <span className="panel-icon">
                  <Users size={19} />
                </span>
              </div>
              <div className="settings-note">
                <ShieldCheck size={18} />
                <p>
                  Need a change to review cycles or scoring? Contact an administrator or your HR
                  partner. Your account and security settings are always available here.
                </p>
              </div>
            </section>
          )}
        </div>

        {canManageWorkspace && (
          <section className="panel settings-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">SCORING</p>
                <h2>KPI weighting</h2>
                <p>Decide how much each area contributes to the overall score.</p>
              </div>
              <span className="panel-icon">
                <Target size={19} />
              </span>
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
                        updateKpi(kpi.id, { weight: Number(event.target.value) })
                      }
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
            <div
              className={`kpi-total ${kpiTotal === 100 ? "kpi-total-ok" : "kpi-total-warn"}`}
            >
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
        )}
      </div>

      {canManageUsers && <AdminUsersPanel currentUserId={userId} />}
    </>
  );
}
