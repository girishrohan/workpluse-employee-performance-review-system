import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getApplicationById, getApplicationCv, updateApplication } from '@/lib/recruitment/service';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  const { id } = await params;
  const url = new URL(request.url);

  try {
    if (url.searchParams.get('download') === 'cv') {
      const cv = await getApplicationCv(id);
      if (!cv) return NextResponse.json({ error: 'CV not found.' }, { status: 404 });
      const bytes = Buffer.from(cv.data, 'base64');
      return new NextResponse(bytes, {
        headers: {
          'Content-Type': cv.mimeType,
          'Content-Disposition': `attachment; filename="${cv.fileName.replace(/"/g, '')}"`,
        },
      });
    }
    const app = await getApplicationById(id);
    if (!app) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    return NextResponse.json({ application: app });
  } catch (error) {
    console.error('[Recruitment Application] GET error', error);
    return NextResponse.json({ error: 'Failed to load application.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser(['hr']);
  if (auth.response) return auth.response;
  const { id } = await params;
  try {
    const body = await request.json().catch(() => ({}));
    const allowed = ['new', 'shortlisted', 'interview_scheduled', 'selected', 'rejected'];
    const status = typeof body.status === 'string' && allowed.includes(body.status) ? body.status : undefined;
    const hr_notes = body.hr_notes === null || typeof body.hr_notes === 'string' ? body.hr_notes : undefined;
    const updated = await updateApplication(id, { status: status as any, hr_notes });
    if (!updated) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    return NextResponse.json({ application: updated });
  } catch (error) {
    console.error('[Recruitment Application] PATCH error', error);
    return NextResponse.json({ error: 'Failed to update application.' }, { status: 500 });
  }
}
