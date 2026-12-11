import { NextRequest, NextResponse } from 'next/server';
import { createApplication } from '@/lib/recruitment/service';

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function isEmail(v: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';
    let body: any = {};

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      body = Object.fromEntries(form.entries());
      const file = form.get('cv');
      if (file && typeof file === 'object' && 'arrayBuffer' in file) {
        const f = file as File;
        if (f.size > 2 * 1024 * 1024) return bad('CV file is too large (max 2 MB).');
        const allowed = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
        if (f.type && !allowed.includes(f.type)) return bad('CV must be a PDF or DOC/DOCX file.');
        const bytes = Buffer.from(await f.arrayBuffer());
        body.cv_file_name = f.name;
        body.cv_mime_type = f.type || 'application/octet-stream';
        body.cv_file_data = bytes.toString('base64');
      }
    } else {
      body = await request.json().catch(() => ({}));
      if (body.cv_file_data && typeof body.cv_file_data === 'string' && body.cv_file_data.length > 2.8 * 1024 * 1024) {
        return bad('CV file is too large (max 2 MB).');
      }
    }

    const full_name = String(body.full_name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const phone = String(body.phone ?? '').trim();
    const preferred_department = String(body.preferred_department ?? '').trim();
    const preferred_role = String(body.preferred_role ?? '').trim();

    if (!full_name || full_name.length < 2) return bad('Please enter your full name.');
    if (!isEmail(email)) return bad('Please enter a valid email address.');
    if (!phone || phone.length < 7) return bad('Please enter a valid phone number.');
    if (!preferred_department) return bad('Please select a preferred department.');
    if (!preferred_role) return bad('Please select or enter a preferred role.');

    const application = await createApplication({
      full_name,
      email,
      phone,
      preferred_department,
      preferred_role,
      qualification: String(body.qualification ?? '').trim() || undefined,
      graduation_year: String(body.graduation_year ?? '').trim() || undefined,
      skills: String(body.skills ?? '').trim() || undefined,
      portfolio_url: String(body.portfolio_url ?? '').trim() || undefined,
      cover_note: String(body.cover_note ?? '').trim() || undefined,
      cv_file_name: body.cv_file_name ? String(body.cv_file_name) : null,
      cv_file_data: body.cv_file_data ? String(body.cv_file_data) : null,
      cv_mime_type: body.cv_mime_type ? String(body.cv_mime_type) : null,
    });

    return NextResponse.json({ ok: true, application: { id: application.id, full_name: application.full_name, status: application.status } }, { status: 201 });
  } catch (error) {
    console.error('[Recruitment Apply] error', error);
    return NextResponse.json({ error: 'Could not submit application. Please try again.' }, { status: 500 });
  }
}
