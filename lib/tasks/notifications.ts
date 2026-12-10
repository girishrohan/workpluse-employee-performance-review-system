import 'server-only';
import { escapeHtml, getAppUrl, isMailConfigured, sendEmail } from '@/lib/auth/mailer';
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type TaskPriority,
  type TaskStatus,
} from './types';

/**
 * Task email notifications.
 *
 * Every send is best-effort: the helpers never throw, log clearly when no
 * mail provider is configured, and let the surrounding API action succeed
 * regardless. Set TASKS_EMAIL_DISABLED=true to force log-only delivery
 * (useful for local test runs against seeded @workpulse.local inboxes).
 */

function emailDisabled(): boolean {
  return process.env.TASKS_EMAIL_DISABLED?.trim().toLowerCase() === 'true';
}

function skipReason(): string | null {
  if (emailDisabled()) return 'TASKS_EMAIL_DISABLED=true';
  if (!isMailConfigured()) {
    return 'no RESEND_API_KEY or SMTP_HOST/SMTP_FROM configured';
  }
  return null;
}

function logSkip(reason: string): void {
  console.log(`[Tasks Email] Skipped (${reason}).`);
}

function emailCard(label: string, value: string): string {
  return `
    <tr>
      <td style="padding:6px 14px 6px 0;font-size:12px;color:#738491;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
      <td style="padding:6px 0;font-size:13px;font-weight:600;color:#243746">${value}</td>
    </tr>`;
}

function emailShell(title: string, intro: string, rows: string, ctaUrl: string, ctaLabel: string, footNote: string): string {
  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#243746">
      <h2 style="margin:0 0 14px;font-size:20px">${escapeHtml(title)}</h2>
      <p style="margin:0 0 14px">${escapeHtml(intro)}</p>
      <table style="border-collapse:collapse;margin:0 0 18px">${rows}</table>
      <p>
        <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:11px 18px;border-radius:8px;background:#168c83;color:#fff;text-decoration:none;font-weight:700">
          ${escapeHtml(ctaLabel)}
        </a>
      </p>
      <p style="font-size:12px;color:#738491">${escapeHtml(footNote)}</p>
      <p style="font-size:11px;color:#99a5ad">If the button does not work, copy and paste this URL into your browser:<br />${escapeHtml(ctaUrl)}</p>
    </div>
  `;
}

/** Notify the assignee that a manager assigned them a new task. */
export async function sendTaskAssignedEmail(input: {
  to: string;
  employeeName: string;
  taskTitle: string;
  description: string | null;
  priority: TaskPriority;
  dueDate: string;
  managerName: string;
  department: string;
  requestOrigin?: string;
}): Promise<void> {
  const skip = skipReason();
  if (skip) return logSkip(skip);

  const appUrl = getAppUrl(input.requestOrigin);
  const taskUrl = `${appUrl}/tasks`;
  const subject = `New task assigned: ${input.taskTitle}`;
  const descriptionRow = input.description
    ? emailCard('Description', escapeHtml(input.description).replace(/\n/g, '<br />'))
    : '';

  const rows = [
    emailCard('Task', escapeHtml(input.taskTitle)),
    descriptionRow,
    emailCard('Priority', escapeHtml(TASK_PRIORITY_LABELS[input.priority])),
    emailCard('Due date', escapeHtml(input.dueDate)),
    emailCard('Assigned by', escapeHtml(`${input.managerName} · ${input.department}`)),
  ].join('');

  const text = [
    `Hi ${input.employeeName},`,
    '',
    `${input.managerName} assigned you a new task in ${input.department}.`,
    '',
    `Task: ${input.taskTitle}`,
    input.description ? `Description: ${input.description}` : '',
    `Priority: ${TASK_PRIORITY_LABELS[input.priority]}`,
    `Due date: ${input.dueDate}`,
    '',
    `Open WorkPulse to get started: ${taskUrl}`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  try {
    await sendEmail(input.to, {
      subject,
      text,
      html: emailShell(
        'You have a new task',
        `Hi ${input.employeeName}, ${input.managerName} assigned you a task in ${input.department}.`,
        rows,
        taskUrl,
        'Open my tasks',
        'You are receiving this because you are part of a WorkPulse department.'
      ),
    });
    console.log(`[Tasks Email] Assignment notice sent to ${input.to} for "${input.taskTitle}"`);
  } catch (error) {
    console.error(`[Tasks Email] Failed to send assignment notice to ${input.to}:`, error);
  }
}

/** Notify the assigning manager whenever the employee moves a task. */
export async function sendTaskStatusEmail(input: {
  to: string;
  managerName: string;
  employeeName: string;
  taskTitle: string;
  status: TaskStatus;
  employeeNote: string | null;
  occurredAt: string;
  requestOrigin?: string;
}): Promise<void> {
  const skip = skipReason();
  if (skip) return logSkip(skip);

  const appUrl = getAppUrl(input.requestOrigin);
  const taskUrl = `${appUrl}/tasks`;
  const statusLabel = TASK_STATUS_LABELS[input.status];
  const subject = `Task ${statusLabel}: ${input.taskTitle}`;
  const noteRow = input.employeeNote
    ? emailCard('Employee note', escapeHtml(input.employeeNote).replace(/\n/g, '<br />'))
    : '';

  const rows = [
    emailCard('Task', escapeHtml(input.taskTitle)),
    emailCard('Updated by', escapeHtml(input.employeeName)),
    emailCard('New status', escapeHtml(statusLabel)),
    emailCard('Updated at', escapeHtml(input.occurredAt)),
    noteRow,
  ].join('');

  const text = [
    `Hi ${input.managerName},`,
    '',
    `${input.employeeName} updated a task you assigned.`,
    '',
    `Task: ${input.taskTitle}`,
    `New status: ${statusLabel}`,
    `Updated at: ${input.occurredAt}`,
    input.employeeNote ? `Note: ${input.employeeNote}` : '',
    '',
    `Review it in WorkPulse: ${taskUrl}`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  try {
    await sendEmail(input.to, {
      subject,
      text,
      html: emailShell(
        `Task ${statusLabel.toLowerCase()}`,
        `Hi ${input.managerName}, ${input.employeeName} updated a task you assigned.`,
        rows,
        taskUrl,
        'Review my team tasks',
        'You are receiving this because you assigned this task in WorkPulse.'
      ),
    });
    console.log(`[Tasks Email] Status notice sent to ${input.to} for "${input.taskTitle}" → ${statusLabel}`);
  } catch (error) {
    console.error(`[Tasks Email] Failed to send status notice to ${input.to}:`, error);
  }
}
