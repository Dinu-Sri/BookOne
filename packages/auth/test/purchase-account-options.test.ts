import { describe, expect, it } from 'vitest';
import { purchaseAccountOptions } from '../../../apps/web/src/lib/purchase-accounts';

/** Purchases can be posted to a fixed asset category's cost account, so the asset can then be added to the register. */

const chart = [
  { code: '1000', name: 'Cash on Hand', type: 'asset', isActive: '1' },
  { code: '1500', name: 'Furniture and equipment', type: 'asset', isActive: '1' },
  { code: '1510', name: 'Accumulated depreciation - furniture and equipment', type: 'asset', isActive: '1' },
  { code: '5100', name: 'Inventory', type: 'asset', isActive: '1' },
  { code: '6800', name: 'General Expense', type: 'expense', isActive: '1' },
  { code: '6950', name: 'Depreciation', type: 'expense', isActive: '1' },
];

describe('purchaseAccountOptions', () => {
  it('lists expense accounts only when there are no asset categories', () => {
    expect(purchaseAccountOptions(chart, []).map((a) => a.code)).toEqual(['6800', '6950']);
  });
  it('adds each category cost account, marked as a fixed asset, and never accumulated depreciation or cash', () => {
    expect(purchaseAccountOptions(chart, ['1500'])).toEqual([
      { code: '1500', name: 'Furniture and equipment (fixed asset)' },
      { code: '6800', name: 'General Expense' },
      { code: '6950', name: 'Depreciation' },
    ]);
  });
  it('leaves out an inactive cost account', () => {
    expect(purchaseAccountOptions([...chart.slice(0, 1), { ...chart[1]!, isActive: '0' }, ...chart.slice(2)], ['1500']).map((a) => a.code)).toEqual(['6800', '6950']);
  });
});
