import 'server-only';
import { randomUUID } from 'crypto';
import { ensureTasksTable, getDb, type Database } from '@/lib/db/client';
import { officeNow } from '@/lib/attendance/service';
import type { VerifiedSession } from '@/lib/auth/dal';
import { sendTaskAssignedEmail, sendTaskStatusEmail } from './notifications';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CreateTaskInput,
  type TaskAssignee,
  type TaskAssigneesPayload,
  type TaskFilters,
  type TaskPriority,
  type TaskRecord,
  type TasksPayload,
  type TaskStatus,
  type UpdateTaskInput,
} from './types';

type TaskJoinRow = {
  id: string;
  title: string;
  description: string | null;
  department: string;
  assigned_to_user_id: string;
  assigned_to_name: string;
  assigned_to_email: string;
  assigned_to_code: string | null;
  assigned_by_manager_id: string;
  assigned_by_name: string;
  assigned_by_email: string;
  due_date: string;
  priority: string;
  status: string;
  employee_note: string | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type AssigneeRow = {
  id: string;
  full_name: string;
  email: string;
  employee_code: string | null;
  job_title: string | null;
};

type AssigneeLookupRow = {
  id: string;
  full_name: string;
  email: string;
  is_active: number | null;
  role: string | null;
  department: string | null;
};

/** Users may be linked to an employee record by code, or by email as a fallback. */
const EMPLOYEE_LINK_PREDICATE = `
  (
    (u.employee_code IS NOT NULL AND e.employee_code = u.employee_code)
    OR (u.employee_code IS NULL AND e.email IS NOT NULL AND LOWER(e.email) = LOWER(u.email))
  )`;

function asStatus(value: unknown): TaskStatus | null {
  const normalized = String(value ?? '').trim();
  return (TASK_STATUSES as readonly string[]).includes(normalized)
    ? (normalized as TaskStatus)
    : null;
}

function asPriority(value: unknown): TaskPriority | null {
  const normalized = String(value ?? '').trim().toLowerCase();
  return (TASK_PRIORITIES as readonly string[]).includes(normalized)
    ? (normalized as TaskPriority)
    : null;
}

function asDateKey(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function mapTask(row: TaskJoinRow, today: string): TaskRecord {
  const status = asStatus(row.status) ?? 'pending';
  const priority = asPriority(row.priority) ?? 'medium';
  return {
    id: String(row.id),
    title: row.title,
    description: row.description,
    department: row.department,
    assignedToUserId: String(row.assigned_to_user_id),
    assignedToName: row.assigned_to_name,
    assignedToEmail: row.assigned_to_email,
    assignedToCode: row.assigned_to_code,
    assignedByManagerId: String(row.assigned_by_manager_id),
    assignedByName: row.assigned_by_name,
    dueDate: row.due_date,
    priority,
    status,
    employeeNote: row.employee_note,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    overdue: (status === 'pending' || status === 'in_progress') && row.due_date < today,
  };
}

/**
 * Resolve the department a manager leads, from the employee record linked to
 * their user account (employee_code first, email fallback).
 */
async function resolveManagerDepartment(
  db: Database,
  session: VerifiedSession
): Promise<string | null> {
  if (session.employeeCode) {
    const byCode = await db.get<{ department: string | null }>(
      'SELECT department FROM employees WHERE employee_code = ?',
      session.employeeCode
    );
    if (byCode?.department) return byCode.department;
  }

  const byEmail = await db.get<{ department: string | null }>(
    `SELECT department FROM employees
      WHERE email IS NOT NULL AND LOWER(email) = LOWER(?)
      ORDER BY created_at ASC
      LIMIT 1`,
    session.email
  );
  return byEmail?.department ?? null;
}

/** Department employees who have an active sign-in account (task assignees). */
async function listDepartmentAssignees(
  db: Database,
  department: string
): Promise<TaskAssignee[]> {
  const rows = await db.all<AssigneeRow[]>(
    `SELECT u.id, u.full_name, u.email, u.employee_code,
            (SELECT e.job_title FROM employees e
              WHERE ${EMPLOYEE_LINK_PREDICATE}
              ORDER BY e.employee_id LIMIT 1) AS job_title
       FROM users u
      WHERE LOWER(u.role) = 'employee'
        AND COALESCE(u.is_active, 1) = 1
        AND EXISTS (
          SELECT 1 FROM employees e
           WHERE e.department = ? AND ${EMPLOYEE_LINK_PREDICATE}
        )
      ORDER BY u.full_name COLLATE NOCASE`,
    department
  );
  return rows.map((row) => ({
    id: String(row.id),
    fullName: row.full_name,
    email: row.email,
    employeeCode: row.employee_code,
    jobTitle: row.job_title ?? 'Team member',
  }));
}

const TASK_SELECT = `
  SELECT t.id, t.title, t.description, t.department,
         t.assigned_to_user_id, t.assigned_by_manager_id,
         t.due_date, t.priority, t.status, t.employee_note,
         t.completed_at, t.created_at, t.updated_at,
         tu.full_name AS assigned_to_name, tu.email AS assigned_to_email,
         tu.employee_code AS assigned_to_code,
         mu.full_name AS assigned_by_name, mu.email AS assigned_by_email
    FROM tasks t
    JOIN users tu ON tu.id = t.assigned_to_user_id
    JOIN users mu ON mu.id = t.assigned_by_manager_id`;

/**
 * Role-scoped task list.
 * Managers see every task they assigned; employees see every task assigned to
 * them. Cancelled tasks are hidden unless explicitly filtered for.
 */
export async function listTasks(
  session: VerifiedSession,
  filters: TaskFilters = {}
): Promise<TasksPayload> {
  const db = await getDb();
  await ensureTasksTable(db);

  const today = officeNow().date;
  const clauses: string[] = [];
  const args: (string | null)[] = [];

  if (session.role === 'manager') {
    clauses.push('t.assigned_by_manager_id = ?');
    args.push(session.userId);
  } else {
    clauses.push('t.assigned_to_user_id = ?');
    args.push(session.userId);
  }

  const status = filters.status ? asStatus(filters.status) : null;
  if (status) {
    clauses.push('t.status = ?');
    args.push(status);
  } else {
    clauses.push("t.status != 'cancelled'");
  }

  const dueBefore = asDateKey(filters.dueBefore);
  if (dueBefore) {
    clauses.push('t.due_date <= ?');
    args.push(dueBefore);
  }

  const dueAfter = asDateKey(filters.dueAfter);
  if (dueAfter) {
    clauses.push('t.due_date >= ?');
    args.push(dueAfter);
  }

  const rows = await db.all<TaskJoinRow[]>(
    `${TASK_SELECT}
      WHERE ${clauses.join(' AND ')}
      ORDER BY t.due_date ASC, t.created_at DESC`,
    ...args
  );

  const department =
    session.role === 'manager' ? await resolveManagerDepartment(db, session) : null;

  return {
    role: session.role === 'manager' ? 'manager' : 'employee',
    department,
    today,
    tasks: rows.map((row) => mapTask(row, today)),
  };
}

/** Employees in the signed-in manager's department (for the assign picker). */
export async function getTaskAssignees(session: VerifiedSession): Promise<TaskAssigneesPayload> {
  const db = await getDb();
  await ensureTasksTable(db);

  const department = await resolveManagerDepartment(db, session);
  if (!department) return { department: null, assignees: [] };

  return { department, assignees: await listDepartmentAssignees(db, department) };
}

/**
 * Create a department task. Managers only; the assignee must be an active
 * employee account inside the manager's own department.
 */
export async function createTask(
  session: VerifiedSession,
  input: CreateTaskInput,
  requestOrigin?: string
): Promise<{ task?: TaskRecord; error?: string; status: number }> {
  const db = await getDb();
  await ensureTasksTable(db);

  if (session.role !== 'manager') {
    return { error: 'Only department managers can assign tasks.', status: 403 };
  }

  const department = await resolveManagerDepartment(db, session);
  if (!department) {
    return {
      error: 'Your account is not linked to a department yet. Ask an administrator to set your employee code.',
      status: 400,
    };
  }

  const title = String(input.title ?? '').trim();
  if (title.length < 3 || title.length > 140) {
    return { error: 'Give the task a title between 3 and 140 characters.', status: 400 };
  }

  const description = input.description ? String(input.description).trim().slice(0, 2000) : null;
  const dueDate = asDateKey(input.dueDate);
  if (!dueDate) {
    return { error: 'Pick a due date (YYYY-MM-DD).', status: 400 };
  }

  const priority = asPriority(input.priority) ?? 'medium';

  const assignee = await db.get<AssigneeLookupRow>(
    `SELECT u.id, u.full_name, u.email, u.is_active, LOWER(u.role) AS role,
            (SELECT e.department FROM employees e
              WHERE ${EMPLOYEE_LINK_PREDICATE}
              ORDER BY e.employee_id LIMIT 1) AS department
       FROM users u
      WHERE u.id = ?`,
    input.assignedToUserId
  );

  if (!assignee || Number(assignee.is_active ?? 1) === 0 || assignee.role !== 'employee') {
    return { error: 'Pick an active employee account to assign this task to.', status: 400 };
  }
  if (assignee.department !== department) {
    return {
      error: `You can only assign tasks inside your own department (${department}).`,
      status: 400,
    };
  }

  const id = randomUUID();
  await db.run(
    `INSERT INTO tasks
       (id, title, description, department, assigned_to_user_id, assigned_by_manager_id,
        due_date, priority, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending',
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    title,
    description,
    department,
    assignee.id,
    session.userId,
    dueDate,
    priority
  );

  const row = await db.get<TaskJoinRow>(`${TASK_SELECT} WHERE t.id = ?`, id);
  const task = row ? mapTask(row, officeNow().date) : undefined;

  // Best-effort notification: never blocks or fails the assignment itself.
  await sendTaskAssignedEmail({
    to: assignee.email,
    employeeName: assignee.full_name,
    taskTitle: title,
    description,
    priority,
    dueDate,
    managerName: session.fullName,
    department,
    requestOrigin,
  });

  return { task, status: 201 };
}

/**
 * Update a task.
 * Employees (the assignee) may change status and add a completion note;
 * managers (the assigner) may edit the task fields or cancel it.
 */
export async function updateTask(
  session: VerifiedSession,
  taskId: string,
  input: UpdateTaskInput,
  requestOrigin?: string
): Promise<{ task?: TaskRecord; error?: string; status: number }> {
  const db = await getDb();
  await ensureTasksTable(db);

  const row = await db.get<TaskJoinRow>(`${TASK_SELECT} WHERE t.id = ?`, taskId);

  if (!row) {
    return { error: 'Task not found.', status: 404 };
  }

  const isAssignee = row.assigned_to_user_id === session.userId;
  const isManager = row.assigned_by_manager_id === session.userId;

  if (!isAssignee && !isManager) {
    return { error: 'This task belongs to a different user.', status: 403 };
  }

  const updates: string[] = [];
  const values: (string | null)[] = [];
  let notifyManager: { status: TaskStatus; note: string | null } | null = null;

  if (session.role === 'employee') {
    if (!isAssignee) {
      return { error: 'You can only update tasks assigned to you.', status: 403 };
    }
    const managerOnly = ['title', 'description', 'dueDate', 'priority', 'assignedToUserId'].some(
      (field) => (input as Record<string, unknown>)[field] !== undefined
    );
    if (managerOnly) {
      return { error: 'Employees can only update the status and their notes.', status: 403 };
    }

    if (input.status !== undefined) {
      const status = asStatus(input.status);
      if (!status || status === 'cancelled') {
        return { error: 'Choose pending, in progress, or completed.', status: 400 };
      }
      if (status !== asStatus(row.status)) {
        updates.push('status = ?');
        values.push(status);
        updates.push(
          status === 'completed'
            ? `completed_at = COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
            : 'completed_at = NULL'
        );
        notifyManager = { status, note: null };
      }
    }

    if (input.employeeNote !== undefined) {
      const note = input.employeeNote ? String(input.employeeNote).trim().slice(0, 1000) : null;
      const noteChanged = (row.employee_note ?? null) !== note;
      updates.push('employee_note = ?');
      values.push(note);
      if (notifyManager) {
        notifyManager.note = note;
      } else if (noteChanged) {
        // Note-only edits still notify the manager, using the current status.
        notifyManager = { status: asStatus(row.status) ?? 'pending', note };
      }
    }

    if (updates.length === 0) {
      return { error: 'Nothing to update.', status: 400 };
    }
  } else {
    if (!isManager) {
      return { error: 'You can only edit tasks you assigned.', status: 403 };
    }

    if (input.title !== undefined) {
      const title = String(input.title ?? '').trim();
      if (title.length < 3 || title.length > 140) {
        return { error: 'Keep the title between 3 and 140 characters.', status: 400 };
      }
      updates.push('title = ?');
      values.push(title);
    }

    if (input.description !== undefined) {
      updates.push('description = ?');
      values.push(input.description ? String(input.description).trim().slice(0, 2000) : null);
    }

    if (input.dueDate !== undefined) {
      const dueDate = asDateKey(input.dueDate);
      if (!dueDate) return { error: 'Pick a due date (YYYY-MM-DD).', status: 400 };
      updates.push('due_date = ?');
      values.push(dueDate);
    }

    if (input.priority !== undefined) {
      const priority = asPriority(input.priority);
      if (!priority) return { error: 'Priority must be low, medium, or high.', status: 400 };
      updates.push('priority = ?');
      values.push(priority);
    }

    if (input.status !== undefined) {
      const status = asStatus(input.status);
      if (!status) return { error: 'Unknown status.', status: 400 };
      if (status !== asStatus(row.status)) {
        updates.push('status = ?');
        values.push(status);
        updates.push(
          status === 'completed'
            ? `completed_at = COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
            : 'completed_at = NULL'
        );
      }
    }

    if (updates.length === 0) {
      return { error: 'Nothing to update.', status: 400 };
    }
  }

  updates.push(`updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`);
  await db.run(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ?`, ...values, taskId);

  const updatedRow = await db.get<TaskJoinRow>(`${TASK_SELECT} WHERE t.id = ?`, taskId);
  const task = updatedRow ? mapTask(updatedRow, officeNow().date) : undefined;

  if (notifyManager) {
    // Best-effort: an SMTP outage never blocks the employee's update.
    await sendTaskStatusEmail({
      to: row.assigned_by_email,
      managerName: row.assigned_by_name,
      employeeName: session.fullName,
      taskTitle: row.title,
      status: notifyManager.status,
      employeeNote: notifyManager.note,
      occurredAt: new Date().toISOString(),
      requestOrigin,
    });
  }

  return { task, status: 200 };
}

/** Cancel-and-remove a task. Managers only, and only tasks they assigned. */
export async function deleteTask(
  session: VerifiedSession,
  taskId: string
): Promise<{ error?: string; status: number }> {
  const db = await getDb();
  await ensureTasksTable(db);

  const row = await db.get<{ assigned_by_manager_id: string; assigned_to_user_id: string }>(
    'SELECT assigned_by_manager_id, assigned_to_user_id FROM tasks WHERE id = ?',
    taskId
  );

  if (!row) return { error: 'Task not found.', status: 404 };
  if (session.role !== 'manager' || row.assigned_by_manager_id !== session.userId) {
    return { error: 'Only the assigning manager can delete a task.', status: 403 };
  }

  await db.run('DELETE FROM tasks WHERE id = ?', taskId);
  return { status: 200 };
}
