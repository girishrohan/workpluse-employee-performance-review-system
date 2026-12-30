import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getTaskAssignees } from '@/lib/tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Assignee picker for the "Assign task" form.
 * - Managers/HR: active employee accounts in their own department.
 * - Administrators: all HR and Manager accounts across departments (no employees).
 */
export async function GET() {
  const auth = await requireApiUser(['super_admin', 'admin', 'manager', 'hr']);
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
