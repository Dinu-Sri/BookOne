/**
 * Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 3; VAT Act No. 14 of 2002, section 22).
 *
 * A company that makes both taxable and exempt supplies claims VAT on a cost used only for taxable supplies in full, on a cost
 * used only for exempt supplies not at all (it becomes part of the cost), and on a common cost by the share of taxable supplies.
 * All amounts are integer cents (bigint); the ratio is a fraction and is never rounded. Results are half up to the cent.
 */
import type { PostingLine } from './document-posting';

export type InputVatUse = 'taxable' | 'exempt' | 'common';
export type RatioMethod = 'month_to_date' | 'fixed';
export type RatioBasis = 'month_to_date' | 'fixed' | 'fallback_fixed' | 'de_minimis' | 'source_document' | 'none';

export const NO_RATIO_MESSAGE =
  'VAT on shared costs needs a ratio, and there are no sales this month. Set a provisional ratio in VAT settings. Nothing is posted.';
export const NO_PROVISIONAL_RATIO_MESSAGE = 'VAT on shared costs uses a fixed provisional ratio, and none is set. Set it in VAT settings. Nothing is posted.';

/** ⌊(2·a·b + c) / (2·c)⌋: a·b/c half up, for a, b ≥ 0 and c > 0. */
function mulDivHalfUp(a: bigint, b: bigint, c: bigint): bigint {
  return (2n * a * b + c) / (2n * c);
}

function assertShare(num: bigint, den: bigint) {
  if (den <= 0n || num < 0n || num > den) throw new Error('The ratio of taxable supplies must be between 0 and 1.');
}

export function apportionInputVat(input: { vatCents: bigint; use: InputVatUse; num?: bigint; den?: bigint }): { claimable: bigint; blocked: bigint } {
  const vat = input.vatCents;
  if (vat < 0n) throw new Error('VAT cannot be negative.');
  if (input.use === 'taxable') return { claimable: vat, blocked: 0n };
  if (input.use === 'exempt') return { claimable: 0n, blocked: vat };
  const num = input.num ?? -1n;
  const den = input.den ?? 0n;
  assertShare(num, den);
  const claimable = mulDivHalfUp(vat, num, den);
  return { claimable, blocked: vat - claimable };
}

/**
 * The fraction a common cost is claimed at when it is posted. `month_to_date`: the month's supplies dated up to the document;
 * `fixed`: the provisional ratio in basis points. A month with no supplies falls back to the provisional ratio; with none set,
 * nothing is posted.
 */
export function ratioForPosting(input: {
  method: RatioMethod;
  monthTaxableCents: bigint;
  monthTotalCents: bigint;
  provisionalBp: number | null;
}): { num: bigint; den: bigint; basis: RatioBasis } {
  const fixed = (basis: RatioBasis) => {
    const bp = input.provisionalBp;
    if (bp == null || !Number.isInteger(bp) || bp < 0 || bp > 10_000) throw new Error(input.method === 'fixed' ? NO_PROVISIONAL_RATIO_MESSAGE : NO_RATIO_MESSAGE);
    return { num: BigInt(bp), den: 10_000n, basis };
  };
  if (input.method === 'fixed') return fixed('fixed');
  if (input.monthTotalCents <= 0n) return fixed('fallback_fixed');
  const num = input.monthTaxableCents < 0n ? 0n : input.monthTaxableCents;
  const den = input.monthTotalCents;
  assertShare(num > den ? den : num, den);
  return { num: num > den ? den : num, den, basis: 'month_to_date' };
}

/** Blocked VAT over the cost lines in proportion to their net, half up; the last line takes what is left so the parts add up. */
export function spreadBlocked(nets: readonly bigint[], blocked: bigint): bigint[] {
  if (nets.length === 0) throw new Error('There is no cost line to add the VAT to.');
  const total = nets.reduce((s, n) => s + (n > 0n ? n : 0n), 0n);
  const out: bigint[] = [];
  let given = 0n;
  nets.forEach((n, i) => {
    if (i === nets.length - 1) out.push(blocked - given);
    else {
      const part = total > 0n ? mulDivHalfUp(blocked, n > 0n ? n : 0n, total) : 0n;
      out.push(part);
      given += part;
    }
  });
  return out;
}

const toCents = (amount: number) => BigInt(Math.round(amount * 100));
const fromCents = (cents: bigint) => Number(cents) / 100;

/**
 * The posted lines of an apportioned purchase: the VAT line keeps only the claimable part (it is dropped at 0), and the blocked
 * part goes on the cost lines by their net, or as one line to a separate account when the company keeps it apart. The cost
 * lines are the other lines on the VAT line's side (debits on a bill, credits on a purchase return). The supplier or bank line
 * never changes: the supplier is owed the full amount.
 */
export function applyInputVatApportionment(
  lines: readonly PostingLine[],
  input: { vatAccountCode: string; claimableCents: bigint; blockedCents: bigint; blockedAccountCode?: string | null },
): PostingLine[] {
  const vatIndex = lines.findIndex((l) => l.accountCode === input.vatAccountCode);
  const vat = vatIndex >= 0 ? toCents(lines[vatIndex]!.amount) : 0n;
  if (input.claimableCents < 0n || input.blockedCents < 0n || input.claimableCents + input.blockedCents !== vat) {
    throw new Error('Claimed and not claimed VAT must add up to the VAT on the document.');
  }
  if (input.blockedCents === 0n) return [...lines];
  const out: PostingLine[] = lines.map((l) => ({ ...l }));
  if (input.blockedAccountCode) {
    out.push({ accountCode: input.blockedAccountCode, side: lines[vatIndex]!.side, amount: fromCents(input.blockedCents), memo: `${lines[vatIndex]!.memo} not claimable` });
  } else {
    const side = lines[vatIndex]!.side;
    const costIdx = out.map((l, i) => (i !== vatIndex && l.side === side ? i : -1)).filter((i) => i >= 0);
    const parts = spreadBlocked(costIdx.map((i) => toCents(out[i]!.amount)), input.blockedCents);
    costIdx.forEach((i, k) => {
      out[i] = { ...out[i]!, amount: fromCents(toCents(out[i]!.amount) + parts[k]!) };
    });
  }
  if (input.claimableCents === 0n) out.splice(vatIndex, 1);
  else out[vatIndex] = { ...out[vatIndex]!, amount: fromCents(input.claimableCents) };
  const debit = out.reduce((s, l) => s + (l.side === 'debit' ? toCents(l.amount) : 0n), 0n);
  const credit = out.reduce((s, l) => s + (l.side === 'credit' ? toCents(l.amount) : 0n), 0n);
  if (debit !== credit) throw new Error('The apportioned entry does not balance.');
  return out;
}

/** The net that belongs to the claimed VAT, for the VAT summary boxes: half-up(standard net × claimable / VAT). */
export function claimableNet(stdNetCents: bigint, claimable: bigint, vat: bigint): { claimable: bigint; blocked: bigint } {
  if (vat <= 0n) return { claimable: stdNetCents, blocked: 0n };
  const part = mulDivHalfUp(stdNetCents, claimable, vat);
  return { claimable: part, blocked: stdNetCents - part };
}

/** Year end: entitlement = common VAT × the year's taxable supplies / its total supplies, half up; adjustment = entitlement − claimed. */
export function trueUpInputVat(input: { commonVatCents: bigint; claimedCents: bigint; taxableCents: bigint; totalCents: bigint }): { entitlement: bigint; adjustment: bigint } {
  if (input.totalCents <= 0n) throw new Error('The year has no supplies, so there is no ratio to adjust to.');
  const taxable = input.taxableCents < 0n ? 0n : input.taxableCents > input.totalCents ? input.totalCents : input.taxableCents;
  const entitlement = mulDivHalfUp(input.commonVatCents, taxable, input.totalCents);
  return { entitlement, adjustment: entitlement - input.claimedCents };
}
