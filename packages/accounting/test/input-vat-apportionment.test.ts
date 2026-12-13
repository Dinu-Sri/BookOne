import { describe, expect, it } from 'vitest';
import {
  apportionInputVat,
  applyInputVatApportionment,
  ratioForPosting,
  spreadBlocked,
  trueUpInputVat,
} from '../src/engine/input-vat-apportionment';
import type { PostingLine } from '../src/engine/document-posting';

/** Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md sections 3 and 4; golden GC-011 E05a, E05b, E14, E18 and GC-012 E06a, E06b). */

const sum = (lines: PostingLine[], side: 'debit' | 'credit') => Math.round(lines.filter((l) => l.side === side).reduce((s, l) => s + l.amount, 0) * 100);

describe('apportionInputVat: half up to the cent, the fraction never rounded', () => {
  it('GC-011 April rent: 36,000 × 85,000.00 / 399,892.80 claims 7,652.05', () => {
    expect(apportionInputVat({ vatCents: 3_600_000n, use: 'common', num: 8_500_000n, den: 39_989_280n })).toEqual({ claimable: 765_205n, blocked: 2_834_795n });
  });
  it('GC-011 refrigeration 9,000, May rent and June rent', () => {
    expect(apportionInputVat({ vatCents: 900_000n, use: 'common', num: 8_500_000n, den: 39_989_280n }).claimable).toBe(191_301n);
    expect(apportionInputVat({ vatCents: 3_600_000n, use: 'common', num: 9_330_000n, den: 40_140_000n }).claimable).toBe(836_771n);
    expect(apportionInputVat({ vatCents: 3_600_000n, use: 'common', num: 2_900_000n, den: 10_775_000n }).claimable).toBe(968_910n);
  });
  it('GC-012 at a fixed 40 %: advertising 54,000 and rent 27,000', () => {
    expect(apportionInputVat({ vatCents: 5_400_000n, use: 'common', num: 4_000n, den: 10_000n }).claimable).toBe(2_160_000n);
    expect(apportionInputVat({ vatCents: 2_700_000n, use: 'common', num: 4_000n, den: 10_000n }).claimable).toBe(1_080_000n);
  });
  it('rounds exactly half a cent up', () => {
    expect(apportionInputVat({ vatCents: 1n, use: 'common', num: 1n, den: 2n })).toEqual({ claimable: 1n, blocked: 0n });
    expect(apportionInputVat({ vatCents: 3n, use: 'common', num: 1n, den: 2n })).toEqual({ claimable: 2n, blocked: 1n });
  });
  it('taxable claims all and exempt claims nothing', () => {
    expect(apportionInputVat({ vatCents: 3_600_000n, use: 'taxable' })).toEqual({ claimable: 3_600_000n, blocked: 0n });
    expect(apportionInputVat({ vatCents: 3_600_000n, use: 'exempt' })).toEqual({ claimable: 0n, blocked: 3_600_000n });
  });
  it('refuses a ratio that is not a share', () => {
    expect(() => apportionInputVat({ vatCents: 100n, use: 'common', num: 1n, den: 0n })).toThrow();
    expect(() => apportionInputVat({ vatCents: 100n, use: 'common', num: 3n, den: 2n })).toThrow();
    expect(() => apportionInputVat({ vatCents: 100n, use: 'common', num: -1n, den: 2n })).toThrow();
  });
});

describe('ratioForPosting', () => {
  it("month to date uses the month's supplies so far", () => {
    expect(ratioForPosting({ method: 'month_to_date', monthTaxableCents: 8_500_000n, monthTotalCents: 39_989_280n, provisionalBp: null })).toEqual({ num: 8_500_000n, den: 39_989_280n, basis: 'month_to_date' });
  });
  it('fixed uses the provisional ratio in basis points', () => {
    expect(ratioForPosting({ method: 'fixed', monthTaxableCents: 1n, monthTotalCents: 2n, provisionalBp: 4_000 })).toEqual({ num: 4_000n, den: 10_000n, basis: 'fixed' });
  });
  it('a month with no supplies falls back to the provisional ratio, or refuses', () => {
    expect(ratioForPosting({ method: 'month_to_date', monthTaxableCents: 0n, monthTotalCents: 0n, provisionalBp: 2_500 })).toEqual({ num: 2_500n, den: 10_000n, basis: 'fallback_fixed' });
    expect(() => ratioForPosting({ method: 'month_to_date', monthTaxableCents: 0n, monthTotalCents: 0n, provisionalBp: null })).toThrow(/no sales this month/);
    expect(() => ratioForPosting({ method: 'fixed', monthTaxableCents: 0n, monthTotalCents: 0n, provisionalBp: null })).toThrow(/provisional ratio/);
  });
});

describe('spreadBlocked', () => {
  it('splits by net, half up, the last line takes the cents', () => {
    expect(spreadBlocked([10_000n, 20_000n], 100n)).toEqual([33n, 67n]);
    expect(spreadBlocked([1n, 1n, 1n], 100n)).toEqual([33n, 33n, 34n]);
    expect(spreadBlocked([20_000_000n], 2_834_795n)).toEqual([2_834_795n]);
  });
});

describe('applyInputVatApportionment: the posted lines', () => {
  it('GC-011 April rent: Dr 6100 228,347.95, Dr 2300 7,652.05, Cr 1100 236,000.00', () => {
    const lines: PostingLine[] = [
      { accountCode: '6100', side: 'debit', amount: 200_000, memo: 'CPUR-0003' },
      { accountCode: '2300', side: 'debit', amount: 36_000, memo: 'Input VAT 18%' },
      { accountCode: '1100', side: 'credit', amount: 236_000, memo: 'CPUR-0003' },
    ];
    const out = applyInputVatApportionment(lines, { vatAccountCode: '2300', claimableCents: 765_205n, blockedCents: 2_834_795n });
    expect(out.find((l) => l.accountCode === '6100')!.amount).toBe(228_347.95);
    expect(out.find((l) => l.accountCode === '2300')!.amount).toBe(7_652.05);
    expect(out.find((l) => l.accountCode === '1100')!.amount).toBe(236_000);
    expect(sum(out, 'debit')).toBe(sum(out, 'credit'));
  });
  it('exempt: no VAT line, the cost carries it all', () => {
    const out = applyInputVatApportionment(
      [
        { accountCode: '6800', side: 'debit', amount: 50_000, memo: 'x' },
        { accountCode: '2300', side: 'debit', amount: 9_000, memo: 'VAT' },
        { accountCode: '2100', side: 'credit', amount: 59_000, memo: 'x' },
      ],
      { vatAccountCode: '2300', claimableCents: 0n, blockedCents: 900_000n },
    );
    expect(out.some((l) => l.accountCode === '2300')).toBe(false);
    expect(out.find((l) => l.accountCode === '6800')!.amount).toBe(59_000);
  });
  it('a separate irrecoverable VAT account takes the blocked VAT as one line', () => {
    const out = applyInputVatApportionment(
      [
        { accountCode: '6000', side: 'debit', amount: 300_000, memo: 'x' },
        { accountCode: '2300', side: 'debit', amount: 54_000, memo: 'VAT' },
        { accountCode: '1100', side: 'credit', amount: 354_000, memo: 'x' },
      ],
      { vatAccountCode: '2300', claimableCents: 2_160_000n, blockedCents: 3_240_000n, blockedAccountCode: '6975' },
    );
    expect(out.find((l) => l.accountCode === '6000')!.amount).toBe(300_000);
    expect(out.find((l) => l.accountCode === '6975')!.amount).toBe(32_400);
    expect(out.find((l) => l.accountCode === '2300')!.amount).toBe(21_600);
  });
  it('spreads over two cost lines and keeps the entry balanced', () => {
    const out = applyInputVatApportionment(
      [
        { accountCode: '6100', side: 'debit', amount: 100, memo: 'a' },
        { accountCode: '6800', side: 'debit', amount: 200, memo: 'b' },
        { accountCode: '2300', side: 'debit', amount: 54, memo: 'VAT' },
        { accountCode: '1100', side: 'credit', amount: 354, memo: 'c' },
      ],
      { vatAccountCode: '2300', claimableCents: 5_300n, blockedCents: 100n },
    );
    expect(out.find((l) => l.accountCode === '6100')!.amount).toBe(100.33);
    expect(out.find((l) => l.accountCode === '6800')!.amount).toBe(200.67);
    expect(sum(out, 'debit')).toBe(sum(out, 'credit'));
  });
  it('a purchase return takes the claimed share back from input VAT and the rest from the cost', () => {
    const out = applyInputVatApportionment(
      [
        { accountCode: '2100', side: 'debit', amount: 118, memo: 'r' },
        { accountCode: '6100', side: 'credit', amount: 100, memo: 'r' },
        { accountCode: '2300', side: 'credit', amount: 18, memo: 'VAT' },
      ],
      { vatAccountCode: '2300', claimableCents: 720n, blockedCents: 1_080n },
    );
    expect(out).toEqual([
      { accountCode: '2100', side: 'debit', amount: 118, memo: 'r' },
      { accountCode: '6100', side: 'credit', amount: 110.8, memo: 'r' },
      { accountCode: '2300', side: 'credit', amount: 7.2, memo: 'VAT' },
    ]);
  });
  it('refuses when claimable and blocked are not the VAT on the entry', () => {
    expect(() =>
      applyInputVatApportionment(
        [
          { accountCode: '6100', side: 'debit', amount: 100, memo: 'a' },
          { accountCode: '2300', side: 'debit', amount: 18, memo: 'VAT' },
          { accountCode: '1100', side: 'credit', amount: 118, memo: 'c' },
        ],
        { vatAccountCode: '2300', claimableCents: 1_000n, blockedCents: 1_000n },
      ),
    ).toThrow();
  });
});

describe('trueUpInputVat', () => {
  it('entitlement above what was claimed: claim more', () => {
    // Year: common VAT 100,000; claimed 30,000; actual ratio 40 %.
    expect(trueUpInputVat({ commonVatCents: 10_000_000n, claimedCents: 3_000_000n, taxableCents: 40n, totalCents: 100n })).toEqual({ entitlement: 4_000_000n, adjustment: 1_000_000n });
  });
  it('entitlement below what was claimed: give some back', () => {
    expect(trueUpInputVat({ commonVatCents: 10_000_000n, claimedCents: 5_000_000n, taxableCents: 40n, totalCents: 100n })).toEqual({ entitlement: 4_000_000n, adjustment: -1_000_000n });
  });
  it('a year with no supplies cannot be trued up', () => {
    expect(() => trueUpInputVat({ commonVatCents: 1n, claimedCents: 0n, taxableCents: 0n, totalCents: 0n })).toThrow();
  });
});
