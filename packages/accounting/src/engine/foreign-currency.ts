/**
 * Invoices and bills in another currency (docs/FOREIGN_CURRENCY_DESIGN.md, LKAS 21). The books stay in LKR. Amounts are whole
 * cents of their currency; a rate is LKR for one unit, as text with up to 6 decimals, so nothing passes through floating point.
 */
export const FOREIGN_CURRENCIES = ['USD', 'EUR', 'GBP', 'AUD', 'SGD', 'INR', 'CNY', 'AED', 'CAD', 'NZD', 'CHF', 'HKD', 'MYR', 'THB', 'SAR', 'QAR'] as const;
export type ForeignCurrency = (typeof FOREIGN_CURRENCIES)[number];

const SCALE = 1_000_000n;
const RATE = /^\d{1,8}(\.\d{1,6})?$/;

export function rateProblem(rate: string): string | null {
  return RATE.test(rate.trim()) && parseRate(rate) > 0n ? null : 'Enter the rate: LKR for one unit, up to 6 decimals.';
}

/** The rate in millionths. */
export function parseRate(rate: string): bigint {
  const text = rate.trim();
  if (!RATE.test(text)) throw new Error('Enter the rate: LKR for one unit, up to 6 decimals.');
  const [whole, part = ''] = text.split('.') as [string, string?];
  return BigInt(whole) * SCALE + BigInt(part.padEnd(6, '0'));
}

/** a x b / c, to the nearest whole number, half away from zero. */
function mulDiv(a: bigint, b: bigint, c: bigint): number {
  const product = a * b;
  const negative = product < 0n !== c < 0n;
  const [p, d] = [product < 0n ? -product : product, c < 0n ? -c : c];
  const value = Number((p * 2n + d) / (d * 2n));
  return negative ? -value : value;
}

export function toLkr(foreign: number, rate: string): number {
  return mulDiv(BigInt(foreign), parseRate(rate), SCALE);
}

/** What the invoice stands at and still owes, in both currencies. */
export type ForeignBalance = { foreign: number; carrying: number };

/** The part of the LKR balance this payment clears. The payment of all that is left clears every cent. */
export function clearedBy(open: ForeignBalance, foreign: number): number {
  if (!Number.isSafeInteger(foreign) || foreign <= 0) throw new Error('Enter the amount paid.');
  if (foreign > open.foreign) throw new Error('The payment is more than what is open.');
  return foreign === open.foreign ? open.carrying : mulDiv(BigInt(open.carrying), BigInt(foreign), BigInt(open.foreign));
}

export type ForeignSide = 'receivable' | 'payable';
export type ForeignSettlement = { cash: number; cleared: number; /** Positive is a gain. */ gain: number };

/** `cash` is what the bank really moved, when it is known; else the foreign amount at the rate of the day. */
export function settleForeign(side: ForeignSide, open: ForeignBalance, input: { foreign: number; rate: string; cash?: number }): ForeignSettlement {
  const cleared = clearedBy(open, input.foreign);
  const cash = input.cash ?? toLkr(input.foreign, input.rate);
  if (!Number.isSafeInteger(cash) || cash <= 0) throw new Error('Enter what the bank moved in LKR.');
  return { cash, cleared, gain: side === 'receivable' ? cash - cleared : cleared - cash };
}

/** The unrealised gain (or loss, negative) of one open document at the closing rate. */
export function revaluationGain(side: ForeignSide, open: ForeignBalance, closingRate: string): number {
  const difference = toLkr(open.foreign, closingRate) - open.carrying;
  return side === 'receivable' ? difference : difference === 0 ? 0 : -difference;
}
