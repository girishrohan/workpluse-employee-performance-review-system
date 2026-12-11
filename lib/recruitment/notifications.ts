import 'server-only';
import { sendEmail, escapeHtml } from '@/lib/auth/mailer';
import type { InterviewRecord } from './types';

const MODE_LABEL: Record<string, string> = { google_meet: 'Google Meet / Online', online: 'Online', in_office: 'In-Office' };
const ROUND_LABEL: Record<string, string> = { hr_screening: 'HR Screening', technical: 'Technical Round', final: 'Final Round' };

function formatWhen(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export async function sendInterviewScheduledEmails(input: {
  interview: InterviewRecord;
  hrEmail: string;
  hrName: string;
  cvFileName?: string | null;
}) {
  const { interview, hrEmail, hrName, cvFileName } = input;
  const when = formatWhen(interview.scheduled_at);
  const mode = MODE_LABEL[interview.mode] ?? interview.mode;
  const round = ROUND_LABEL[interview.round] ?? interview.round;
  const locationOrLink = interview.mode === 'in_office'
    ? (interview.location || 'Office (details to be shared)')
    : (interview.meeting_link || 'Meeting link to be shared');
  const locationLabel = interview.mode === 'in_office' ? 'Location' : 'Meeting link';

  // Candidate email
  const candidateHtml = `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#17324d;max-width:640px">
      <h2 style="margin:0 0 12px">Interview Scheduled — ${escapeHtml(interview.role)}</h2>
      <p>Hi ${escapeHtml(interview.candidate_name)},</p>
      <p>Thank you for applying to <strong>WorkPulse</strong>. We're excited to move forward with your application. Your interview has been scheduled:</p>
      <table style="border-collapse:collapse;margin:12px 0">
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Role</td><td style="padding:6px 0"><strong>${escapeHtml(interview.role)}</strong></td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Round</td><td style="padding:6px 0">${escapeHtml(round)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Date & time</td><td style="padding:6px 0"><strong>${escapeHtml(when)}</strong></td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Mode</td><td style="padding:6px 0">${escapeHtml(mode)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">${escapeHtml(locationLabel)}</td><td style="padding:6px 0">${escapeHtml(locationOrLink)}</td></tr>
        ${interview.interviewer_name ? `<tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Interviewer</td><td style="padding:6px 0">${escapeHtml(interview.interviewer_name)}</td></tr>` : ''}
      </table>
      <p><strong>Preparation tips:</strong> Please be ready 5 minutes early, keep a copy of your CV handy, and be prepared to discuss your projects and skills.</p>
      <p style="color:#5b6b7a;font-size:13px">If you need to reschedule, just reply to this email.</p>
      <p>Best regards,<br/>${escapeHtml(hrName)}<br/>WorkPulse HR Team</p>
    </div>`;

  const candidateText = `Hi ${interview.candidate_name},\n\nYour interview for ${interview.role} (${round}) is scheduled.\nDate & time: ${when}\nMode: ${mode}\n${locationLabel}: ${locationOrLink}\n${interview.interviewer_name ? `Interviewer: ${interview.interviewer_name}\n` : ''}\nPlease be ready 5 minutes early with your CV.\n\nBest regards,\n${hrName}\nWorkPulse HR Team`;

  // HR / interviewer confirmation
  const hrHtml = `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#17324d;max-width:640px">
      <h2 style="margin:0 0 12px">Interview Scheduled — Confirmation</h2>
      <p>An interview has been scheduled. Details:</p>
      <table style="border-collapse:collapse;margin:12px 0">
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Candidate</td><td style="padding:6px 0"><strong>${escapeHtml(interview.candidate_name)}</strong> (${escapeHtml(interview.candidate_email)})</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Role</td><td style="padding:6px 0">${escapeHtml(interview.role)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Round</td><td style="padding:6px 0">${escapeHtml(round)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Date & time</td><td style="padding:6px 0"><strong>${escapeHtml(when)}</strong></td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">Mode</td><td style="padding:6px 0">${escapeHtml(mode)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">${escapeHtml(locationLabel)}</td><td style="padding:6px 0">${escapeHtml(locationOrLink)}</td></tr>
        <tr><td style="padding:6px 12px 6px 0;color:#5b6b7a">CV</td><td style="padding:6px 0">${escapeHtml(cvFileName || 'Not provided')}</td></tr>
      </table>
      <p style="color:#5b6b7a;font-size:13px">Scheduled by ${escapeHtml(hrName)} via WorkPulse.</p>
    </div>`;

  const hrText = `Interview scheduled\nCandidate: ${interview.candidate_name} (${interview.candidate_email})\nRole: ${interview.role}\nRound: ${round}\nWhen: ${when}\nMode: ${mode}\n${locationLabel}: ${locationOrLink}\nCV: ${cvFileName || 'Not provided'}`;

  const results: { to: string; ok: boolean; error?: string }[] = [];

  async function safeSend(to: string, subject: string, html: string, text: string) {
    try {
      await sendEmail(to, { subject, html, text });
      results.push({ to, ok: true });
    } catch (err) {
      console.error('[Recruitment mail] failed', to, err);
      results.push({ to, ok: false, error: err instanceof Error ? err.message : 'Send failed' });
    }
  }

  await safeSend(interview.candidate_email, `Interview Scheduled — ${interview.role} at WorkPulse`, candidateHtml, candidateText);
  if (hrEmail) await safeSend(hrEmail, `Interview scheduled: ${interview.candidate_name} (${interview.role})`, hrHtml, hrText);
  if (interview.interviewer_email && interview.interviewer_email.toLowerCase() !== hrEmail.toLowerCase()) {
    await safeSend(interview.interviewer_email, `Interview scheduled: ${interview.candidate_name} (${interview.role})`, hrHtml, hrText);
  }

  return results;
}
