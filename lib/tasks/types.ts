export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export interface TaskRecord {
  id: string;
  title: string;
  description: string | null;
  department: string;
  assignedToUserId: string;
  assignedToEmployeeId: string | null;
  assignedToName: string;
  assignedToEmail: string;
  assignedToCode: string | null;
  assignedByManagerId: string;
  assignedByName: string;
  dueDate: string;
  priority: TaskPriority;
  status: TaskStatus;
  employeeNote: string | null;
  completedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Server-computed against the office "today", so every client agrees. */
  overdue: boolean;
}

export interface TasksPayload {
  role: 'manager' | 'employee' | 'admin';
  department: string | null;
  /** Office-timezone date (YYYY-MM-DD) used for the overdue flags. */
  today: string;
  tasks: TaskRecord[];
}

export interface TaskAssignee {
  /** Employee directory id (stable for assignment). */
  id: string;
  employeeId: string;
  userId: string | null;
  fullName: string;
  email: string;
  employeeCode: string | null;
  jobTitle: string;
  department: string | null;
  role: string | null;
}

export interface TaskAssigneesPayload {
  /** Null when the manager has no linked employee record / department. */
  department: string | null;
  assignees: TaskAssignee[];
}

export interface CreateTaskInput {
  title: string;
  description?: string | null;
  /** Preferred: employee directory id. */
  assignedToEmployeeId?: string;
  /** Backward compat: user account id. */
  assignedToUserId?: string;
  dueDate: string;
  priority?: TaskPriority;
}

export interface UpdateTaskInput {
  /** Employee fields. */
  status?: TaskStatus;
  employeeNote?: string | null;
  /** Manager fields. */
  title?: string;
  description?: string | null;
  dueDate?: string;
  priority?: TaskPriority;
}

export interface TaskFilters {
  status?: TaskStatus;
  dueBefore?: string;
  dueAfter?: string;
  view?: 'assigned' | 'received';
}
