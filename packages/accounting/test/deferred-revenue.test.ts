import { describe, expect, it } from 'vitest';
import { addMonths, creditNoteSplit, deferralMonths, deferralProblem, duePlan, firstDueMonth, lastDeferralMonth, nextDeferralMonth, releaseFor, takeFromPromise, unearned, type DeferralSchedule } from '../src/engine/deferred-revenue';

const year: DeferralSchedule = { firstMonth: '2026-04', months: 12, method: 'by_month', amount: 36_000_000, credited: 0, released: [] };
const after = (s: DeferralSchedule, n: number): DeferralSchedule => ({ ...s, released: deferralMonths(s).slice(0, n).map(({ month, amount }) => ({ month, amount })) });

describe('income earned over time', () => {
  it('the golden subscription earns 30,000 a month (GC-006 E09, E17a, E24a)', () => {
    expect(deferralMonths(year).every((m) => m.amount === 3_000_000)).toBe(true);
    expect(lastDeferralMonth(year)).toBe('2027-03');
    expect(unearned(after(year, 3))).toBe(27_000_000);
    expect(nextDeferralMonth(after(year, 3))).toBe('2026-07');
    expect(nextDeferralMonth(after(year, 12))).toBeNull();
  });

  it('the last month takes the cents', () => {
    expect(deferralMonths({ ...year, months: 3, amount: 10_000_000 }).map((m) => m.amount)).toEqual([3_333_333, 3_333_334, 3_333_333]);
    for (const method of ['by_month', 'by_day'] as const)
      for (const [amount, months] of [[1_000_01, 7], [99, 24], [123_456_789, 36]] as const) {
        const all = deferralMonths({ ...year, method, amount, months });
        expect(all).toHaveLength(months);
        expect(all.reduce((sum, m) => sum + m.amount, 0)).toBe(amount);
        expect(all.every((m) => m.amount >= 0)).toBe(true);
      }
  });

  it('by days, a longer month earns more', () => {
    const days = deferralMonths({ ...year, method: 'by_day' });
    expect(days[0]!.amount).toBe(2_958_904);
    expect(days[1]!.amount).toBeGreaterThan(days[0]!.amount);
  });

  it('nothing outside its months, and a month only once', () => {
    expect(releaseFor(year, '2026-03')).toBe(0);
    expect(releaseFor(year, '2027-04')).toBe(0);
    expect(releaseFor(after(year, 1), '2026-04')).toBe(0);
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });

  it('a credit note takes the unearned part first, then income already earned', () => {
    const s = after(year, 3);
    expect(creditNoteSplit(s, 27_000_000)).toEqual({ unearned: 27_000_000, earned: 0 });
    expect(creditNoteSplit(s, 30_000_000)).toEqual({ unearned: 27_000_000, earned: 3_000_000 });
    expect(creditNoteSplit(s, 4_000_000, 'pro_rata')).toEqual({ unearned: 3_000_000, earned: 1_000_000 });
    expect(creditNoteSplit(s, 36_000_000, 'pro_rata')).toEqual({ unearned: 27_000_000, earned: 9_000_000 });
    expect(() => creditNoteSplit(s, 36_000_001)).toThrow();
    // What is left is spread over the months left.
    expect(releaseFor({ ...s, credited: 9_000_000 }, '2026-07')).toBe(2_000_000);
  });

  it('refuses a schedule that cannot work', () => {
    expect(deferralProblem(year)).toBeNull();
    expect(deferralProblem({ ...year, months: 1 })).toContain('months');
    expect(deferralProblem({ ...year, firstMonth: '2026-13' })).toContain('month');
    expect(deferralProblem({ ...year, amount: 5 })).toContain('too small');
  });

  it('a run takes every month due in it, in order; the months before a late invoice are due in the month of the invoice', () => {
    const late = { ...year, invoiceMonth: '2026-06' };
    const early = { ...after(year, 1), invoiceMonth: '2026-04' };
    expect(firstDueMonth([late, early])).toBe('2026-05');
    expect(duePlan([late, early], '2026-06')).toBeNull();
    expect(duePlan([late, early], '2026-05')!.map((r) => r.month)).toEqual(['2026-05']);
    expect(duePlan([late], '2026-06')!.map((r) => [r.month, r.amount])).toEqual([['2026-04', 3_000_000], ['2026-05', 3_000_000], ['2026-06', 3_000_000]]);
    expect(duePlan([late], '2026-05')).toEqual([]);
    expect(firstDueMonth([{ ...after(year, 12), invoiceMonth: '2026-04' }])).toBeNull();
  });

  it('a few cents left after a credit note are still released, never a month of nothing', () => {
    const s = { ...year, credited: 36_000_000 - 2, invoiceMonth: '2026-04' };
    expect(duePlan([s], '2026-04')!.map((r) => r.amount)).toEqual([1]);
    expect(deferralMonths(s).reduce((sum, m) => sum + m.amount, 0)).toBe(2);
  });

  it('a credit note debits the promise for what was never earned', () => {
    const entry = [
      { accountCode: '4100', side: 'debit' as const, amount: 300_000 },
      { accountCode: '2200', side: 'debit' as const, amount: 54_000 },
      { accountCode: '1300', side: 'credit' as const, amount: 354_000 },
    ];
    expect(takeFromPromise(entry, [{ deferralCode: '2420', cents: 27_000_000 }]).map((l) => [l.accountCode, l.amount])).toEqual([['4100', 30_000], ['2200', 54_000], ['1300', 354_000], ['2420', 270_000]]);
    expect(takeFromPromise(entry, [{ deferralCode: '2420', cents: 30_000_000 }]).some((l) => l.accountCode === '4100')).toBe(false);
    expect(() => takeFromPromise(entry, [{ deferralCode: '2420', cents: 30_000_001 }])).toThrow();
  });
});
