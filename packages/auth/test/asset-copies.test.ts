import { describe, expect, it } from 'vitest';
import { splitAmount } from '../../../apps/web/src/lib/assets';

/** N separate assets from one total: each gets an even share, to the cent, and the shares add back to the total. */
describe('splitAmount', () => {
  it('splits evenly when it can', () => expect(splitAmount(150000, 10)).toEqual(Array(10).fill(15000)));
  it('puts the odd cents on the first ones', () => expect(splitAmount(100, 3)).toEqual([33.34, 33.33, 33.33]));
  it('always adds back to the total', () => {
    for (const [t, n] of [[0.05, 3], [999.99, 7], [1234567.89, 13]] as const) {
      expect(Math.round(splitAmount(t, n).reduce((s, x) => s + x, 0) * 100)).toBe(Math.round(t * 100));
    }
  });
  it('keeps one share for one asset', () => expect(splitAmount(42.5, 1)).toEqual([42.5]));
});
