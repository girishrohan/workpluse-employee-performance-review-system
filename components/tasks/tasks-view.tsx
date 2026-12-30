"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Clock3,
  Inbox,
  ListChecks,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Timer,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type TaskAssigneesPayload,
  type TaskPriority,
  type TaskRecord,
  type TasksPayload,
  type TaskStatus,
} from "@/lib/tasks/types";

type Toast = { tone: "success" | "error"; text: string } | null;
type Role = "manager" | "employee" | "admin";

const STATUS_OPTIONS: Array<{ value: "" | TaskStatus; label: string }> = [
  { value: "", label: "All active" },
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

async function loadJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || "Something went wrong loading tasks.");
  }
  return payload as T;
}

function daysUntil(from: string, to: string): number {
  const parse = (value: string) =>
    Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  const a = parse(from);
  const b = parse(to);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : 0;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const raw = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw;
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${raw.slice(0, 10)}T12:00:00Z`));
}

function statusTone(status: TaskStatus): string {
  if (status === "completed") return "status-active";
  if (status === "in_progress") return "status-pending";
  if (status === "cancelled") return "status-muted";
  return "status-leave";
}

function priorityTone(priority: TaskPriority): string {
  if (priority === "high") return "priority-high";
  if (priority === "medium") return "priority-medium";
  return "priority-low";
}

function dueBadge(task: TaskRecord, today: string): { text: string; className: string } {
  const diff = daysUntil(today, task.dueDate);
  if (task.overdue) return { text: `Overdue by ${Math.abs(diff)}d`, className: "due-badge-overdue" };
  if (diff === 0) return { text: "Due today", className: "due-badge-soon" };
  if (diff === 1) return { text: "Due tomorrow", className: "due-badge-soon" };
  if (diff <= 3) return { text: `Due in ${diff}d`, className: "due-badge-soon" };
  return { text: `Due in ${diff}d`, className: "due-badge-ok" };
}

function TaskMetric({
  label,
  value,
  foot,
  icon,
  accent,
}: {
  label: string;
  value: string;
  foot: string;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <article className={`metric-card metric-${accent}`}>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon">{icon}</span>
      </div>
      <div className="metric-value-row">
        <strong>{value}</strong>
      </div>
      <p>{foot}</p>
    </article>
  );
}

function summarize(tasks: TaskRecord[], today: string) {
  const active = tasks.filter((task) => task.status !== "cancelled");
  return {
    total: active.length,
    inProgress: active.filter((task) => task.status === "in_progress").length,
    completed: active.filter((task) => task.status === "completed").length,
    overdue: active.filter((task) => task.overdue).length,
    today,
  };
}

export function TasksView({ role, fullName }: { role: Role; fullName: string }) {
  const [statusFilter, setStatusFilter] = useState<"" | TaskStatus>("");
  const [dueBefore, setDueBefore] = useState("");
  const [toast, setToast] = useState<Toast>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const key = useMemo(() => {
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);
    if (dueBefore) params.set("due_before", dueBefore);
    const query = params.toString();
    return query ? `/api/tasks?${query}` : "/api/tasks";
  }, [statusFilter, dueBefore]);

  const { data, error, isLoading, mutate } = useSWR<TasksPayload>(key, loadJson, {
    keepPreviousData: true,
    revalidateOnFocus: true,
    refreshInterval: 15000,
  });

  if (error && !data) {
    return (
      <div className="data-error" role="alert">
        <strong>Your tasks couldn&apos;t load.</strong>
        <span>{error instanceof Error ? error.message : "Check your connection and try again."}</span>
        <button className="button button-outline button-sm" type="button" onClick={() => mutate()}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  if (isLoading && !data) {
    return <div className="loading-panel" role="status">Loading your tasks…</div>;
  }

  return (
    <>
      <section className="panel tasks-hero">
        <div className="panel-toolbar">
          <div>
            <p className="eyebrow">{role === "admin" ? "WORKSPACE TASKS" : role === "manager" ? "DEPARTMENT TASKS" : "MY TASKS"}</p>
            <h2>
              {role === "admin"
                ? "Assign tasks to HR and Managers across the workspace."
                : role === "manager"
                ? data?.department
                  ? `Assign work across ${data.department}.`
                  : "Assign work to your department."
                : "Stay on top of what your manager assigned."}
            </h2>
            <p>
              {role === "admin"
                ? "Create tasks for HR and Manager accounts only. Employees cannot be assigned tasks."
                : role === "manager"
                ? "Create tasks, track progress, and get an email when an employee updates a task."
                : "Update your progress and add completion notes — your manager gets an email each time."}
            </p>
          </div>
          <span className="panel-icon"><ListChecks size={19} /></span>
        </div>
      </section>

      {role === "admin" ? (
        <ManagerTasks
          data={data}
          fullName={fullName}
          statusFilter={statusFilter}
          dueBefore={dueBefore}
          onStatusFilter={setStatusFilter}
          onDueBefore={setDueBefore}
          onToast={setToast}
          onRefresh={() => mutate()}
          includeReceived={false}
        />
      ) : role === "manager" ? (
        <ManagerTasks
          data={data}
          fullName={fullName}
          statusFilter={statusFilter}
          dueBefore={dueBefore}
          onStatusFilter={setStatusFilter}
          onDueBefore={setDueBefore}
          onToast={setToast}
          onRefresh={() => mutate()}
          includeReceived={true}
        />
      ) : (
        <EmployeeTasks data={data} onToast={setToast} onRefresh={() => mutate()} />
      )}

      {toast && (
        <div className={`tasks-toast ${toast.tone === "success" ? "tasks-toast-success" : "tasks-toast-error"}`} role="status">
          {toast.tone === "success" ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}
          <span>{toast.text}</span>
        </div>
      )}
    </>
  );
}

function ManagerTasks({
  data,
  fullName,
  statusFilter,
  dueBefore,
  onStatusFilter,
  onDueBefore,
  onToast,
  onRefresh,
  includeReceived = true,
}: {
  data?: TasksPayload;
  fullName: string;
  statusFilter: "" | TaskStatus;
  dueBefore: string;
  onStatusFilter: (value: "" | TaskStatus) => void;
  onDueBefore: (value: string) => void;
  onToast: (toast: Toast) => void;
  onRefresh: () => void;
  includeReceived?: boolean;
}) {
  const tasks = data?.tasks ?? [];
  const summary = summarize(tasks, data?.today ?? "");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<TaskRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TaskRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [selectedAssigneeId, setSelectedAssigneeId] = useState<string | null>(null);
  const [receivedBusyId, setReceivedBusyId] = useState<string | null>(null);

  const {
    data: assigneeData,
    error: assigneeError,
    isLoading: assigneesLoading,
  } = useSWR<TaskAssigneesPayload>(editorOpen ? "/api/tasks/assignees" : null, loadJson, {
    revalidateOnFocus: false,
  });

  const {
    data: receivedData,
    error: receivedError,
    isLoading: receivedLoading,
    mutate: receivedMutate,
  } = useSWR<TasksPayload>(
    includeReceived ? "/api/tasks?view=received" : null,
    loadJson,
    {
      keepPreviousData: true,
      revalidateOnFocus: true,
      refreshInterval: 15000,
    }
  );

  const { mutate: globalMutate } = useSWRConfig();

  async function updateReceivedStatus(task: TaskRecord, status: TaskStatus, successText: string) {
    if (receivedBusyId) return;
    setReceivedBusyId(task.id);
    try {
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        onToast({ tone: "error", text: payload.error || "We couldn't update this task." });
        return;
      }
      onToast({ tone: "success", text: successText });
      await receivedMutate();
      await globalMutate(
        (k: string) => typeof k === "string" && k.startsWith("/api/notifications"),
        undefined,
        { revalidate: true }
      ).catch(() => undefined);
    } catch {
      onToast({ tone: "error", text: "Network error — please try again." });
    } finally {
      setReceivedBusyId(null);
    }
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);

    const form = new FormData(event.currentTarget as HTMLFormElement);
    const payload = editing
      ? {
          title: form.get("title"),
          description: form.get("description"),
          due_date: form.get("due_date"),
          priority: form.get("priority"),
        }
      : {
          title: form.get("title"),
          description: form.get("description"),
          due_date: form.get("due_date"),
          priority: form.get("priority"),
          assigned_to_employee_id: form.get("assigned_to_employee_id"),
          assigned_to_user_id: form.get("assigned_to_employee_id"),
        };

    // Validate assignee selection for new tasks.
    if (!editing && !selectedAssigneeId) {
      onToast({
        tone: "error",
        text: includeReceived
          ? "Please select an employee from your department."
          : "Please select an HR or Manager assignee.",
      });
      setBusy(false);
      return;
    }

    try {
      const response = await fetch(editing ? `/api/tasks/${editing.id}` : "/api/tasks", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        onToast({ tone: "error", text: body.error || "We couldn't save this task." });
        return;
      }
      onToast({
        tone: "success",
        text: editing ? "Task updated." : "Task assigned — an email is on its way to the employee.",
      });
      setEditorOpen(false);
      setEditing(null);
      setAssigneeSearch("");
      setSelectedAssigneeId(null);
      onRefresh();
      if (includeReceived) void receivedMutate();
      // Trigger notification bell refetch so the assignee sees the new alert immediately.
      try {
        await globalMutate(
          (key: string) => typeof key === "string" && key.startsWith("/api/notifications"),
          undefined,
          { revalidate: true }
        );
      } catch {
        // Silent fail — notifications are a convenience, not critical.
      }
    } catch {
      onToast({ tone: "error", text: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  async function removeTask(task: TaskRecord) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        onToast({ tone: "error", text: body.error || "We couldn't remove this task." });
        return;
      }
      onToast({ tone: "success", text: `Removed "${task.title}".` });
      setConfirmDelete(null);
      onRefresh();
    } catch {
      onToast({ tone: "error", text: "Network error — please try again." });
    } finally {
      setBusy(false);
    }
  }

  const receivedTasks = receivedData?.tasks ?? [];
  const receivedSummary = summarize(receivedTasks, receivedData?.today ?? "");

  return (
    <>
      <section className="metric-grid" aria-label="Task metrics">
        <TaskMetric
          label="Active tasks"
          value={String(summary.total)}
          foot={`${summary.inProgress} in progress · ${summary.total - summary.inProgress - summary.completed} pending`}
          icon={<ClipboardList size={18} />}
          accent="teal"
        />
        <TaskMetric
          label="In progress"
          value={String(summary.inProgress)}
          foot="Being worked on right now"
          icon={<Timer size={18} />}
          accent="amber"
        />
        <TaskMetric
          label="Completed"
          value={String(summary.completed)}
          foot="Finished by your team"
          icon={<CheckCircle2 size={18} />}
          accent="navy"
        />
        <TaskMetric
          label="Overdue"
          value={String(summary.overdue)}
          foot={summary.overdue ? "Past due date, still open" : "Everything is on schedule"}
          icon={<CalendarClock size={18} />}
          accent={summary.overdue ? "rose" : "plum"}
        />
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Department tasks</h2>
            <p>{data?.department ? `${data.department} · tasks you assigned` : "Tasks you assigned to your department"}</p>
          </div>
          <div className="tasks-toolbar-actions">
            <button className="button button-outline button-sm" type="button" onClick={onRefresh}>
              <RefreshCw size={14} /> Refresh
            </button>
            <label className="tasks-filter">
              <span>Status</span>
              <select value={statusFilter} onChange={(event) => onStatusFilter(event.target.value as "" | TaskStatus)}>
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.label} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="tasks-filter">
              <span>Due by</span>
              <input type="date" value={dueBefore} onChange={(event) => onDueBefore(event.target.value)} />
            </label>
            <button
              className="button button-primary"
              type="button"
              onClick={() => {
                setEditing(null);
                setAssigneeSearch("");
                setSelectedAssigneeId(null);
                setEditorOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" /> Assign task
            </button>
          </div>
        </div>

        {tasks.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>TASK</th>
                  <th>ASSIGNEE</th>
                  <th>PRIORITY</th>
                  <th>DUE</th>
                  <th>STATUS</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const badge = dueBadge(task, data?.today ?? task.dueDate);
                  return (
                    <tr key={task.id}>
                      <td data-label="Task">
                        <div className="task-title-cell">
                          <strong>{task.title}</strong>
                          {task.description && <small>{task.description}</small>}
                          {task.employeeNote && <small className="task-note">Note: {task.employeeNote}</small>}
                        </div>
                      </td>
                      <td data-label="Assignee">
                        <div className="person-cell">
                          <span className="person-avatar">{initials(task.assignedToName)}</span>
                          <span>
                            <strong>{task.assignedToName}</strong>
                            <small>{task.assignedToCode ?? task.assignedToEmail}</small>
                          </span>
                        </div>
                      </td>
                      <td data-label="Priority">
                        <span className={`priority-chip ${priorityTone(task.priority)}`}>
                          {TASK_PRIORITY_LABELS[task.priority]}
                        </span>
                      </td>
                      <td data-label="Due">
                        <div className="due-cell">
                          <span>{formatDate(task.dueDate)}</span>
                          <span className={`due-badge ${badge.className}`}>{badge.text}</span>
                        </div>
                      </td>
                      <td data-label="Status">
                        <span className={`status-pill ${statusTone(task.status)}`}><i />{TASK_STATUS_LABELS[task.status]}</span>
                      </td>
                      <td data-label="Actions">
                        <div className="row-actions">
                          <button
                            className="icon-button"
                            type="button"
                            aria-label={`Edit ${task.title}`}
                            onClick={() => { setEditing(task); setEditorOpen(true); }}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="icon-button icon-danger"
                            type="button"
                            aria-label={`Remove ${task.title}`}
                            onClick={() => setConfirmDelete(task)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-state-icon"><ClipboardList size={19} /></span>
            <h3>No tasks yet</h3>
            <p>Assign the first task to one of your department employees.</p>
          </div>
        )}
      </section>

      {includeReceived && (
        <section className="panel">
          <div className="panel-toolbar">
            <div>
              <h2>Assigned by Admin</h2>
              <p>Tasks assigned to you by the workspace administrator.</p>
            </div>
            <div className="tasks-toolbar-actions">
              <button className="button button-outline button-sm" type="button" onClick={() => receivedMutate()}>
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
          </div>

          {receivedLoading ? (
            <div className="loading-panel" role="status">Loading assigned tasks…</div>
          ) : receivedError ? (
            <div className="data-error" role="alert">
              <strong>Could not load assigned tasks.</strong>
              <span>{(receivedError as Error).message}</span>
            </div>
          ) : (
            <>
              <div className="metric-grid" aria-label="Assigned task metrics">
                <TaskMetric
                  label="Total assigned"
                  value={String(receivedSummary.total)}
                  foot={`${receivedSummary.inProgress} in progress · ${receivedSummary.total - receivedSummary.inProgress - receivedSummary.completed} pending`}
                  icon={<Inbox size={18} />}
                  accent="amber"
                />
                <TaskMetric
                  label="Pending"
                  value={String(receivedSummary.total - receivedSummary.inProgress - receivedSummary.completed - receivedSummary.overdue)}
                  foot="Not yet started"
                  icon={<Clock3 size={18} />}
                  accent="plum"
                />
                <TaskMetric
                  label="In progress"
                  value={String(receivedSummary.inProgress)}
                  foot="Being worked on"
                  icon={<Timer size={18} />}
                  accent="teal"
                />
                <TaskMetric
                  label="Completed"
                  value={String(receivedSummary.completed)}
                  foot="Finished tasks"
                  icon={<CheckCircle2 size={18} />}
                  accent="navy"
                />
              </div>
              {receivedTasks.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>TASK</th>
                        <th>ASSIGNER</th>
                        <th>PRIORITY</th>
                        <th>DUE</th>
                        <th>STATUS</th>
                        <th><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {receivedTasks.map((task) => {
                        const badge = dueBadge(task, receivedData?.today ?? task.dueDate);
                        return (
                          <tr key={task.id}>
                            <td data-label="Task">
                              <div className="task-title-cell">
                                <strong>{task.title}</strong>
                                {task.description && <small>{task.description}</small>}
                              </div>
                            </td>
                            <td data-label="Assigner">
                              <div className="person-cell">
                                <span className="person-avatar">{initials(task.assignedByName)}</span>
                                <span>
                                  <strong>{task.assignedByName}</strong>
                                  <small>Admin</small>
                                </span>
                              </div>
                            </td>
                            <td data-label="Priority">
                              <span className={`priority-chip ${priorityTone(task.priority)}`}>
                                {TASK_PRIORITY_LABELS[task.priority]}
                              </span>
                            </td>
                            <td data-label="Due">
                              <div className="due-cell">
                                <span>{formatDate(task.dueDate)}</span>
                                <span className={`due-badge ${badge.className}`}>{badge.text}</span>
                              </div>
                            </td>
                            <td data-label="Status">
                              <span className={`status-pill ${statusTone(task.status)}`}><i />{TASK_STATUS_LABELS[task.status]}</span>
                            </td>
                            <td data-label="Actions">
                              <div className="row-actions">
                                {task.status !== "completed" && (
                                  <button
                                    className="button button-outline button-sm"
                                    type="button"
                                    disabled={receivedBusyId === task.id}
                                    onClick={() =>
                                      updateReceivedStatus(
                                        task,
                                        task.status === "pending" ? "in_progress" : "completed",
                                        task.status === "pending"
                                          ? "Marked in progress — admin has been notified."
                                          : "Task completed — admin has been notified."
                                      )
                                    }
                                  >
                                    {task.status === "pending" ? "Start" : "Complete"}
                                  </button>
                                )}
                                {task.status === "completed" && (
                                  <button
                                    className="button button-outline button-sm"
                                    type="button"
                                    disabled={receivedBusyId === task.id}
                                    onClick={() => updateReceivedStatus(task, "pending", "Task reopened.")}
                                  >
                                    Reopen
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <span className="empty-state-icon"><Inbox size={19} /></span>
                  <h3>No assigned tasks</h3>
                  <p>Tasks assigned to you by the administrator will appear here.</p>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {editorOpen && (
        <div className="confirm-backdrop">
          <section className="panel modal-panel">
            <div className="panel-toolbar">
              <div>
                <p className="eyebrow">{editing ? "EDIT TASK" : "ASSIGN TASK"}</p>
                <h2>{editing ? "Update task" : includeReceived ? "New department task" : "Assign task to HR or Manager"}</h2>
                <p>{assigneeData?.department ? `Department: ${assigneeData.department}` : includeReceived ? "Pick an employee from your department." : "Pick an HR partner or department manager."}</p>
              </div>
              <button className="icon-button" type="button" aria-label="Close form" onClick={() => { setEditorOpen(false); setEditing(null); }}>
                <X size={18} />
              </button>
            </div>

            {assigneeError ? (
              <div className="data-error" role="alert">
                <strong>Couldn&apos;t load your department employees.</strong>
                <span>{assigneeError instanceof Error ? assigneeError.message : "Try again."}</span>
              </div>
            ) : (
              <form className="data-form" onSubmit={submitTask}>
                {!editing && (
                  <label className="field field-wide">
                    <span>Employee</span>
                    <div className="employee-picker">
                      <input
                        type="text"
                        value={assigneeSearch}
                        placeholder="Search by name, email, or employee ID"
                        onChange={(event) => {
                          setAssigneeSearch(event.target.value);
                          // Clear selection when search changes so the user re-picks
                          if (event.target.value.trim()) setSelectedAssigneeId(null);
                        }}
                      />
                      <ul className="employee-picker-list">
                        {(assigneeData?.assignees ?? [])
                          .filter((assignee) => {
                            const q = assigneeSearch.trim().toLowerCase();
                            if (!q) return true;
                            return (
                              assignee.fullName.toLowerCase().includes(q) ||
                              assignee.email.toLowerCase().includes(q) ||
                              (assignee.employeeCode ?? "").toLowerCase().includes(q)
                            );
                          })
                          .map((assignee) => (
                            <li
                              key={assignee.id}
                              className={`employee-picker-item ${
                                selectedAssigneeId === assignee.id
                                  ? "employee-picker-item-selected"
                                  : ""
                              }`}
                              onClick={() => {
                                setSelectedAssigneeId(assignee.id);
                                setAssigneeSearch(assignee.fullName);
                              }}
                            >
                              <span className="employee-picker-name">
                                {assignee.fullName}
                              </span>
                              <span className="employee-picker-meta">
                                {assignee.jobTitle}
                                {assignee.employeeCode ? ` · ${assignee.employeeCode}` : ""}
                              </span>
                            </li>
                          ))}
                      </ul>
                      <input
                        type="hidden"
                        name="assigned_to_employee_id"
                        value={selectedAssigneeId ?? ""}
                      />
                      <input
                        type="hidden"
                        name="assigned_to_user_id"
                        value={selectedAssigneeId ?? ""}
                      />
                    </div>
                  </label>
                )}
                {(!assigneesLoading && assigneeData?.assignees && assigneeData.assignees.filter((assignee) => {
                  const q = assigneeSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    assignee.fullName.toLowerCase().includes(q) ||
                    assignee.email.toLowerCase().includes(q) ||
                    (assignee.employeeCode ?? "").toLowerCase().includes(q)
                  );
                }).length === 0) && (
                  <p className="tasks-assignee-hint">
                    {assigneeSearch.trim()
                      ? "No employees match your search."
                      : "No active employees found in your department yet. Add employees to this department in the directory, then assign tasks here."}
                  </p>
                )}
                <label className="field field-wide">
                  <span>Task title</span>
                  <input name="title" defaultValue={editing?.title ?? ""} required minLength={3} maxLength={140} placeholder="Prepare the Q1 campaign brief" />
                </label>
                <label className="field field-wide">
                  <span>Description</span>
                  <textarea name="description" defaultValue={editing?.description ?? ""} maxLength={2000} rows={3} placeholder="What does done look like? Add links or context." />
                </label>
                <label className="field">
                  <span>Due date</span>
                  <input type="date" name="due_date" defaultValue={editing?.dueDate ?? ""} required />
                </label>
                <label className="field">
                  <span>Priority</span>
                  <select name="priority" defaultValue={editing?.priority ?? "medium"}>
                    {TASK_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>
                    ))}
                  </select>
                </label>
                <div className="form-actions">
                  <button className="button button-outline" type="button" onClick={() => { setEditorOpen(false); setEditing(null); }}>
                    Cancel
                  </button>
                  <button className="button button-primary" type="submit" disabled={busy}>
                    {busy ? <Loader2 size={16} className="spin" /> : <Plus size={16} aria-hidden="true" />}
                    {editing ? "Save changes" : "Assign task"}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {confirmDelete && (
        <div className="confirm-backdrop">
          <section className="panel modal-panel modal-panel-sm">
            <div className="panel-toolbar">
              <div>
                <h2>Remove this task?</h2>
                <p>&ldquo;{confirmDelete.title}&rdquo; will be permanently removed for {confirmDelete.assignedToName}.</p>
              </div>
            </div>
            <div className="form-actions">
              <button className="button button-outline" type="button" onClick={() => setConfirmDelete(null)}>
                Keep task
              </button>
              <button className="button button-danger" type="button" disabled={busy} onClick={() => removeTask(confirmDelete)}>
                {busy ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} Remove
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function EmployeeTasks({
  data,
  onToast,
  onRefresh,
}: {
  data?: TasksPayload;
  onToast: (toast: Toast) => void;
  onRefresh: () => void;
}) {
  const tasks = data?.tasks ?? [];
  const summary = summarize(tasks, data?.today ?? "");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  async function patchTask(task: TaskRecord, body: Record<string, unknown>, successText: string) {
    if (busyId) return;
    setBusyId(task.id);
    try {
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        onToast({ tone: "error", text: payload.error || "We couldn't update this task." });
        return;
      }
      onToast({ tone: "success", text: successText });
      onRefresh();
    } catch {
      onToast({ tone: "error", text: "Network error — please try again." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <section className="metric-grid" aria-label="My task metrics">
        <TaskMetric
          label="Assigned to me"
          value={String(summary.total)}
          foot={`${summary.inProgress} in progress · ${summary.total - summary.inProgress - summary.completed} pending`}
          icon={<ClipboardList size={18} />}
          accent="teal"
        />
        <TaskMetric
          label="In progress"
          value={String(summary.inProgress)}
          foot="Keep the momentum going"
          icon={<Timer size={18} />}
          accent="amber"
        />
        <TaskMetric
          label="Completed"
          value={String(summary.completed)}
          foot="Nice work — updates emailed to your manager"
          icon={<CheckCircle2 size={18} />}
          accent="navy"
        />
        <TaskMetric
          label="Overdue"
          value={String(summary.overdue)}
          foot={summary.overdue ? "These need attention first" : "You're all caught up"}
          icon={<CalendarClock size={18} />}
          accent={summary.overdue ? "rose" : "plum"}
        />
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Assigned by Manager</h2>
            <p>Tasks assigned to you by your department manager.</p>
          </div>
        </div>

        {tasks.length ? (
          <div className="task-card-list">
            {tasks.map((task) => {
              const badge = dueBadge(task, data?.today ?? task.dueDate);
              const busy = busyId === task.id;
              const noteValue = notes[task.id] ?? task.employeeNote ?? "";
              const noteDirty = (notes[task.id] ?? "") !== (task.employeeNote ?? "");
              return (
                <article className="task-card" key={task.id}>
                  <div className="task-card-head">
                    <div className="task-title-cell">
                      <strong>{task.title}</strong>
                      {task.description && <small>{task.description}</small>}
                    </div>
                    <span className={`status-pill ${statusTone(task.status)}`}>
                      <i />{TASK_STATUS_LABELS[task.status]}
                    </span>
                  </div>
                  <div className="task-card-meta">
                    <span className={`priority-chip ${priorityTone(task.priority)}`}>
                      {TASK_PRIORITY_LABELS[task.priority]} priority
                    </span>
                    <span className="due-cell">
                      <span>{formatDate(task.dueDate)}</span>
                      <span className={`due-badge ${badge.className}`}>{badge.text}</span>
                    </span>
                    <span className="task-manager">Assigned by {task.assignedByName}</span>
                  </div>
                  {task.status === "completed" && task.completedAt && (
                    <p className="task-note">Completed {formatDate(task.completedAt)}</p>
                  )}

                  <label className="field task-note-field">
                    <span>Completion note or link</span>
                    <input
                      value={noteValue}
                      maxLength={1000}
                      placeholder="Add a note or a link to your work"
                      onChange={(event) => setNotes((current) => ({ ...current, [task.id]: event.target.value }))}
                    />
                  </label>

                  <div className="task-actions">
                    {task.status !== "completed" && (
                      <button
                        className="button button-outline button-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => patchTask(task, { status: "in_progress" }, "Marked in progress — your manager has been notified.")}
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : <PlayCircle size={14} />}
                        {task.status === "pending" ? "Start task" : "Keep in progress"}
                      </button>
                    )}
                    <button
                      className="button button-primary button-sm"
                      type="button"
                      disabled={busy || task.status === "completed"}
                      onClick={() => patchTask(task, { status: "completed", employee_note: noteValue || null }, "Task completed — your manager has been notified.")}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
                      Mark completed
                    </button>
                    {task.status === "completed" && (
                      <button
                        className="button button-outline button-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => patchTask(task, { status: "pending" }, "Task reopened.")}
                      >
                        {busy ? <Loader2 size={14} className="spin" /> : <Undo2 size={14} />} Reopen
                      </button>
                    )}
                    {noteDirty && (
                      <button
                        className="button button-outline button-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => patchTask(task, { employee_note: noteValue || null }, "Note saved.")}
                      >
                        Save note
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-state-icon"><ClipboardList size={19} /></span>
            <h3>No tasks assigned yet</h3>
            <p>When your manager assigns you a task it will appear here, and you&apos;ll get an email.</p>
          </div>
        )}
      </section>
    </>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}
