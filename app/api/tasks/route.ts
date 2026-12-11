import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { createTask, listTasks } from '@/lib/tasks/service';
import { TASK_STATUSES } from '@/lib/tasks/types';

/**
 * Department task assignments.
 *
 * RBAC: managers create + see what they assigned; employees see what they were
 * assigned and can update status/notes. Administrators and HR partners are
 * deliberately excluded from this module (403 on every verb).
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['manager', 'employee']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') ?? undefined;
    const dueBefore = searchParams.get('due_before') ?? undefined;
    const dueAfter = searchParams.get('due_after') ?? undefined;

    const payload = await listTasks(auth.session, {
      status: (TASK_STATUSES as readonly string[]).includes(status ?? '') ? (status as never) : undefined,
      dueBefore,
      dueAfter,
    });
    return NextResponse.json(payload);
  } catch (error) {
    console.error('[Tasks API] Failed to list tasks:', error);
    return NextResponse.json(
      { error: 'We could not load your tasks right now.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['manager']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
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
