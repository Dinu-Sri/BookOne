/** Exact money and quantities (guide §4.1). No floating point anywhere in this package (CI-11). */
import { ValidationError } from './errors';

const parse = (text: string, decimals: number, what: string): bigint => {
  const m = typeof text === 'string' ? /^(-?)(\d{1,14})(?:\.(\d+))?$/.exec(text) : null;
  if (!m || (m[3] ?? '').length > decimals) throw new ValidationError(`${what} "${String(text)}" is not an exact amount with at most ${decimals} decimals.`);
  const value = BigInt(m[2]! + (m[3] ?? '').padEnd(decimals, '0'));
  return m[1] ? -value : value;
};

export const toCents = (text: string): bigint => parse(text, 2, 'Amount');
/** Ten-thousandths of a unit. */
export const toQuantity = (text: string): bigint => parse(text, 4, 'Quantity');

export function fromCents(cents: bigint): string {
  const digits = (cents < 0n ? -cents : cents).toString().padStart(3, '0');
  return `${cents < 0n ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
