import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { listApplications, getRecruitmentDashboard } from '@/lib/recruitment/service';

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status') || undefined;
  const department = searchParams.get('department') || undefined;
  const summary = searchParams.get('summary') === '1';

  try {
    if (summary) {
      const dashboard = await getRecruitmentDashboard();
      return NextResponse.json({ dashboard });
    }
    const applications = await listApplications({ status, department });
    return NextResponse.json({ applications });
  } catch (error) {
    console.error('[Recruitment Applications] GET error', error);
    return NextResponse.json({ error: 'Failed to load applications.' }, { status: 500 });
  }
}
