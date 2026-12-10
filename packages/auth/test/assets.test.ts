import { describe, expect, it } from 'vitest';
import {
  assetNow,
  assetTag,
  depreciationFor,
  depreciationStart,
  disposalLines,
  disposalSplit,
  monthEnd,
  monthsToRun,
  type AssetState,
} from '../../../apps/web/src/lib/assets';

/** Fixed assets, phase A (docs/ASSETS_MODULE_DESIGN.md sections 6 and 10; golden GC-003 E02, E08b, E14, E19). */

const base = (over: Partial<AssetState> = {}): AssetState => ({
  cost: 720_000,
  quantity: 200,
  residual: 0,
  lifeMonths: 48,
  method: 'straight_line',
  rateBp: null,
  startMonth: '2026-05',
  openingAccumulated: 0,
  depreciatedThrough: null,
  depreciated: 0,
  disposed: { units: 0, cost: 0, accumulated: 0 },
  ...over,
});

describe('depreciation start', () => {
  it('starts the month after purchase by default, or the month of purchase', () => {
    expect(depreciationStart('2026-04-02', 'next_month')).toBe('2026-05');
    expect(depreciationStart('2026-12-31', 'next_month')).toBe('2027-01');
    expect(depreciationStart('2026-04-30', 'same_month')).toBe('2026-04');
  });

  it('posts on the last day of the month', () => {
    expect(monthEnd('2026-05')).toBe('2026-05-31');
    expect(monthEnd('2028-02')).toBe('2028-02-29');
  });
});

describe('straight line', () => {
  it('GC-003: 200 chairs less 3 written off, and 24 tables, over 48 months from May = 20,775.00', () => {
    const chairs = base({ disposed: { units: 3, cost: 10_800, accumulated: 0 } });
    const tables = base({ cost: 288_000, quantity: 24 });
    expect(depreciationFor(chairs, '2026-05')).toBe(14_775);
    expect(depreciationFor(tables, '2026-05')).toBe(6_000);
    expect(depreciationFor(chairs, '2026-04')).toBe(0);
  });

  it('the last month takes exactly what is left, and nothing after the life', () => {
    let a = base({ cost: 1_000, quantity: 1, lifeMonths: 3 });
    const got: number[] = [];
    for (const m of ['2026-05', '2026-06', '2026-07', '2026-08']) {
      const amount = depreciationFor(a, m);
      got.push(amount);
      a = { ...a, depreciated: Math.round((a.depreciated + amount) * 100) / 100 };
    }
    expect(got).toEqual([333.33, 333.33, 333.34, 0]);
  });

  it('never goes below the residual value', () => {
    const a = base({ cost: 10_000, quantity: 1, lifeMonths: 10, residual: 1_000, depreciated: 8_500 });
    expect(depreciationFor(a, '2026-06')).toBe(500);
    expect(depreciationFor({ ...a, depreciated: 9_000 }, '2026-07')).toBe(0);
  });

  it('for random costs and lives always adds up to cost less residual, to the cent', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 16807) % 2147483647), seed % n);
    for (let run = 0; run < 200; run++) {
      const cost = (rnd(5_000_000) + 1) / 100 + rnd(900_000);
      const residual = Math.floor((cost * rnd(30)) / 100 * 100) / 100;
      const life = rnd(120) + 1;
      let a = base({ cost, residual, lifeMonths: life, quantity: 1 });
      let total = 0;
      for (let i = 0; i < life + 3; i++) {
        const month = `${2026 + Math.floor((4 + i) / 12)}-${String(((4 + i) % 12) + 1).padStart(2, '0')}`;
        const amount = depreciationFor(a, month);
        expect(amount).toBeGreaterThanOrEqual(0);
        total = Math.round((total + amount) * 100) / 100;
        a = { ...a, depreciated: total };
      }
      expect(total).toBe(Math.round((cost - residual) * 100) / 100);
    }
  });

  it('an opening asset continues from what was already depreciated', () => {
    const a = base({ cost: 48_000, quantity: 1, startMonth: '2024-05', openingAccumulated: 24_000, depreciatedThrough: '2026-04' });
    expect(depreciationFor(a, '2026-04')).toBe(0);
    expect(depreciationFor(a, '2026-05')).toBe(1_000);
    expect(monthsToRun(a, new Set(), '2026-06')).toEqual(['2026-05', '2026-06']);
    expect(assetNow(a).bookValue).toBe(24_000);
  });
});

describe('reducing balance and no depreciation', () => {
  it('takes the yearly rate of the book value each month, down to the residual', () => {
    const a = base({ cost: 120_000, quantity: 1, method: 'reducing_balance', rateBp: 2_000, lifeMonths: null });
    expect(depreciationFor(a, '2026-05')).toBe(2_000);
    expect(depreciationFor({ ...a, depreciated: 2_000 }, '2026-06')).toBe(1_966.67);
    const nearEnd = { ...a, residual: 10_000, depreciated: 109_900 };
    expect(depreciationFor(nearEnd, '2030-01')).toBe(100);
  });

  it('land and assets without a life are not depreciated', () => {
    expect(depreciationFor(base({ method: 'none', lifeMonths: null }), '2026-05')).toBe(0);
  });
});

describe('months to run', () => {
  it('lists earlier months still to post, so months are posted in order', () => {
    const a = base({ cost: 4_800, quantity: 1 });
    expect(monthsToRun(a, new Set(['2026-05']), '2026-08')).toEqual(['2026-06', '2026-07', '2026-08']);
    expect(monthsToRun(a, new Set(), '2026-04')).toEqual([]);
  });
});

describe('disposal', () => {
  it('takes a share of cost and depreciation for some units, and all that is left for the last units', () => {
    const a = base({ depreciated: 20_000 });
    expect(disposalSplit(a, 3)).toEqual({ cost: 10_800, accumulated: 300 });
    const rest = base({ depreciated: 20_000, disposed: { units: 199, cost: 716_400, accumulated: 19_900 } });
    expect(disposalSplit(rest, 1)).toEqual({ cost: 3_600, accumulated: 100 });
    expect(() => disposalSplit(a, 201)).toThrow(/200 left/);
  });

  it('GC-003 E08b: writing off 3 chairs with no depreciation is a loss of their cost', () => {
    const lines = disposalLines({ cost: 10_800, accumulated: 0, proceeds: 0 }, { cost: 'COST', accumulated: 'ACC', disposal: 'LOSS', proceeds: null });
    expect(lines).toEqual([
      { account: 'LOSS', side: 'debit', amount: 10_800 },
      { account: 'COST', side: 'credit', amount: 10_800 },
    ]);
  });

  it('a sale above book value is a gain; every disposal balances', () => {
    const lines = disposalLines({ cost: 100_000, accumulated: 60_000, proceeds: 50_000 }, { cost: 'COST', accumulated: 'ACC', disposal: 'GAIN', proceeds: 'BANK' });
    expect(lines).toEqual([
      { account: 'ACC', side: 'debit', amount: 60_000 },
      { account: 'BANK', side: 'debit', amount: 50_000 },
      { account: 'COST', side: 'credit', amount: 100_000 },
      { account: 'GAIN', side: 'credit', amount: 10_000 },
    ]);
    const sum = (side: string) => lines.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0);
    expect(sum('debit')).toBe(sum('credit'));
  });
});

describe('tags', () => {
  it('numbers assets with a prefix and six digits', () => {
    expect(assetTag('AST', 123)).toBe('AST-000123');
  });
});
