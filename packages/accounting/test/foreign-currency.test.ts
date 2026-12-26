import { describe, expect, it } from 'vitest';
import { clearedBy, rateProblem, revaluationGain, settleForeign, toLkr } from '../src/engine/foreign-currency';

describe('foreign currency', () => {
  it('invoices post at the rate of their day (GC-006 E04, E15; GC-008 E02, E12)', () => {
    expect(toLkr(200_000, '300.00')).toBe(60_000_000);
    expect(toLkr(150_000, '303.00')).toBe(45_450_000);
    expect(toLkr(1_000_000, '300')).toBe(300_000_000);
    expect(toLkr(1_400_000, '302.00')).toBe(422_800_000);
  });

  it('a payment clears the invoice at its own rate and the rest is gain or loss (E14, E23; GC-008 E07, E16)', () => {
    expect(settleForeign('receivable', { foreign: 200_000, carrying: 60_000_000 }, { foreign: 200_000, rate: '302.50' })).toEqual({ cash: 60_500_000, cleared: 60_000_000, gain: 500_000 });
    expect(settleForeign('receivable', { foreign: 150_000, carrying: 45_450_000 }, { foreign: 150_000, rate: '301.00' }).gain).toBe(-300_000);
    expect(settleForeign('payable', { foreign: 1_000_000, carrying: 300_000_000 }, { foreign: 1_000_000, rate: '301.00' })).toEqual({ cash: 301_000_000, cleared: 300_000_000, gain: -1_000_000 });
    expect(settleForeign('receivable', { foreign: 1_400_000, carrying: 422_800_000 }, { foreign: 1_400_000, rate: '299.00' }).gain).toBe(-4_200_000);
  });

  it('month end values what is open at the closing rate (E18; GC-008 E13)', () => {
    expect(revaluationGain('receivable', { foreign: 150_000, carrying: 45_450_000 }, '305.00')).toBe(300_000);
    expect(revaluationGain('receivable', { foreign: 1_400_000, carrying: 422_800_000 }, '303.00')).toBe(1_400_000);
    expect(revaluationGain('payable', { foreign: 1_000, carrying: 300_000 }, '301')).toBe(-1_000);
    expect(Object.is(revaluationGain('payable', { foreign: 1_000, carrying: 300_000 }, '300'), 0)).toBe(true);
  });

  it('part payments clear every cent in the end, whatever the parts', () => {
    for (const parts of [[1, 1, 1], [333, 333, 334], [7, 90_001, 3], [100_000]]) {
      const foreign = parts.reduce((a, b) => a + b, 0);
      const open = { foreign, carrying: toLkr(foreign, '301.237419') };
      const start = open.carrying;
      let cleared = 0;
      for (const p of parts) {
        const c = clearedBy(open, p);
        cleared += c;
        open.foreign -= p;
        open.carrying -= c;
      }
      expect([cleared, open.foreign, open.carrying]).toEqual([start, 0, 0]);
    }
  });

  it('what the bank really paid counts, and wrong amounts are refused', () => {
    const open = { foreign: 100_000, carrying: 30_000_000 };
    expect(settleForeign('receivable', open, { foreign: 100_000, rate: '300', cash: 29_950_000 }).gain).toBe(-50_000);
    expect(() => clearedBy(open, 100_001)).toThrow('more than what is open');
    expect(() => clearedBy(open, 0)).toThrow();
    expect(rateProblem('301.5')).toBeNull();
    for (const bad of ['0', '', '-1', '1.1234567', '1e3', 'abc']) expect(rateProblem(bad)).not.toBeNull();
  });
});
