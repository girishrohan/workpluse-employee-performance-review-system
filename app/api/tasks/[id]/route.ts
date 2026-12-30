import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { deleteTask, updateTask } from '@/lib/tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Update a task.
 * Employees (the assignee) may change status / add notes; managers and
 * administrators (the assigner) may edit fields or cancel. Everyone else gets 403/404.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireApiUser(['super_admin', 'admin', 'manager', 'employee']);
  if (auth.response) return auth.response;

  const { id } = await context.params;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await updateTask(
      auth.session,
      id,
      {
        status: body.status,
        employeeNote: body.employee_note,
        title: body.title,
        description: body.description,
        dueDate: body.due_date,
        priority: body.priority,
      },
      request.nextUrl.origin
    );

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ task: result.task });
  } catch (error) {
    console.error('[Tasks API] Failed to update task:', error);
    return NextResponse.json(
      { error: 'We could not update this task right now.' },
      { status: 500 }
    );
  }
}

/** Remove (cancel) a task. Managers and administrators only, and only tasks they assigned. */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const auth = await requireApiUser(['admin', 'manager']);
  if (auth.response) return auth.response;

  const { id } = await context.params;

  try {
    const result = await deleteTask(auth.session, id);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[Tasks API] Failed to delete task:', error);
    return NextResponse.json(
      { error: 'We could not remove this task right now.' },
      { status: 500 }
    );
  }
}
