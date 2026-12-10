import { describe, expect, it } from 'vitest';
import { stockLevelValue } from '../../../apps/web/src/lib/stock-level-value';

describe('Stock Levels value follows the costing method', () => {
  it('FIFO values each place by its own lots, not the product average', () => {
    // Staging case: 3 good units at 100 in one place, 1 written-down unit at 40 in quarantine.
    expect(stockLevelValue({ method: 'fifo', qty: 3, masterCost: 95.71, lotQty: 3, lotValue: 300 })).toEqual({
      unitCost: 100,
      value: 300,
    });
    expect(stockLevelValue({ method: 'fifo', qty: 1, masterCost: 95.71, lotQty: 1, lotValue: 40 })).toEqual({
      unitCost: 40,
      value: 40,
    });
  });

  it('FIFO stock with no lots left at that place uses the product cost for the part without lots', () => {
    expect(stockLevelValue({ method: 'fifo', qty: 5, masterCost: 10, lotQty: 2, lotValue: 30 })).toEqual({
      unitCost: 12,
      value: 60,
    });
    expect(stockLevelValue({ method: 'fifo', qty: 4, masterCost: 10, lotQty: 0, lotValue: 0 })).toEqual({
      unitCost: 10,
      value: 40,
    });
  });

  it('weighted average and last cost keep quantity times the product cost', () => {
    expect(stockLevelValue({ method: 'average', qty: 3, masterCost: 95.71, lotQty: 3, lotValue: 300 })).toEqual({
      unitCost: 95.71,
      value: 287.13,
    });
    expect(stockLevelValue({ method: 'last', qty: 2, masterCost: 50, lotQty: 2, lotValue: 80 })).toEqual({
      unitCost: 50,
      value: 100,
    });
  });

  it('no stock means no value', () => {
    expect(stockLevelValue({ method: 'fifo', qty: 0, masterCost: 10, lotQty: 0, lotValue: 0 })).toEqual({
      unitCost: 10,
      value: 0,
    });
  });
});
