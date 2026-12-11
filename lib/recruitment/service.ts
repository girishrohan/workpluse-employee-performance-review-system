import 'server-only';
import { randomUUID } from 'crypto';
import { getDb, ensureRecruitmentTables } from '@/lib/db/client';
import type { ApplicationStatus, InterviewMode, InterviewOutcome, InterviewRound, JobApplication, InterviewRecord, RecruitmentDashboard } from './types';

function mapApp(row: any): JobApplication {
  return {
    id: String(row.id),
    full_name: String(row.full_name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    preferred_department: String(row.preferred_department ?? ''),
    preferred_role: String(row.preferred_role ?? ''),
    qualification: row.qualification ?? null,
    graduation_year: row.graduation_year ?? null,
    skills: row.skills ?? null,
    portfolio_url: row.portfolio_url ?? null,
    cover_note: row.cover_note ?? null,
    cv_file_name: row.cv_file_name ?? null,
    cv_mime_type: row.cv_mime_type ?? null,
    has_cv: Boolean(row.cv_file_data),
    status: (row.status ?? 'new') as ApplicationStatus,
    hr_notes: row.hr_notes ?? null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

function mapInterview(row: any): InterviewRecord {
  return {
    id: String(row.id),
    application_id: String(row.application_id),
    candidate_name: String(row.candidate_name ?? ''),
    candidate_email: String(row.candidate_email ?? ''),
    role: String(row.role ?? ''),
    scheduled_at: String(row.scheduled_at ?? ''),
    mode: row.mode ?? 'google_meet',
    meeting_link: row.meeting_link ?? null,
    location: row.location ?? null,
    interviewer_name: row.interviewer_name ?? null,
    interviewer_email: row.interviewer_email ?? null,
    round: row.round ?? 'hr_screening',
    status: row.status ?? 'scheduled',
    outcome: row.outcome ?? 'pending',
    feedback: row.feedback ?? null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

export async function createApplication(input: {
  full_name: string; email: string; phone: string; preferred_department: string; preferred_role: string;
  qualification?: string; graduation_year?: string; skills?: string; portfolio_url?: string; cover_note?: string;
  cv_file_name?: string | null; cv_file_data?: string | null; cv_mime_type?: string | null;
}) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO job_applications (id, full_name, email, phone, preferred_department, preferred_role, qualification, graduation_year, skills, portfolio_url, cover_note, cv_file_name, cv_file_data, cv_mime_type, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
    id, input.full_name.trim(), input.email.trim().toLowerCase(), input.phone.trim(), input.preferred_department.trim(), input.preferred_role.trim(),
    input.qualification?.trim() || null, input.graduation_year?.trim() || null, input.skills?.trim() || null, input.portfolio_url?.trim() || null, input.cover_note?.trim() || null,
    input.cv_file_name || null, input.cv_file_data || null, input.cv_mime_type || null, now, now
  );
  const row = await db.get<any>('SELECT * FROM job_applications WHERE id = ?', id);
  return mapApp(row);
}

export async function listApplications(filters?: { status?: string; department?: string }) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const where: string[] = [];
  const args: any[] = [];
  if (filters?.status) { where.push('status = ?'); args.push(filters.status); }
  if (filters?.department) { where.push('preferred_department = ?'); args.push(filters.department); }
  const sql = `SELECT * FROM job_applications ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`;
  const rows = await db.all<any[]>(sql, ...args);
  return rows.map(mapApp);
}

export async function getApplicationById(id: string) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const row = await db.get<any>('SELECT * FROM job_applications WHERE id = ?', id);
  return row ? mapApp(row) : null;
}

export async function getApplicationCv(id: string) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const row = await db.get<any>('SELECT cv_file_name, cv_file_data, cv_mime_type FROM job_applications WHERE id = ?', id);
  if (!row?.cv_file_data) return null;
  return { fileName: String(row.cv_file_name ?? 'resume'), mimeType: String(row.cv_mime_type ?? 'application/octet-stream'), data: String(row.cv_file_data) };
}

export async function updateApplication(id: string, patch: { status?: ApplicationStatus; hr_notes?: string | null }) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const existing = await getApplicationById(id);
  if (!existing) return null;
  const status = patch.status ?? existing.status;
  const hr_notes = patch.hr_notes !== undefined ? patch.hr_notes : existing.hr_notes;
  await db.run('UPDATE job_applications SET status = ?, hr_notes = ?, updated_at = ? WHERE id = ?', status, hr_notes, new Date().toISOString(), id);
  return getApplicationById(id);
}

export async function listInterviews(applicationId?: string) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const rows = applicationId
    ? await db.all<any[]>('SELECT * FROM interviews WHERE application_id = ? ORDER BY scheduled_at DESC', applicationId)
    : await db.all<any[]>('SELECT * FROM interviews ORDER BY scheduled_at DESC');
  return rows.map(mapInterview);
}

export async function createInterview(input: {
  application_id: string; scheduled_at: string; mode: InterviewMode; meeting_link?: string | null; location?: string | null;
  interviewer_name?: string | null; interviewer_email?: string | null; round: InterviewRound;
}) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const app = await getApplicationById(input.application_id);
  if (!app) throw new Error('Application not found');

  const id = randomUUID();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO interviews (id, application_id, candidate_name, candidate_email, role, scheduled_at, mode, meeting_link, location, interviewer_name, interviewer_email, round, status, outcome, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'pending', ?, ?)`,
    id, app.id, app.full_name, app.email, app.preferred_role, input.scheduled_at, input.mode, input.meeting_link || null, input.location || null,
    input.interviewer_name || null, input.interviewer_email || null, input.round, now, now
  );
  await db.run('UPDATE job_applications SET status = ?, updated_at = ? WHERE id = ?', 'interview_scheduled', now, app.id);
  const row = await db.get<any>('SELECT * FROM interviews WHERE id = ?', id);
  return mapInterview(row);
}

export async function updateInterview(id: string, patch: { status?: 'scheduled' | 'completed' | 'cancelled'; outcome?: InterviewOutcome; feedback?: string | null; scheduled_at?: string; meeting_link?: string | null; location?: string | null }) {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const row = await db.get<any>('SELECT * FROM interviews WHERE id = ?', id);
  if (!row) return null;
  const next = {
    status: patch.status ?? row.status,
    outcome: patch.outcome ?? row.outcome,
    feedback: patch.feedback !== undefined ? patch.feedback : row.feedback,
    scheduled_at: patch.scheduled_at ?? row.scheduled_at,
    meeting_link: patch.meeting_link !== undefined ? patch.meeting_link : row.meeting_link,
    location: patch.location !== undefined ? patch.location : row.location,
  };
  await db.run(
    'UPDATE interviews SET status = ?, outcome = ?, feedback = ?, scheduled_at = ?, meeting_link = ?, location = ?, updated_at = ? WHERE id = ?',
    next.status, next.outcome, next.feedback, next.scheduled_at, next.meeting_link, next.location, new Date().toISOString(), id
  );
  // Keep application status in sync with outcome
  if (patch.outcome === 'selected') await db.run('UPDATE job_applications SET status = ?, updated_at = ? WHERE id = ?', 'selected', new Date().toISOString(), row.application_id);
  if (patch.outcome === 'rejected') await db.run('UPDATE job_applications SET status = ?, updated_at = ? WHERE id = ?', 'rejected', new Date().toISOString(), row.application_id);
  if (patch.outcome === 'hold') await db.run('UPDATE job_applications SET status = ?, updated_at = ? WHERE id = ?', 'shortlisted', new Date().toISOString(), row.application_id);
  const updated = await db.get<any>('SELECT * FROM interviews WHERE id = ?', id);
  return mapInterview(updated);
}

export async function getRecruitmentDashboard(): Promise<RecruitmentDashboard> {
  const db = await getDb();
  await ensureRecruitmentTables(db);
  const rows = await db.all<any[]>('SELECT * FROM job_applications ORDER BY created_at DESC');
  const apps = rows.map(mapApp);
  const byDeptMap = new Map<string, number>();
  for (const a of apps) byDeptMap.set(a.preferred_department, (byDeptMap.get(a.preferred_department) ?? 0) + 1);
  const interviews = await db.all<any[]>('SELECT id FROM interviews WHERE status = "scheduled"');
  return {
    total: apps.length,
    newCount: apps.filter((a) => a.status === 'new').length,
    shortlisted: apps.filter((a) => a.status === 'shortlisted').length,
    interviewsScheduled: interviews.length,
    selected: apps.filter((a) => a.status === 'selected').length,
    rejected: apps.filter((a) => a.status === 'rejected').length,
    byDepartment: Array.from(byDeptMap.entries()).map(([department, count]) => ({ department, count })).sort((a,b)=>b.count-a.count),
    recent: apps.slice(0, 6),
  };
}
