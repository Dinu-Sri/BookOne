import { describe, expect, it } from 'vitest';
import { openingStockDate } from '../../../apps/web/src/lib/opening-stock-date';

/** The date of opening stock on a new product: a past day or today, never a day that does not exist. */
describe('openingStockDate', () => {
  const noon = new Date('2026-12-24T06:30:00Z');
  it('keeps a past date', () => expect(openingStockDate('2026-04-01', noon)).toBe('2026-04-01'));
  it('is today when no date is given', () => {
    expect(openingStockDate(undefined, noon)).toBe('2026-12-24');
    expect(openingStockDate('', noon)).toBe('2026-12-24');
  });
  it('is the day in Sri Lanka, also after midnight there', () => {
    expect(openingStockDate('', new Date('2026-12-24T20:00:00Z'))).toBe('2026-12-25');
    expect(openingStockDate('2026-12-25', new Date('2026-12-24T20:00:00Z'))).toBe('2026-12-25');
  });
  it('refuses a future date', () => expect(() => openingStockDate('2026-12-25', noon)).toThrow('Opening stock date cannot be in the future.'));
  it('refuses a day that does not exist', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '01/04/2026', 'soon']) expect(() => openingStockDate(bad, noon)).toThrow('Choose a valid opening stock date.');
  });
});
