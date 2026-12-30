import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { createTask, listTasks } from '@/lib/tasks/service';
import { TASK_STATUSES } from '@/lib/tasks/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Department task assignments.
 *
 * RBAC: managers, HR partners, and administrators can create tasks; employees
 * see what they were assigned and can update status/notes. The assignee picker
 * offers HR and Manager accounts only to admins; managers see employees in
 * their own department.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin', 'manager', 'employee']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') ?? undefined;
    const dueBefore = searchParams.get('due_before') ?? undefined;
    const dueAfter = searchParams.get('due_after') ?? undefined;
    const view = searchParams.get('view') ?? undefined;

    console.error(
      '[Tasks API] GET request trace:',
      JSON.stringify({
        session: { userId: auth.session.userId, email: auth.session.email, role: auth.session.role, employeeCode: auth.session.employeeCode },
        params: { status, dueBefore, dueAfter, view },
      })
    );

    const payload = await listTasks(auth.session, {
      status: (TASK_STATUSES as readonly string[]).includes(status ?? '') ? (status as never) : undefined,
      dueBefore,
      dueAfter,
      view: (view === 'assigned' || view === 'received') ? view : undefined,
    });
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[Tasks API] Failed to list tasks:', error);
    return NextResponse.json(
      { error: 'We could not load your tasks right now.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin', 'manager', 'hr']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));

    console.error(
      '[Tasks API] POST request trace:',
      JSON.stringify({
        session: { userId: auth.session.userId, email: auth.session.email, role: auth.session.role, employeeCode: auth.session.employeeCode },
        body: { title: body.title, description: body.description, due_date: body.due_date, priority: body.priority, assigned_to_employee_id: body.assigned_to_employee_id, assigned_to_user_id: body.assigned_to_user_id, employee_id: body.employee_id },
      })
    );

    const result = await createTask(
      auth.session,
      {
        title: body.title,
        description: body.description ?? null,
        assignedToEmployeeId: body.assigned_to_employee_id ?? body.employee_id,
        assignedToUserId: body.assigned_to_user_id,
        dueDate: body.due_date,
        priority: body.priority,
      },
      request.nextUrl.origin
    );

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ task: result.task }, { status: 201 });
  } catch (error) {
    console.error('[Tasks API] Failed to create task:', error);
    return NextResponse.json(
      { error: 'We could not assign this task right now.' },
      { status: 500 }
    );
  }
}
