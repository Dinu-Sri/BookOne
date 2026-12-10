import { describe, expect, it } from 'vitest';
import {
  certificateNumber,
  withholdingDue,
  withholdingProblem,
  splitWithholding,
  withholdingPaymentLines,
  ratePercent,
} from '../../../apps/web/src/lib/withholding';

const freelancer = { rateBp: 500, threshold: 100_000, kind: 'Service fees to a resident individual' };

describe('withholding tax due on a supplier payment', () => {
  it('keeps 5 % when the month goes over the threshold (GC-006 E12)', () => {
    expect(withholdingDue({ ...freelancer, monthGrossBefore: 0, monthKeptBefore: 0, gross: 150_000 })).toBe(7_500);
  });

  it('keeps nothing at or under the threshold', () => {
    expect(withholdingDue({ ...freelancer, monthGrossBefore: 0, monthKeptBefore: 0, gross: 100_000 })).toBe(0);
    expect(withholdingDue({ ...freelancer, monthGrossBefore: 40_000, monthKeptBefore: 0, gross: 60_000 })).toBe(0);
  });

  it('catches up earlier payments of the month when the month crosses the threshold', () => {
    // 60,000 paid earlier without tax; 60,000 now → month 120,000 → 6,000 due now.
    expect(withholdingDue({ ...freelancer, monthGrossBefore: 60_000, monthKeptBefore: 0, gross: 60_000 })).toBe(6_000);
  });

  it('after the threshold, keeps only this payment’s share', () => {
    expect(withholdingDue({ ...freelancer, monthGrossBefore: 150_000, monthKeptBefore: 7_500, gross: 20_000 })).toBe(1_000);
  });

  it('never keeps more than this payment', () => {
    expect(withholdingDue({ rateBp: 500, threshold: 100_000, monthGrossBefore: 2_000_000, monthKeptBefore: 0, gross: 50 })).toBe(50);
  });

  it('keeps nothing for a supplier without a rate', () => {
    expect(withholdingDue({ rateBp: null, threshold: 0, monthGrossBefore: 0, monthKeptBefore: 0, gross: 500_000 })).toBe(0);
  });

  it('rounds to cents', () => {
    expect(withholdingDue({ rateBp: 500, threshold: 0, monthGrossBefore: 0, monthKeptBefore: 0, gross: 333.33 })).toBe(16.67);
  });
});

describe('a payment that keeps the wrong tax is refused', () => {
  it('names the kind, the rate, the threshold and the amount (GC-006 E12x)', () => {
    const msg = withholdingProblem({ ...freelancer, due: 7_500, kept: 0 });
    expect(msg).toBe(
      'Payment to Service fees to a resident individual above LKR 100,000.00 in the month needs 5 % WHT (LKR 7,500.00). Nothing is posted.',
    );
  });

  it('refuses tax kept when none is due', () => {
    expect(withholdingProblem({ ...freelancer, due: 0, kept: 100 })).toMatch(/No withholding tax is due/);
  });

  it('accepts the right amount', () => {
    expect(withholdingProblem({ ...freelancer, due: 7_500, kept: 7_500 })).toBeNull();
  });
});

describe('splitting the tax over the bills of one payment', () => {
  it('in proportion, the last bill takes the cents', () => {
    expect(splitWithholding(10, [100, 100, 100])).toEqual([3.33, 3.33, 3.34]);
    expect(splitWithholding(7_500, [150_000])).toEqual([7_500]);
    expect(splitWithholding(0, [10, 20])).toEqual([0, 0]);
  });
});

describe('payment lines', () => {
  it('Dr payables in full, Cr bank the money paid, Cr withholding the tax kept', () => {
    expect(withholdingPaymentLines({ gross: 150_000, kept: 7_500 })).toEqual([
      { role: 'payables', side: 'debit', amount: '150000.00' },
      { role: 'bank', side: 'credit', amount: '142500.00' },
      { role: 'withholding', side: 'credit', amount: '7500.00' },
    ]);
  });

  it('without tax kept it is the usual two lines', () => {
    expect(withholdingPaymentLines({ gross: 500, kept: 0 })).toEqual([
      { role: 'payables', side: 'debit', amount: '500.00' },
      { role: 'bank', side: 'credit', amount: '500.00' },
    ]);
  });
});

describe('words', () => {
  it('certificate numbers run per month', () => {
    expect(certificateNumber('2026-05', 1)).toBe('WHT-202605-0001');
    expect(certificateNumber('2026-12', 27)).toBe('WHT-202612-0027');
  });
  it('rates read as percent', () => {
    expect(ratePercent(500)).toBe('5');
    expect(ratePercent(250)).toBe('2.5');
  });
});
