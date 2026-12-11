import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { listInterviews, createInterview, getApplicationById } from '@/lib/recruitment/service';
import { sendInterviewScheduledEmails } from '@/lib/recruitment/notifications';

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const applicationId = searchParams.get('application_id') || undefined;
  try {
    const interviews = await listInterviews(applicationId);
    return NextResponse.json({ interviews });
  } catch (error) {
    console.error('[Recruitment Interviews] GET error', error);
    return NextResponse.json({ error: 'Failed to load interviews.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const application_id = String(body.application_id ?? '').trim();
    const scheduled_at = String(body.scheduled_at ?? '').trim();
    const mode = String(body.mode ?? 'google_meet');
    const round = String(body.round ?? 'hr_screening');
    if (!application_id) return NextResponse.json({ error: 'Application is required.' }, { status: 400 });
    if (!scheduled_at || Number.isNaN(new Date(scheduled_at).getTime())) return NextResponse.json({ error: 'A valid interview date/time is required.' }, { status: 400 });
    if (!['google_meet', 'online', 'in_office'].includes(mode)) return NextResponse.json({ error: 'Invalid interview mode.' }, { status: 400 });
    if (!['hr_screening', 'technical', 'final'].includes(round)) return NextResponse.json({ error: 'Invalid interview round.' }, { status: 400 });

    const interview = await createInterview({
      application_id,
      scheduled_at,
      mode: mode as any,
      meeting_link: body.meeting_link ? String(body.meeting_link) : null,
      location: body.location ? String(body.location) : null,
      interviewer_name: body.interviewer_name ? String(body.interviewer_name) : null,
      interviewer_email: body.interviewer_email ? String(body.interviewer_email) : null,
      round: round as any,
    });

    const application = await getApplicationById(application_id);
    const mailResults = await sendInterviewScheduledEmails({
      interview,
      hrEmail: auth.session.email,
      hrName: auth.session.fullName || 'HR Team',
      cvFileName: application?.cv_file_name ?? null,
    });

    return NextResponse.json({ interview, mailResults }, { status: 201 });
  } catch (error) {
    console.error('[Recruitment Interviews] POST error', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to schedule interview.' }, { status: 500 });
  }
}
