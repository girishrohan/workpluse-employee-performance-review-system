import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getManagerDashboard } from '@/lib/manager/service';

/** Department-scoped metrics for the signed-in department manager. */
export async function GET() {
  const auth = await requireApiUser(['manager']);
  if (auth.response) return auth.response;

  try {
    return NextResponse.json(await getManagerDashboard(auth.session));
  } catch (error) {
    console.error('[Manager Dashboard API] Failed to load summary:', error);
    return NextResponse.json(
      { error: 'We could not load your department metrics right now.' },
      { status: 500 }
    );
  }
}
