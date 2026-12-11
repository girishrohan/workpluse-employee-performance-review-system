import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { updateInterview } from '@/lib/recruitment/service';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  const { id } = await params;
  try {
    const body = await request.json().catch(() => ({}));
    const patch: any = {};
    if (['scheduled', 'completed', 'cancelled'].includes(body.status)) patch.status = body.status;
    if (['pending', 'selected', 'hold', 'rejected'].includes(body.outcome)) patch.outcome = body.outcome;
    if (body.feedback === null || typeof body.feedback === 'string') patch.feedback = body.feedback;
    if (typeof body.scheduled_at === 'string') patch.scheduled_at = body.scheduled_at;
    if (body.meeting_link === null || typeof body.meeting_link === 'string') patch.meeting_link = body.meeting_link;
    if (body.location === null || typeof body.location === 'string') patch.location = body.location;

    const interview = await updateInterview(id, patch);
    if (!interview) return NextResponse.json({ error: 'Interview not found.' }, { status: 404 });
    return NextResponse.json({ interview });
  } catch (error) {
    console.error('[Recruitment Interview] PATCH error', error);
    return NextResponse.json({ error: 'Failed to update interview.' }, { status: 500 });
  }
}
