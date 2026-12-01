/**
 * Pure date helpers for the attendance calendar. All values are handled as
 * `YYYY-MM-DD` strings and parsed at noon UTC, so a browser in any timezone
 * always renders the same calendar day the server stored.
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTHS = MONTHS.map((month) => month.slice(0, 3));

/**
 * Safe fallback time zone. Used whenever a configured value is missing, empty,
 * malformed, or unknown so `Intl.DateTimeFormat` never throws a `RangeError`.
 */
export const FALLBACK_TIMEZONE = 'UTC';

/**
 * Normalize a time zone string before handing it to `Intl.DateTimeFormat`.
 *
 * Strips surrounding whitespace and any leading colon (some environments store
 * values such as `":UTC"`), then validates the result. Returns the fallback for
 * missing/malformed values so the office clock degrades safely instead of
 * crashing the attendance API with a 500 `RangeError: Invalid time zone`.
 */
export function normalizeTimeZone(
  value: string | null | undefined,
  fallback: string = FALLBACK_TIMEZONE
): string {
  const candidate = typeof value === 'string' ? value.trim().replace(/^:+/, '').trim() : '';
  if (!candidate) return fallback;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate });
  } catch {
    return fallback;
  }
  return candidate;
}

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const parsed = new Date(`${match[1]}-${match[2]}-${match[3]}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toDateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate()
  ).padStart(2, '0')}`;
}

export function formatDateLabel(value: string | null | undefined): string {
  const date = parseDateOnly(value);
  if (!date) return '—';
  return `${date.getUTCDate()} ${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function formatShortDate(value: string | null | undefined): string {
  const date = parseDateOnly(value);
  if (!date) return '—';
  return `${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

export function formatMonthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const index = Number(match[2]) - 1;
  return `${MONTHS[index] ?? month} ${match[1]}`;
}

export function shiftMonth(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return currentMonthKey();
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + delta, 1, 12));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonth(month: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return 30;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 0, 12)).getUTCDate();
}

export function isWeekend(dateKey: string): boolean {
  const date = parseDateOnly(dateKey);
  if (!date) return false;
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/** A Monday-first 6x7 matrix of calendar cells for the given month. */
export function monthMatrix(month: string): Array<Array<{ date: string; day: number }>> {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return [];
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1, 12));
  const offset = (first.getUTCDay() + 6) % 7;
  const total = daysInMonth(month);
  const cells: Array<{ date: string; day: number }> = [];

  for (let index = 0; index < offset; index += 1) {
    const date = new Date(Date.UTC(year, monthIndex, 1 - offset + index, 12));
    cells.push({ date: toDateKey(date), day: date.getUTCDate() });
  }
  for (let day = 1; day <= total; day += 1) {
    cells.push({ date: `${month}-${String(day).padStart(2, '0')}`, day });
  }
  while (cells.length % 7 !== 0 || cells.length < 35) {
    const last = cells[cells.length - 1];
    const date = new Date(`${last.date}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    cells.push({ date: toDateKey(date), day: date.getUTCDate() });
  }

  const weeks: Array<Array<{ date: string; day: number }>> = [];
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7));
  }
  return weeks;
}

/** Round a ratio to the nearest whole percentage. */
export function percent(value: number, total: number): number {
  if (!total) return 0;
  return Math.round((value / total) * 100);
}
