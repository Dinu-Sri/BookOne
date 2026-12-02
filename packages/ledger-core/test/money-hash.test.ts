import { describe, expect, it } from 'vitest';
import { canonicalJson, requestHash } from '../src/hash';
import { fromCents, toCents, toQuantity } from '../src/money';

describe('exact money', () => {
  it('reads and writes amounts without floating point', () => {
    expect(toCents('0.1') + toCents('0.2')).toBe(30n);
    expect(toCents('12345678901234.56')).toBe(1234567890123456n);
    expect(fromCents(5n)).toBe('0.05');
    expect(fromCents(-123456n)).toBe('-1234.56');
    expect(toQuantity('-1.5')).toBe(-15000n);
  });
  it.each(['1.005', '1,000', '', ' 1', '1e3', 'NaN', '.5', '123456789012345'])('refuses %j', (text) => {
    expect(() => toCents(text)).toThrow(/not an exact amount/);
  });
});

describe('request hash', () => {
  it('ignores key order and empty optional fields, and sees every other change', () => {
    expect(canonicalJson({ b: 1n, a: [{ y: 'x', x: undefined }] })).toBe('{"a":[{"y":"x"}],"b":"1"}');
    expect(requestHash({ a: 1, b: null })).toBe(requestHash({ b: undefined, a: 1 }));
    expect(requestHash({ a: ['1', '2'] })).not.toBe(requestHash({ a: ['2', '1'] }));
  });
});
