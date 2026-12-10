import { describe, expect, it } from 'vitest';
import { unitCostSourceLabel } from '../../../apps/web/src/lib/stock-cost-label';

/** Stock Levels names where each unit cost comes from, by the company's costing method. */
describe('unitCostSourceLabel', () => {
  it('says FIFO lots under FIFO, not last purchase', () => expect(unitCostSourceLabel('fifo')).toBe('FIFO lots'));
  it('says average under weighted average', () => expect(unitCostSourceLabel('average')).toBe('average'));
  it('says last purchase under last cost', () => expect(unitCostSourceLabel('last')).toBe('last purchase'));
});
