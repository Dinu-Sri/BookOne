/**
 * Stocktake Release C2 (docs/STOCKTAKE_DESIGN.md section 13): scheduled and repeating counts. Pure date rules on
 * plain YYYY-MM-DD strings (the company's calendar date), so no time zone moves a due date.
 */

export type RepeatEvery = 'once' | 'week' | 'month' | 'quarter' | 'year';
export type DueState = 'later' | 'soon' | 'due' | 'overdue';

export const REPEAT_LABELS: Readonly<Record<RepeatEvery, string>> = {
  once: 'Once',
  week: 'Every week',
  month: 'Every month',
  quarter: 'Every quarter',
  year: 'Every year',
};

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(date: string): [number, number, number] {
  const m = DATE.exec(date);
  if (!m) throw new Error(`Not a date: ${date}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new Error(`Not a date: ${date}`);
  return [y, mo, d];
}

const fmt = (dt: Date) => dt.toISOString().slice(0, 10);

function addMonths(date: string, months: number): string {
  const [y, mo, d] = parts(date);
  const first = new Date(Date.UTC(y, mo - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return fmt(first);
}

/** One round later. A day past the end of the shorter month becomes its last day (31 Jan + 1 month = 28/29 Feb). */
export function stepDate(date: string, every: Exclude<RepeatEvery, 'once'>): string {
  const [y, mo, d] = parts(date);
  if (every === 'week') return fmt(new Date(Date.UTC(y, mo - 1, d + 7)));
  return addMonths(date, every === 'month' ? 1 : every === 'quarter' ? 3 : 12);
}

/** The next due date after a count is started on `today`: the first round after today (missed rounds are skipped). Once: none. */
export function advanceDue(nextDue: string, every: RepeatEvery, today: string): string | null {
  parts(today);
  if (every === 'once') return null;
  let next = stepDate(nextDue, every);
  while (next <= today) next = stepDate(next, every);
  return next;
}

/** Where a schedule stands on `today`: overdue after its date, due on it, soon inside the reminder days. */
export function dueState(nextDue: string, remindDays: number, today: string): DueState {
  parts(nextDue);
  parts(today);
  if (nextDue < today) return 'overdue';
  if (nextDue === today) return 'due';
  const [y, mo, d] = parts(today);
  const remindFrom = fmt(new Date(Date.UTC(y, mo - 1, d + Math.max(0, remindDays))));
  return nextDue <= remindFrom ? 'soon' : 'later';
}

export const DUE_WORDS: Readonly<Record<DueState, { word: string; tone: 'danger' | 'warning' | 'info' | 'neutral' }>> = {
  overdue: { word: 'Overdue', tone: 'danger' },
  due: { word: 'Due today', tone: 'warning' },
  soon: { word: 'Due soon', tone: 'info' },
  later: { word: 'Planned', tone: 'neutral' },
};

/** A campaign (several places counted together) is numbered per count date: CMP-20261210-01. */
export function campaignReference(date: string, n: number): string {
  parts(date);
  return `CMP-${date.replaceAll('-', '')}-${String(n).padStart(2, '0')}`;
}
