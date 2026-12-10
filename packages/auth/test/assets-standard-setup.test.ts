import { describe, expect, it } from 'vitest';
import { planStandardAssetSetup } from '../../../apps/web/src/lib/assets';

/** "Start with the usual categories": accounts a company is missing, and three categories using them. */

const seed = [
  { code: '1000', name: 'Cash on Hand', type: 'asset' },
  { code: '1300', name: 'Accounts Receivable', type: 'asset' },
  { code: '5100', name: 'Inventory', type: 'asset' },
  { code: '3000', name: "Owner's Equity", type: 'equity' },
];

describe('planStandardAssetSetup', () => {
  it('creates the cost, accumulated depreciation, depreciation and disposal accounts a new chart lacks', () => {
    const plan = planStandardAssetSetup(seed);
    expect(plan.create.map((a) => `${a.code} ${a.type} ${a.normalSide}`)).toEqual([
      '1500 asset debit',
      '1510 asset credit',
      '1520 asset debit',
      '1530 asset credit',
      '1540 asset debit',
      '1550 asset credit',
      '6950 expense debit',
      '6960 expense debit',
    ]);
    expect(plan.categories).toEqual([
      { name: 'Furniture and equipment', kind: 'equipment', lifeMonths: 60, cost: '1500', accumulated: '1510', expense: '6950', disposal: '6960' },
      { name: 'Motor vehicles', kind: 'vehicle', lifeMonths: 60, cost: '1520', accumulated: '1530', expense: '6950', disposal: '6960' },
      { name: 'Computers and IT equipment', kind: 'equipment', lifeMonths: 36, cost: '1540', accumulated: '1550', expense: '6950', disposal: '6960' },
    ]);
  });

  it('reuses an account of the same name and type, and moves past a code that is taken by something else', () => {
    const plan = planStandardAssetSetup([
      ...seed,
      { code: '6100', name: 'Depreciation', type: 'expense' },
      { code: '1500', name: 'Long-term deposits', type: 'asset' },
    ]);
    expect(plan.create.map((a) => a.code)).not.toContain('6950');
    expect(plan.categories[0]).toMatchObject({ cost: '1501', expense: '6100' });
    expect(new Set(plan.create.map((a) => a.code)).size).toBe(plan.create.length);
  });

  it('creates nothing and skips categories already there when run again', () => {
    const first = planStandardAssetSetup(seed);
    const after = [...seed, ...first.create.map(({ code, name, type }) => ({ code, name, type }))];
    const again = planStandardAssetSetup(after, ['Furniture and equipment', 'Motor vehicles', 'Computers and IT equipment']);
    expect(again.create).toEqual([]);
    expect(again.categories).toEqual([]);
  });
});
