# Department Tasks & Email Notifications

Managers assign tasks to employees **inside their own department**; employees
work them and the other side gets an automatic email on every hand-off.

## Roles

| Role | Tasks module | Capabilities |
|---|---|---|
| `manager` | Visible | Create/assign tasks to department employees, filter by status/due date, edit, remove |
| `employee` | Visible | See own tasks, update status (`pending` → `in_progress` → `completed`), add completion notes/links |
| `admin` / `hr` | **Hidden & blocked** | 403 on every `/api/tasks*` route; `/tasks` redirects them away |

The exclusion of `admin`/`hr` is intentional: task assignment stays with the
person who leads the team day to day. Enforced in
`lib/auth/roles.ts` (`canAssignDepartmentTasks`), the API guards
(`requireApiUser(['manager'])` on writes), the page guard
(`requirePageRole(['manager', 'employee'])`), and the sidebar navigation.

## Database

`ensureTasksTable` in `lib/db/client.ts` creates/repairs the `tasks` table on
startup (`autoMigrateSchema`) **and** on demand from the tasks API, so fresh
local SQLite and Vercel/Turso deployments migrate themselves.

| Column | Notes |
|---|---|
| `id` | UUID |
| `title`, `description` | 3–140 chars, ≤ 2000 chars |
| `department` | Snapshot of the manager's department at assignment time |
| `assigned_to_user_id` | `users.id` of an active `employee` in that department |
| `assigned_by_manager_id` | `users.id` of the assigning manager |
| `due_date` | `YYYY-MM-DD` |
| `priority` | `low` \| `medium` \| `high` |
| `status` | `pending` \| `in_progress` \| `completed` \| `cancelled` |
| `employee_note` | Completion note/link added by the employee |
| `completed_at` | Set when status becomes `completed`, cleared on reopen |

Indexes: `assigned_to_user_id`, `assigned_by_manager_id`, `status`, `due_date`.

## Email notifications

Reuses the project mailer (`lib/auth/mailer.ts`): Resend when `RESEND_API_KEY`
is set, otherwise SMTP (`SMTP_*`). Content builders live in
`lib/tasks/notifications.ts`.

| Event | Recipient | Content |
|---|---|---|
| Manager assigns a task | Employee's `users.email` | Title, description, priority, manager name, due date, link to `/tasks` |
| Employee updates status / completes | Assigning manager's `users.email` | Employee name, task title, new status, timestamp, completion note, link to `/tasks` |

Delivery is awaited but wrapped in try/catch: an SMTP/Resend failure logs
`[Tasks Email] Failed…` and the task action still succeeds. Without mail
credentials the module logs clearly and keeps working. Set
`TASKS_EMAIL_DISABLED=true` to force log-only delivery (useful for test runs).

> Note: assignees are **user accounts**, not raw employee rows — a person needs
> a WorkPulse sign-in (linked to the department by `employee_code` or email) to
> receive tasks and notifications.

## API

| Route | Roles | Behavior |
|---|---|---|
| `GET /api/tasks` | manager, employee | Role-scoped list; `?status=`, `?due_before=`, `?due_after=` filters (cancelled hidden unless requested) |
| `GET /api/tasks/assignees` | manager | Active employee accounts in the manager's department |
| `POST /api/tasks` | manager | Validate title/due date/assignee-in-department, insert, email employee |
| `PATCH /api/tasks/[id]` | manager, employee | Employee: `status` + `employee_note` only. Manager: title/description/due date/priority/status |
| `DELETE /api/tasks/[id]` | manager | Remove a task the manager assigned |

## Verification

1. `npm run dev`, sign in as `manager.engineering@workpulse.local` /
   `Manager@WorkPulse2024` → **Tasks** appears in the sidebar.
2. Assign a task to Evan Brooks (Engineering employee account); a Gmail email
   arrives at the employee address.
3. Sign in as `employee@workpulse.local` → `/tasks` shows the task with a due
   countdown; press **Start task**, then **Mark completed** with a note.
4. The Engineering manager receives a status email; the manager's task table
   reflects `In Progress` / `Completed`.
5. `node scripts/test-rbac.mjs` — the *Department tasks* section proves admins
   and HR are 403'd, out-of-department assignment fails, employees cannot edit
   task fields or delete, and managers can edit/remove.
