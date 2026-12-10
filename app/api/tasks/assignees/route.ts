import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getTaskAssignees } from '@/lib/tasks/service';

/**
 * Assignee picker for the "Assign task" form: active employee accounts inside
 * the signed-in manager's own department. Manager only.
 */
export async function GET() {
  const auth = await requireApiUser(['manager']);
  if (auth.response) return auth.response;

  try {
    return NextResponse.json(await getTaskAssignees(auth.session));
  } catch (error) {
    console.error('[Tasks API] Failed to list assignees:', error);
    return NextResponse.json(
      { error: 'We could not load your department employees.' },
      { status: 500 }
    );
  }
}
