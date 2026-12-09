"use client";

import { useState } from "react";
import useSWR from "swr";
import { AlertCircle, Check, Save, ShieldCheck, Users, X } from "lucide-react";
import type { UserRole } from "@/lib/auth/types";

interface ManagedUser {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  employee_code: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

type Draft = { role: UserRole; employee_code: string; is_active: boolean };

async function loadUsers(): Promise<ManagedUser[]> {
  const response = await fetch("/api/admin/users", { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "We couldn't load users.");
  return (data.users ?? []) as ManagedUser[];
}

function toDraft(user: ManagedUser): Draft {
  return {
    role: user.role,
    employee_code: user.employee_code ?? "",
    is_active: Number(user.is_active ?? 1) === 1,
  };
}

export function AdminUsersPanel({ currentUserId }: { currentUserId: string }) {
  const { data, error, isLoading, mutate } = useSWR<ManagedUser[]>("admin-users", loadUsers, {
    revalidateOnFocus: false,
  });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; message: string } | null>(null);

  function updateDraft(user: ManagedUser, patch: Partial<Draft>) {
    setDrafts((current) => {
      const base = current[user.id] ?? toDraft(user);
      return { ...current, [user.id]: { ...base, ...patch } };
    });
  }

  async function save(user: ManagedUser) {
    const draft = drafts[user.id] ?? toDraft(user);
    setSavingId(user.id);
    setFeedback(null);

    try {
      const response = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          role: draft.role,
          isActive: draft.is_active,
          employeeCode: draft.employee_code.trim(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "We couldn't update this user.");

      await mutate();
      setDrafts((current) => {
        const next = { ...current };
        delete next[user.id];
        return next;
      });
      setFeedback({ tone: "success", message: `${user.full_name || user.email} was updated.` });
    } catch (saveError) {
      setFeedback({
        tone: "error",
        message: saveError instanceof Error ? saveError.message : "We couldn't update this user.",
      });
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="panel settings-panel admin-users-panel">
      <div className="panel-toolbar">
        <div>
          <p className="eyebrow">ADMINISTRATION</p>
          <h2>Users and roles</h2>
          <p>Assign workspace roles, link employee records, and deactivate accounts.</p>
        </div>
        <span className="panel-icon"><Users size={19} /></span>
      </div>

      {feedback && (
        <div className={`settings-feedback form-alert-${feedback.tone}`} role={feedback.tone === "error" ? "alert" : "status"}>
          {feedback.tone === "success" ? <Check size={16} /> : <AlertCircle size={16} />}
          <span>{feedback.message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setFeedback(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      {error && (
        <div className="data-error" role="alert">
          <strong>Users couldn&apos;t load.</strong>
          <span>{error instanceof Error ? error.message : "Please try again."}</span>
          <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
            Retry
          </button>
        </div>
      )}

      {isLoading && !data ? (
        <div className="loading-panel" role="status">Loading users…</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>USER</th>
                <th>ROLE</th>
                <th>EMPLOYEE CODE</th>
                <th>STATUS</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((user) => {
                const draft = drafts[user.id] ?? toDraft(user);
                const isSelf = user.id === currentUserId;
                const changed =
                  draft.role !== user.role ||
                  draft.is_active !== (Number(user.is_active ?? 1) === 1) ||
                  draft.employee_code.trim() !== (user.employee_code ?? "");

                return (
                  <tr key={user.id}>
                    <td data-label="User">
                      <div className="person-cell">
                        <span className="person-avatar">{user.full_name.slice(0, 1).toUpperCase()}</span>
                        <span>
                          <strong>{user.full_name}</strong>
                          <small>{user.email}</small>
                        </span>
                      </div>
                    </td>
                    <td data-label="Role">
                      <select
                        aria-label={`Role for ${user.email}`}
                        value={draft.role}
                        disabled={isSelf}
                        onChange={(event) => updateDraft(user, { role: event.target.value as UserRole })}
                      >
                        <option value="admin">Administrator</option>
                        <option value="hr">HR partner</option>
                        <option value="manager">Department manager</option>
                        <option value="employee">Employee</option>
                      </select>
                    </td>
                    <td data-label="Employee code">
                      <input
                        aria-label={`Employee code for ${user.email}`}
                        value={draft.employee_code}
                        maxLength={32}
                        placeholder="Not linked"
                        onChange={(event) => updateDraft(user, { employee_code: event.target.value })}
                      />
                    </td>
                    <td data-label="Status">
                      <label className="admin-active-toggle">
                        <input
                          type="checkbox"
                          checked={draft.is_active}
                          disabled={isSelf}
                          onChange={(event) => updateDraft(user, { is_active: event.target.checked })}
                        />
                        {draft.is_active ? "Active" : "Inactive"}
                      </label>
                    </td>
                    <td>
                      <button
                        className="button button-outline button-sm"
                        type="button"
                        disabled={!changed || savingId === user.id}
                        onClick={() => save(user)}
                      >
                        <Save size={14} />
                        {savingId === user.id ? "Saving…" : "Save"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="settings-note">
        <ShieldCheck size={18} />
        <p>
          Role changes take effect on the next request. Use named individual
          accounts for permanent role assignments.
        </p>
      </div>
    </section>
  );
}
