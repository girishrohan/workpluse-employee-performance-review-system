import 'server-only';
import { randomUUID } from 'crypto';
import { ensureNotificationsTable, ensureTasksTable, getDb, type Database } from '@/lib/db/client';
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
  assigned_to_employee_id: string | null;
  assigned_to_email: string | null;
  assigned_to_name: string | null;
  assigned_by_manager_id: string;
  assigned_by_name: string | null;
  assigned_by_email: string | null;
  due_date: string;
  priority: string;
  status: string;
  employee_note: string | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  // joined user fields (nullable when no login account)
  user_full_name: string | null;
  user_email: string | null;
  user_employee_code: string | null;
};

type EmployeeDirectoryRow = {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department: string | null;
  job_title: string | null;
  status: string | null;
  email: string | null;
  user_id: string | null;
  user_role: string | null;
  user_is_active: number | null;
  user_full_name: string | null;
  user_email: string | null;
};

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

function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function normalizeDept(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

function mapTask(row: TaskJoinRow, today: string): TaskRecord {
  const status = asStatus(row.status) ?? 'pending';
  const priority = asPriority(row.priority) ?? 'medium';
  const assignedToName = row.assigned_to_name || row.user_full_name || 'Employee';
  const assignedToEmail = row.assigned_to_email || row.user_email || '';
  return {
    id: String(row.id),
    title: row.title,
    description: row.description,
    department: row.department,
    assignedToUserId: String(row.assigned_to_user_id),
    assignedToEmployeeId: row.assigned_to_employee_id ?? null,
    assignedToName,
    assignedToEmail,
    assignedToCode: row.user_employee_code,
    assignedByManagerId: String(row.assigned_by_manager_id),
    assignedByName: row.assigned_by_name || 'Manager',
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
      'SELECT department FROM employees WHERE employee_code = ? LIMIT 1',
      session.employeeCode
    );
    if (byCode?.department) return byCode.department;
  }

  const byEmail = await db.get<{ department: string | null }>(
    `SELECT department FROM employees
      WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?))
      ORDER BY created_at ASC
      LIMIT 1`,
    session.email
  );
  return byEmail?.department ?? null;
}

async function resolveManagerEmployeeId(db: Database, session: VerifiedSession): Promise<string | null> {
  if (session.employeeCode) {
    const byCode = await db.get<{ employee_id: string }>(
      'SELECT employee_id FROM employees WHERE employee_code = ? LIMIT 1',
      session.employeeCode
    );
    if (byCode?.employee_id) return String(byCode.employee_id);
  }
  const byEmail = await db.get<{ employee_id: string }>(
    `SELECT employee_id FROM employees
      WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?))
      ORDER BY created_at ASC LIMIT 1`,
    session.email
  );
  return byEmail?.employee_id ? String(byEmail.employee_id) : null;
}

async function resolveSessionEmployeeIds(db: Database, session: VerifiedSession): Promise<string[]> {
  const ids = new Set<string>();
  if (session.employeeCode) {
    const rows = await db.all<{ employee_id: string }[]>(
      'SELECT employee_id FROM employees WHERE employee_code = ?',
      session.employeeCode
    );
    for (const r of rows) if (r.employee_id) ids.add(String(r.employee_id));
  }
  const rows = await db.all<{ employee_id: string }[]>(
    `SELECT employee_id FROM employees WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?))`,
    session.email
  );
  for (const r of rows) if (r.employee_id) ids.add(String(r.employee_id));
  return Array.from(ids);
}

/**
 * Department employees (directory source of truth). Includes employees without
 * a login account. Left-joins users so we can attach a linked account when one exists.
 */
async function listDepartmentAssignees(
  db: Database,
  department: string,
  session: VerifiedSession
): Promise<TaskAssignee[]> {
  const rows = await db.all<EmployeeDirectoryRow[]>(
    `SELECT
        e.employee_id,
        e.employee_code,
        e.employee_name,
        e.department,
        e.job_title,
        e.status,
        e.email,
        u.id AS user_id,
        LOWER(u.role) AS user_role,
        u.is_active AS user_is_active,
        u.full_name AS user_full_name,
        u.email AS user_email
      FROM employees e
      LEFT JOIN users u
        ON (
          (e.employee_code IS NOT NULL AND u.employee_code IS NOT NULL AND u.employee_code = e.employee_code)
          OR (e.email IS NOT NULL AND LOWER(TRIM(e.email)) = LOWER(TRIM(u.email)))
        )
     WHERE LOWER(TRIM(e.department)) = LOWER(TRIM(?))
       AND LOWER(COALESCE(e.status, 'active')) IN ('active', 'on leave')
     ORDER BY e.employee_name COLLATE NOCASE`,
    department
  );

  const managerEmployeeId = await resolveManagerEmployeeId(db, session);
  const managerEmail = normalizeEmail(session.email);

  // Managers/HR assign tasks to employees in their own department.
  // Administrators use listAdminEligibleAssignees instead (HR/Manager only).
  const isManagerOrHR = session.role === 'manager' || session.role === 'hr';

  const seen = new Set<string>();
  const assignees: TaskAssignee[] = [];

  for (const row of rows) {
    const employeeId = String(row.employee_id);
    if (seen.has(employeeId)) continue;

    // Exclude the manager themselves.
    if (managerEmployeeId && employeeId === managerEmployeeId) continue;
    const rowEmail = normalizeEmail(row.email || row.user_email);
    if (managerEmail && rowEmail && rowEmail === managerEmail) continue;

    const role = String(row.user_role ?? '').toLowerCase();
    if (isManagerOrHR) {
      // Managers/HR can only assign to employee accounts.
      if (role !== 'employee') continue;
    } else {
      // Other roles (should not reach here for this function): HR/Manager only.
      if (role !== 'hr' && role !== 'manager') continue;
    }

    // Exclude deactivated linked user accounts? The employee directory record may still be active;
    // we allow assignment to the employee record (they may not need login), but prefer active users.
    // Do not exclude the employee just because a linked user is inactive; the employee record is the source.

    // Must have an email or name to be assignable/notify-able in a meaningful way.
    const name = row.employee_name || row.user_full_name || 'Employee';
    const email = (row.email || row.user_email || '').trim();
    if (!name.trim()) continue;

    seen.add(employeeId);
    assignees.push({
      id: employeeId,
      employeeId,
      userId: row.user_id ? String(row.user_id) : null,
      fullName: name,
      email,
      employeeCode: row.employee_code ?? null,
      jobTitle: row.job_title ?? 'Team member',
      department: row.department ?? null,
      role: row.user_role ?? null,
    });
  }

  return assignees;
}

/**
 * All HR and Manager accounts across every department — eligible assignees
 * when an administrator assigns a task. Employees are completely excluded.
 */
async function listAdminEligibleAssignees(
  db: Database,
  session: VerifiedSession
): Promise<TaskAssignee[]> {
  const rows = await db.all<EmployeeDirectoryRow[]>(
    `SELECT
        e.employee_id,
        e.employee_code,
        e.employee_name,
        e.department,
        e.job_title,
        e.status,
        e.email,
        u.id AS user_id,
        LOWER(u.role) AS user_role,
        u.is_active AS user_is_active,
        u.full_name AS user_full_name,
        u.email AS user_email
      FROM employees e
      LEFT JOIN users u
        ON (
          (e.employee_code IS NOT NULL AND u.employee_code IS NOT NULL AND u.employee_code = e.employee_code)
          OR (e.email IS NOT NULL AND LOWER(TRIM(e.email)) = LOWER(TRIM(u.email)))
        )
      WHERE LOWER(COALESCE(e.status, 'active')) IN ('active', 'on leave')
        AND (LOWER(u.role) = 'hr' OR LOWER(u.role) = 'manager')
      ORDER BY e.employee_name COLLATE NOCASE`
  );

  const seen = new Set<string>();
  const assignees: TaskAssignee[] = [];

  for (const row of rows) {
    const employeeId = String(row.employee_id);
    if (seen.has(employeeId)) continue;

    const name = row.employee_name || row.user_full_name || 'Employee';
    const email = (row.email || row.user_email || '').trim();
    if (!name.trim()) continue;

    seen.add(employeeId);
    assignees.push({
      id: employeeId,
      employeeId,
      userId: row.user_id ? String(row.user_id) : null,
      fullName: name,
      email,
      employeeCode: row.employee_code ?? null,
      jobTitle: row.job_title ?? 'Team member',
      department: row.department ?? null,
      role: row.user_role ?? null,
    });
  }

  return assignees;
}

const TASK_SELECT = `
  SELECT t.id, t.title, t.description, t.department,
         t.assigned_to_user_id, t.assigned_to_employee_id, t.assigned_to_email, t.assigned_to_name,
         t.assigned_by_manager_id,
         t.due_date, t.priority, t.status, t.employee_note,
         t.completed_at, t.created_at, t.updated_at,
         tu.full_name AS user_full_name, tu.email AS user_email, tu.employee_code AS user_employee_code,
         mu.full_name AS assigned_by_name, mu.email AS assigned_by_email
    FROM tasks t
    LEFT JOIN users tu ON tu.id = t.assigned_to_user_id
    LEFT JOIN users mu ON mu.id = t.assigned_by_manager_id`;

/**
 * Role-scoped task list.
 * Managers see every task they assigned; employees see every task assigned to
 * them (matched by user id or email / employee record). Cancelled tasks are
 * hidden unless explicitly filtered for.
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

  if (session.role === 'admin') {
    // Administrators see the tasks they created (like managers see their own).
    clauses.push('t.assigned_by_manager_id = ?');
    args.push(session.userId);
  } else if (session.role === 'manager') {
    if (filters.view === 'received') {
      // Managers viewing tasks assigned TO them (by Admin).
      // Match by user_id first, then fall back to employee_id for robustness
      // when the task was stored with an employee directory id instead of a
      // linked user account id. Also match by email as a final fallback.
      const receivedClauses = ['t.assigned_to_user_id = ?'];
      const receivedArgs: (string | null)[] = [session.userId];
      const managerEmployeeIds = await resolveSessionEmployeeIds(db, session);
      if (managerEmployeeIds.length > 0) {
        receivedClauses.push(`t.assigned_to_employee_id IN (${managerEmployeeIds.map(() => '?').join(', ')})`);
        receivedArgs.push(...managerEmployeeIds);
      }
      if (session.email) {
        receivedClauses.push(`LOWER(TRIM(COALESCE(t.assigned_to_email, ''))) = LOWER(TRIM(?))`);
        receivedArgs.push(session.email);
      }
      clauses.push(`(${receivedClauses.join(' OR ')})`);
      args.push(...receivedArgs);
    } else {
      // Default: managers see every task they assigned.
      clauses.push('t.assigned_by_manager_id = ?');
      args.push(session.userId);
    }
  } else {
    const employeeIds = await resolveSessionEmployeeIds(db, session);
    const scopeClauses = ['t.assigned_to_user_id = ?', 'LOWER(TRIM(COALESCE(t.assigned_to_email, \'\'))) = LOWER(TRIM(?))'];
    const scopeArgs: string[] = [session.userId, session.email];
    if (employeeIds.length > 0) {
      scopeClauses.push(`t.assigned_to_employee_id IN (${employeeIds.map(() => '?').join(', ')})`);
      scopeArgs.push(...employeeIds);
    }
    // Also match legacy rows where assigned_to_user_id stored employee_id? unlikely, but safe:
    if (employeeIds.length > 0) {
      scopeClauses.push(`t.assigned_to_user_id IN (${employeeIds.map(() => '?').join(', ')})`);
      scopeArgs.push(...employeeIds);
    }
    clauses.push(`(${scopeClauses.join(' OR ')})`);
    args.push(...scopeArgs);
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

  // Debug log: task list query trace
  console.error(
    '[Tasks API] listTasks query trace:',
    JSON.stringify({
      session: { userId: session.userId, email: session.email, role: session.role, employeeCode: session.employeeCode },
      view: filters.view,
      where: clauses.join(' AND '),
      args,
      resultCount: rows.length,
      resultTaskIds: rows.map((r) => r.id),
      resultAssignedTo: rows.map((r) => ({ id: r.id, assigned_to_user_id: r.assigned_to_user_id, assigned_to_employee_id: r.assigned_to_employee_id })),
    })
  );

  const department =
    session.role === 'manager' ? await resolveManagerDepartment(db, session) : null;

  return {
    role: session.role === 'employee' ? 'employee' : 'manager',
    department,
    today,
    tasks: rows.map((row) => mapTask(row, today)),
  };
}

/** Employees in the signed-in manager's department (for the assign picker).
 * Managers and HR partners see employee accounts in their own department.
 * Administrators see every HR and Manager account across all departments. */
export async function getTaskAssignees(session: VerifiedSession): Promise<TaskAssigneesPayload> {
  const db = await getDb();
  await ensureTasksTable(db);

  if (session.role === 'admin') {
    const assignees = await listAdminEligibleAssignees(db, session);
    return { department: null, assignees };
  }

  const department = await resolveManagerDepartment(db, session);
  if (!department) return { department: null, assignees: [] };

  return { department, assignees: await listDepartmentAssignees(db, department, session) };
}

/**
 * Create a task. Managers and HR partners assign to employees in their own
 * department. Administrators can assign to any HR or Manager account
 * (employees are excluded). If an admin tries to assign to an employee,
 * returns 403.
 */
export async function createTask(
  session: VerifiedSession,
  input: CreateTaskInput,
  requestOrigin?: string
): Promise<{ task?: TaskRecord; error?: string; status: number }> {
  const db = await getDb();
  await ensureTasksTable(db);

  if (!['manager', 'hr', 'admin'].includes(session.role)) {
    return { error: 'Only department managers, HR partners, and administrators can assign tasks.', status: 403 };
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

  let department: string;
  let assignee: TaskAssignee | null = null;

  if (session.role === 'admin') {
    // Administrators can assign to any HR or Manager account (no employees).
    const assignees = await listAdminEligibleAssignees(db, session);
    const requestedEmployeeId = String(input.assignedToEmployeeId ?? '').trim();
    const requestedUserId = String(input.assignedToUserId ?? '').trim();
    assignee = assignees.find((a) =>
      (requestedEmployeeId && a.employeeId === requestedEmployeeId) ||
      (requestedUserId && (a.employeeId === requestedUserId || a.userId === requestedUserId))
    ) ?? null;
    if (!assignee) {
      return { error: 'Administrators can only assign tasks to HR or Manager accounts.', status: 403 };
    }
    department = assignee.department ?? 'Unassigned';
  } else {
    // Managers and HR partners: department-scoped, assign to employees only.
    const dept = await resolveManagerDepartment(db, session);
    if (!dept) {
      return {
        error: 'Your account is not linked to a department yet. Ask an administrator to set your employee code.',
        status: 400,
      };
    }
    department = dept;
    const assignees = await listDepartmentAssignees(db, department, session);
    const requestedEmployeeId = String(input.assignedToEmployeeId ?? '').trim();
    const requestedUserId = String(input.assignedToUserId ?? '').trim();
    assignee = assignees.find((a) =>
      (requestedEmployeeId && a.employeeId === requestedEmployeeId) ||
      (requestedUserId && (a.employeeId === requestedUserId || a.userId === requestedUserId))
    ) ?? null;
    if (!assignee) {
      return { error: 'Pick an employee from your own department.', status: 400 };
    }
  }

  // Resolve the assignee's users.id for assigned_to_user_id.
  // If assignee.userId is null (no linked user account found via directory join),
  // look up the users.id by employee_code or email so that task queries can
  // match by session.userId on the recipient side.
  let assignedToUserId = assignee.userId;
  if (!assignedToUserId && assignee.employeeId) {
    const userByCode = await db.get<{ id: string }>(
      'SELECT id FROM users WHERE employee_code IS NOT NULL AND employee_code = ? LIMIT 1',
      assignee.employeeId
    );
    if (userByCode) {
      assignedToUserId = userByCode.id;
    } else if (assignee.email) {
      const userByEmail = await db.get<{ id: string }>(
        'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?)) LIMIT 1',
        assignee.email
      );
      if (userByEmail) {
        assignedToUserId = userByEmail.id;
      }
    }
  }
  // Final fallback: store employee_id in assigned_to_user_id (will be matched
  // by assigned_to_employee_id in listTasks when session.employeeCode resolves).
  if (!assignedToUserId) {
    assignedToUserId = assignee.employeeId;
  }
  const assignedToEmail = assignee.email || null;
  const assignedToName = assignee.fullName || 'Employee';

  const id = randomUUID();
  await db.run(
    `INSERT INTO tasks
       (id, title, description, department, assigned_to_user_id, assigned_to_employee_id, assigned_to_email, assigned_to_name,
        assigned_by_manager_id, due_date, priority, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending',
             strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    title,
    description,
    department,
    assignedToUserId,
    assignee.employeeId,
    assignedToEmail,
    assignedToName,
    session.userId,
    dueDate,
    priority
  );

  const row = await db.get<TaskJoinRow>(`${TASK_SELECT} WHERE t.id = ?`, id);
  const task = row ? mapTask(row, officeNow().date) : undefined;

  // Best-effort notification: never blocks or fails the assignment itself.
  if (assignedToEmail) {
    await sendTaskAssignedEmail({
      to: assignedToEmail,
      employeeName: assignedToName,
      taskTitle: title,
      description,
      priority,
      dueDate,
      managerName: session.fullName,
      department,
      requestOrigin,
    });
  }

  // Create inbound task notification for the assignee.
  try {
    await createNotification(db, {
      type: 'task_assigned',
      taskId: id,
      taskTitle: title,
      recipientUserId: assignedToUserId,
      recipientRole: assignee.role ?? (session.role === 'admin' ? 'manager' : 'employee'),
      senderUserId: session.userId,
      senderName: session.fullName,
      message: `${session.fullName} assigned you a new task: "${title}".`,
      link: '/tasks',
    });
  } catch (notifErr) {
    console.error('[Tasks] Notification creation failed (non-fatal):', notifErr);
  }

  return { task, status: 201 };
}

/**
 * Create an inbound task notification for a recipient.
 */
async function createNotification(
  db: Database,
  input: {
    type?: string;
    taskId?: string;
    taskTitle?: string;
    recipientUserId: string;
    recipientRole: string;
    senderUserId?: string;
    senderName?: string;
    message: string;
    link?: string;
  }
): Promise<void> {
  await ensureNotificationsTable(db);
  const id = randomUUID();
  await db.run(
    `INSERT INTO task_notifications
       (id, type, task_id, task_title, recipient_user_id, recipient_role, sender_user_id, sender_name, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    input.type ?? 'task_assigned',
    input.taskId ?? null,
    input.taskTitle ?? null,
    input.recipientUserId,
    input.recipientRole,
    input.senderUserId ?? null,
    input.senderName ?? null,
    input.message,
    input.link ?? null
  );
}

/**
 * Create a leave request notification for an administrator.
 */
export async function createLeaveNotification(
  db: Database,
  input: {
    leaveId: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    reason: string;
    recipientUserId: string;
    senderUserId: string;
    senderName: string;
  }
): Promise<void> {
  await ensureNotificationsTable(db);
  const id = randomUUID();
  await db.run(
    `INSERT INTO task_notifications
       (id, type, task_id, task_title, recipient_user_id, recipient_role, sender_user_id, sender_name, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    'leave_applied',
    input.leaveId,
    input.leaveType,
    input.recipientUserId,
    'admin',
    input.senderUserId,
    input.senderName,
    `${input.senderName} applied for ${input.leaveType} leave (${input.startDate} to ${input.endDate}): ${input.reason}`,
    `/leaves`
  );
}

/**
 * Create a leave decision notification for the requester.
 */
export async function createLeaveDecisionNotification(
  db: Database,
  input: {
    leaveId: string;
    leaveType: string;
    startDate: string;
    endDate: string;
    status: string;
    note: string | null;
    recipientUserId: string;
    senderUserId: string;
    senderName: string;
  }
): Promise<void> {
  await ensureNotificationsTable(db);
  const id = randomUUID();
  const statusLabel = input.status === 'Approved' ? 'approved' : 'rejected';
  await db.run(
    `INSERT INTO task_notifications
       (id, type, task_id, task_title, recipient_user_id, recipient_role, sender_user_id, sender_name, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    'leave_decision',
    input.leaveId,
    input.leaveType,
    input.recipientUserId,
    'employee',
    input.senderUserId,
    input.senderName,
    `Your ${input.leaveType} leave (${input.startDate} to ${input.endDate}) was ${statusLabel}.${input.note ? ' ' + input.note : ''}`,
    `/leaves`
  );
}

/**
 * Create a task status update notification for the assigner.
 */
export async function createTaskStatusNotification(
  db: Database,
  input: {
    taskId: string;
    taskTitle: string;
    newStatus: string;
    recipientUserId: string;
    senderUserId: string;
    senderName: string;
    employeeNote?: string | null;
  }
): Promise<void> {
  await ensureNotificationsTable(db);
  const id = randomUUID();
  await db.run(
    `INSERT INTO task_notifications
       (id, type, task_id, task_title, recipient_user_id, recipient_role, sender_user_id, sender_name, message, link, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    id,
    'task_status',
    input.taskId,
    input.taskTitle,
    input.recipientUserId,
    'admin',
    input.senderUserId,
    input.senderName,
    `${input.senderName} updated "${input.taskTitle}" to ${input.newStatus}.${input.employeeNote ? ' Note: ' + input.employeeNote : ''}`,
    `/tasks`
  );
}

/**
 * List unread/read notifications for a user (most recent first).
 */
export async function listNotifications(
  session: VerifiedSession,
  filters: { unreadOnly?: boolean; limit?: number } = {}
): Promise<{ notifications: TaskNotification[]; unreadCount: number }> {
  const db = await getDb();
  await ensureNotificationsTable(db);

  const clauses: string[] = ['recipient_user_id = ?'];
  const args: (string | null)[] = [session.userId];

  // Also match notifications stored with an employee directory id (fallback
  // when the assignee had no linked user account at task creation time).
  const employeeIds = await resolveSessionEmployeeIds(db, session);
  if (employeeIds.length > 0) {
    clauses.push(`recipient_user_id IN (${employeeIds.map(() => '?').join(', ')})`);
    args.push(...employeeIds);
  }

  // Also match by user id derived from session.email (covers cases where
  // session.userId differs from the users.id linked to the employee record).
  if (session.email) {
    const userByEmail = await db.get<{ id: string }>(
      'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?)) LIMIT 1',
      session.email
    );
    if (userByEmail && userByEmail.id !== session.userId) {
      clauses.push('recipient_user_id = ?');
      args.push(userByEmail.id);
    }
  }

  if (filters.unreadOnly) {
    clauses.push('is_read = 0');
  }

  const limit = filters.limit ?? 50;
  const rows = await db.all<TaskNotificationRow[]>(
    `SELECT *
       FROM task_notifications
      WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT ?`,
    ...args,
    limit
  );

  // Debug log: notification query trace
  console.error(
    '[Notifications API] listNotifications query trace:',
    JSON.stringify({
      session: { userId: session.userId, email: session.email, role: session.role, employeeCode: session.employeeCode },
      employeeIds,
      where: clauses.join(' AND '),
      args,
      resultCount: rows.length,
      resultNotificationIds: rows.map((r) => ({ id: r.id, recipient_user_id: r.recipient_user_id, type: r.type })),
    })
  );

  const notifications = rows.map(mapNotificationRow);
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return { notifications, unreadCount };
}

/**
 * Mark a notification as read. Only the recipient can mark their own notifications.
 */
export async function markNotificationRead(
  session: VerifiedSession,
  notificationId: string
): Promise<{ error?: string; status: number }> {
  const db = await getDb();
  await ensureNotificationsTable(db);

  const row = await db.get<TaskNotificationRow>(
    'SELECT * FROM task_notifications WHERE id = ?',
    notificationId
  );
  if (!row) {
    return { error: 'Notification not found.', status: 404 };
  }
  // Verify ownership: match by session.userId or by employee directory ids.
  const employeeIds = await resolveSessionEmployeeIds(db, session);
  const isOwner =
    row.recipient_user_id === session.userId ||
    employeeIds.includes(row.recipient_user_id) ||
    (session.email &&
      (await db.get<{ id: string }>(
        'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?)) LIMIT 1',
        session.email
      ))?.id === row.recipient_user_id);
  if (!isOwner) {
    return { error: 'You can only mark your own notifications as read.', status: 403 };
  }

  await db.run(
    `UPDATE task_notifications
       SET is_read = 1, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
    notificationId
  );

  return { status: 200 };
}

/**
 * Mark all notifications for a user as read.
 */
export async function markAllNotificationsRead(
  session: VerifiedSession
): Promise<{ error?: string; status: number }> {
  const db = await getDb();
  await ensureNotificationsTable(db);

  const clauses: string[] = ['recipient_user_id = ?'];
  const args: (string | null)[] = [session.userId];

  const employeeIds = await resolveSessionEmployeeIds(db, session);
  if (employeeIds.length > 0) {
    clauses.push(`recipient_user_id IN (${employeeIds.map(() => '?').join(', ')})`);
    args.push(...employeeIds);
  }

  if (session.email) {
    const userByEmail = await db.get<{ id: string }>(
      'SELECT id FROM users WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?)) LIMIT 1',
      session.email
    );
    if (userByEmail && userByEmail.id !== session.userId) {
      clauses.push('recipient_user_id = ?');
      args.push(userByEmail.id);
    }
  }

  await db.run(
    `UPDATE task_notifications
       SET is_read = 1, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE ${clauses.join(' OR ')} AND is_read = 0`,
    ...args
  );

  return { status: 200 };
}

type TaskNotification = {
  id: string;
  type: string;
  taskId: string | null;
  taskTitle: string | null;
  recipientUserId: string;
  recipientRole: string;
  senderUserId: string | null;
  senderName: string | null;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: string | null;
  readAt: string | null;
};

type TaskNotificationRow = {
  id: string;
  type: string;
  task_id: string | null;
  task_title: string | null;
  recipient_user_id: string;
  recipient_role: string;
  sender_user_id: string | null;
  sender_name: string | null;
  message: string;
  link: string | null;
  is_read: number;
  created_at: string | null;
  read_at: string | null;
};

function mapNotificationRow(row: TaskNotificationRow): TaskNotification {
  return {
    id: row.id,
    type: row.type,
    taskId: row.task_id,
    taskTitle: row.task_title,
    recipientUserId: row.recipient_user_id,
    recipientRole: row.recipient_role,
    senderUserId: row.sender_user_id,
    senderName: row.sender_name,
    message: row.message,
    link: row.link,
    isRead: row.is_read === 1,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

async function canEmployeeActOnTask(db: Database, session: VerifiedSession, row: TaskJoinRow): Promise<boolean> {
  if (row.assigned_to_user_id === session.userId) return true;
  const sessionEmail = normalizeEmail(session.email);
  const taskEmail = normalizeEmail(row.assigned_to_email || row.user_email);
  if (sessionEmail && taskEmail && sessionEmail === taskEmail) return true;
  const employeeIds = await resolveSessionEmployeeIds(db, session);
  if (row.assigned_to_employee_id && employeeIds.includes(String(row.assigned_to_employee_id))) return true;
  if (employeeIds.includes(String(row.assigned_to_user_id))) return true;
  return false;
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

  const isAssignee = await canEmployeeActOnTask(db, session, row);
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
    const managerOnly = ['title', 'description', 'dueDate', 'priority', 'assignedToUserId', 'assignedToEmployeeId'].some(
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
    const managerEmail = row.assigned_by_email || '';
    if (managerEmail) {
      await sendTaskStatusEmail({
        to: managerEmail,
        managerName: row.assigned_by_name || 'Manager',
        employeeName: session.fullName,
        taskTitle: row.title,
        status: notifyManager.status,
        employeeNote: notifyManager.note,
        occurredAt: new Date().toISOString(),
        requestOrigin,
      });
    }

    // Create inbound task status notification for the assigner.
    try {
      await createTaskStatusNotification(db, {
        taskId: row.id,
        taskTitle: row.title,
        newStatus: notifyManager.status,
        recipientUserId: row.assigned_by_manager_id,
        senderUserId: session.userId,
        senderName: session.fullName,
        employeeNote: notifyManager.note,
      });
    } catch (notifErr) {
      console.error('[Tasks] Status notification creation failed (non-fatal):', notifErr);
    }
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
  if (!['manager', 'admin'].includes(session.role) || row.assigned_by_manager_id !== session.userId) {
    return { error: 'Only the assigning manager or administrator can delete a task.', status: 403 };
  }

  await db.run('DELETE FROM tasks WHERE id = ?', taskId);
  return { status: 200 };
}
