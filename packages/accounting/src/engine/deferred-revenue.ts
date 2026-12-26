/**
 * Income billed up front and earned month by month (docs/DEFERRED_REVENUE_DESIGN.md). Amounts are whole cents, months are YYYY-MM.
 * The invoice credits a liability; each month moves its part to income. The last month takes what is left, so nothing is lost to rounding.
 */
export type SpreadMethod = 'by_month' | 'by_day';
export type DeferralSchedule = {
  firstMonth: string;
  months: number;
  method: SpreadMethod;
  /** Without VAT. */
  amount: number;
  /** Taken back by credit notes, from the part not yet earned. */
  credited: number;
  /** What each month already released. */
  released: readonly { month: string; amount: number }[];
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_DEFERRAL_MONTHS = 120;

const index = (month: string) => {
  if (!MONTH.test(month)) throw new Error(`Choose a month (${month}).`);
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
};
const fromIndex = (n: number) => `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
const daysIn = (n: number) => new Date(Date.UTC(Math.floor(n / 12), (n % 12) + 1, 0)).getUTCDate();

export function addMonths(month: string, n: number): string {
  return fromIndex(index(month) + n);
}

export function lastDeferralMonth(s: Pick<DeferralSchedule, 'firstMonth' | 'months'>): string {
  return addMonths(s.firstMonth, s.months - 1);
}

/** Null when the schedule can be saved. */
export function deferralProblem(s: { firstMonth: string; months: number; amount: number }): string | null {
  if (!MONTH.test(s.firstMonth)) return 'Choose the first month.';
  if (!Number.isInteger(s.months) || s.months < 2 || s.months > MAX_DEFERRAL_MONTHS) return `Enter 2 to ${MAX_DEFERRAL_MONTHS} months.`;
  if (!Number.isSafeInteger(s.amount) || s.amount < s.months) return 'The amount is too small to spread over these months.';
  return null;
}

/** What is still a promise to the customer. */
export function unearned(s: DeferralSchedule): number {
  return s.amount - s.credited - s.released.reduce((sum, r) => sum + r.amount, 0);
}

/** The first month not released yet, or null when nothing is left. */
export function nextDeferralMonth(s: DeferralSchedule): string | null {
  if (unearned(s) <= 0) return null;
  const done = new Set(s.released.map((r) => r.month));
  for (let i = 0; i < s.months; i += 1) {
    const month = addMonths(s.firstMonth, i);
    if (!done.has(month)) return month;
  }
  return null;
}

/** What this month earns, when every month before it is released. */
export function releaseFor(s: DeferralSchedule, month: string): number {
  const at = index(month);
  const last = index(lastDeferralMonth(s));
  if (at < index(s.firstMonth) || at > last || s.released.some((r) => r.month === month)) return 0;
  const left = unearned(s);
  if (left <= 0) return 0;
  if (at === last) return left;
  // At least a cent, so a month is never released as nothing.
  if (s.method === 'by_month') return Math.max(1, Math.round(left / (last - at + 1)));
  let days = 0;
  for (let m = at; m <= last; m += 1) days += daysIn(m);
  return Math.max(1, Math.round((left * daysIn(at)) / days));
}

/** Every month of the schedule with what it earned or will earn. */
export function deferralMonths(s: DeferralSchedule): { month: string; amount: number; released: boolean }[] {
  const released = [...s.released];
  const out: { month: string; amount: number; released: boolean }[] = [];
  for (let i = 0; i < s.months; i += 1) {
    const month = addMonths(s.firstMonth, i);
    const done = s.released.find((r) => r.month === month);
    const amount = done?.amount ?? releaseFor({ ...s, released }, month);
    if (!done && amount > 0) released.push({ month, amount });
    out.push({ month, amount, released: Boolean(done) });
  }
  return out;
}

export type CreditMethod = 'unearned_first' | 'pro_rata';

/** A credit note after some months: what comes off the promise, and what off income already earned (sales returns). */
export function creditNoteSplit(s: DeferralSchedule, credit: number, method: CreditMethod = 'unearned_first'): { unearned: number; earned: number } {
  const left = unearned(s);
  const total = s.amount - s.credited;
  if (!Number.isSafeInteger(credit) || credit <= 0 || credit > total) throw new Error('The credit is more than what is left of this line.');
  const fromLeft = method === 'pro_rata' && credit < total ? Math.min(left, Math.round((credit * left) / total)) : Math.min(left, credit);
  return { unearned: fromLeft, earned: credit - fromLeft };
}

/** The month a release is posted in: its own, or the invoice's when the invoice is later. */
export const releaseRunMonth = (month: string, invoiceMonth: string): string => (month > invoiceMonth ? month : invoiceMonth);

export type DueSchedule = DeferralSchedule & { invoiceMonth: string };
export type DueRelease<T> = { schedule: T; month: string; amount: number };

/** The earliest month with revenue to release, or null. */
export function firstDueMonth(schedules: readonly DueSchedule[]): string | null {
  const months = schedules.flatMap((s) => {
    const next = nextDeferralMonth(s);
    return next ? [releaseRunMonth(next, s.invoiceMonth)] : [];
  });
  return months.length ? months.reduce((a, b) => (a < b ? a : b)) : null;
}

/** What a run for this month releases. Months go in order: null when an earlier one still waits. */
export function duePlan<T extends DueSchedule>(schedules: readonly T[], runMonth: string): DueRelease<T>[] | null {
  const first = firstDueMonth(schedules);
  if (!first || first > runMonth) return [];
  if (first < runMonth) return null;
  return schedules.flatMap((schedule) => {
    const released = [...schedule.released];
    const out: DueRelease<T>[] = [];
    for (;;) {
      const now = { ...schedule, released };
      const month = nextDeferralMonth(now);
      if (!month || releaseRunMonth(month, schedule.invoiceMonth) !== runMonth) return out;
      const amount = releaseFor(now, month);
      out.push({ schedule, month, amount });
      released.push({ month, amount });
    }
  });
}

type EntryLine = { accountCode: string; side: 'debit' | 'credit'; amount: number; memo?: string; departmentId?: string | null };

/** A credit note's entry debits sales returns for everything; the part never earned comes off the promise instead. Amounts in LKR. */
export function takeFromPromise<T extends EntryLine>(lines: readonly T[], parts: readonly { departmentId?: string | null; deferralCode: string; cents: number }[], returnsCode = '4100'): T[] {
  const out = lines.map((l) => ({ ...l }));
  for (const p of parts) {
    if (p.cents <= 0) continue;
    const from = out.find((l) => l.accountCode === returnsCode && l.side === 'debit' && (l.departmentId ?? null) === (p.departmentId ?? null));
    if (!from || Math.round(from.amount * 100) < p.cents) throw new Error('The credit note is less than the revenue it takes back.');
    from.amount = (Math.round(from.amount * 100) - p.cents) / 100;
    const to = out.find((l) => l.accountCode === p.deferralCode && l.side === 'debit');
    if (to) to.amount = (Math.round(to.amount * 100) + p.cents) / 100;
    else out.push({ ...from, accountCode: p.deferralCode, amount: p.cents / 100, departmentId: undefined });
  }
  return out.filter((l) => l.amount > 0);
}
