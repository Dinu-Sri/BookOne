import { describe, expect, it } from 'vitest';
import {
  LOYALTY_DEFAULTS as S,
  buildSalesInvoicePosting,
  buildSalesReturnPosting,
  checkRedeem,
  clawbackPointsFor,
  consumeFifo,
  deferredValueFor,
  earnBaseFor,
  expiringLots,
  expiryDateFor,
  loyaltyPosting,
  pointsFor,
  vatWithPoints,
  type PointsLot,
} from '../src';

/** Loyalty points (docs/LOYALTY_POINTS_DESIGN.md, golden GC-011 rule SM-04). */
describe('earning', () => {
  it('earns floor(base / 100) points: the four golden counts from their bill totals', () => {
    expect(pointsFor(4672.8, S)).toBe(46); // E03b B-0001
    expect(pointsFor(410_520, S)).toBe(4105); // E04b Z-2604
    expect(pointsFor(416_660, S)).toBe(4166); // E13b Z-2605
    expect(pointsFor(112_970, S)).toBe(1129); // E17b Z-2606
  });

  it('counts whole units exactly and loses the rest', () => {
    expect(pointsFor(4600, S)).toBe(46);
    expect(pointsFor(99.99, S)).toBe(0);
    expect(pointsFor(0, S)).toBe(0);
    expect(pointsFor(-50, S)).toBe(0);
    expect(pointsFor(1000, { earnUnit: 250, pointsPerUnit: 3 })).toBe(12);
  });

  it('earns on the total with VAT by default, or on the net, with exempt goods and points-paid part as set', () => {
    const sale = { totalInclVat: 1534, netExclVat: 1300, exemptAmount: 0, pointsPaid: 500 };
    expect(earnBaseFor(sale, S)).toBe(1034);
    expect(earnBaseFor(sale, { ...S, earnOnPointsPaid: true })).toBe(1534);
    expect(earnBaseFor(sale, { ...S, earnBase: 'net_excl_vat', earnOnPointsPaid: true })).toBe(1300);
    // Net base, points-paid share off the net: 1,300 - 500 x 1,300 / 1,534.
    expect(earnBaseFor(sale, { ...S, earnBase: 'net_excl_vat' })).toBe(876.27);
    expect(earnBaseFor({ totalInclVat: 1000, netExclVat: 900, exemptAmount: 300 }, { ...S, earnOnExempt: false })).toBe(700);
  });
});

describe('value set aside', () => {
  it('face value: points x point value (golden, B-0001 46.00)', () => {
    expect(deferredValueFor(46, 4492.8, S)).toBe(46);
    expect(deferredValueFor(46, 4492.8, { ...S, pointValue: 0.5 })).toBe(23);
  });

  it('relative stand-alone price (SLFRS 15): B-0001 45.53', () => {
    expect(deferredValueFor(46, 4492.8, { ...S, allocation: 'relative_ssp' })).toBe(45.53);
  });

  it('relative price with a breakage estimate sets aside less', () => {
    const v = deferredValueFor(46, 4492.8, { ...S, allocation: 'relative_ssp', breakageRateBp: 2000 });
    expect(v).toBeLessThan(45.53);
    expect(v).toBe(36.5);
  });

  it('nothing for no points', () => {
    expect(deferredValueFor(0, 1000, S)).toBe(0);
  });
});

describe('paying with points', () => {
  it('pays points x value when the customer has them and the bill is big enough', () => {
    expect(checkRedeem({ points: 500, balance: 4151, billTotal: 1534 }, S)).toEqual({ ok: true, value: 500 });
  });

  it('says what to do when the points are more than the balance', () => {
    const r = checkRedeem({ points: 400, balance: 320, billTotal: 1000 }, S);
    expect(r).toEqual({ ok: false, error: 'This customer has 320 points (LKR 320.00). Points can pay up to LKR 320.00. Nothing is posted.' });
  });

  it('refuses more than the bill, fewer than the minimum, a balance not above zero and part points', () => {
    expect(checkRedeem({ points: 600, balance: 1000, billTotal: 534 }, S)).toMatchObject({ ok: false, error: expect.stringMatching(/up to the bill, LKR 534\.00 \(534 points\)/) });
    expect(checkRedeem({ points: 50, balance: 1000, billTotal: 534 }, { ...S, minRedeemPoints: 100 })).toMatchObject({ ok: false, error: expect.stringMatching(/from 100 points/) });
    expect(checkRedeem({ points: 5, balance: -2, billTotal: 534 }, S)).toMatchObject({ ok: false, error: expect.stringMatching(/-2 points/) });
    expect(checkRedeem({ points: 2.5, balance: 10, billTotal: 534 }, S)).toMatchObject({ ok: false });
  });
});

const lot = (id: string, points: number, value: number, entryDate: string, used = 0, usedValue = used): PointsLot => ({
  id,
  points,
  value,
  usedPoints: used,
  usedValue,
  entryDate,
  expiresOn: expiryDateFor(entryDate, 12),
});

describe('first in, first out', () => {
  it('uses the oldest points first', () => {
    const r = consumeFifo([lot('b', 4105, 4105, '2026-04-30'), lot('a', 46, 46, '2026-04-05')], 500);
    expect(r).toEqual({ consumptions: [{ lotId: 'a', points: 46, value: 46 }, { lotId: 'b', points: 454, value: 454 }], uncovered: 0, value: 500 });
  });

  it('takes value at what the lot carried; the last points take what is left', () => {
    // 46 points carried 45.53 (relative price): 23 points take 22.77, the last 23 take 22.76.
    const first = consumeFifo([lot('a', 46, 45.53, '2026-04-05')], 23);
    expect(first.value).toBe(22.77);
    const rest = consumeFifo([lot('a', 46, 45.53, '2026-04-05', 23, 22.77)], 23);
    expect(rest.value).toBe(22.76);
  });

  it('reports points not covered', () => {
    expect(consumeFifo([lot('a', 10, 10, '2026-04-05', 8)], 5)).toMatchObject({ uncovered: 3, value: 2 });
  });
});

describe('expiry', () => {
  it('expires the same day months later, or the month end', () => {
    expect(expiryDateFor('2026-04-05', 12)).toBe('2027-04-05');
    expect(expiryDateFor('2026-01-31', 1)).toBe('2026-02-28');
    expect(expiryDateFor('2026-04-05', null)).toBeNull();
  });

  it('releases the points left on lots due on or before the date', () => {
    const lots = [lot('a', 46, 46, '2026-04-05', 6), lot('b', 30, 30, '2026-05-01'), { ...lot('c', 5, 5, '2026-01-01'), expiresOn: null }];
    expect(expiringLots(lots, '2027-04-04')).toEqual([]);
    expect(expiringLots(lots, '2027-04-05')).toEqual([{ lotId: 'a', points: 40, value: 40 }]);
  });
});

describe('returns', () => {
  it('takes back the points the returned part earned: one soap from B-0001, 46 to 44', () => {
    expect(clawbackPointsFor({ earnedPoints: 46, remainingBase: 4672.8 - 188.8, alreadyTakenBack: 0 }, S)).toBe(2);
    expect(clawbackPointsFor({ earnedPoints: 46, remainingBase: 4672.8 - 188.8, alreadyTakenBack: 2 }, S)).toBe(0);
    expect(clawbackPointsFor({ earnedPoints: 46, remainingBase: 0, alreadyTakenBack: 2 }, S)).toBe(44);
  });
});

describe('what it posts', () => {
  it('earning moves revenue into the liability; taking back and expiry move it back (E03b, design section 4)', () => {
    expect(loyaltyPosting('earn', 46, S, 'Points')).toEqual([
      { accountCode: '4070', side: 'debit', amount: 46, memo: 'Points' },
      { accountCode: '2430', side: 'credit', amount: 46, memo: 'Points' },
    ]);
    expect(loyaltyPosting('expire', -46, S, 'Expired')).toEqual([
      { accountCode: '2430', side: 'debit', amount: 46, memo: 'Expired' },
      { accountCode: '4070', side: 'credit', amount: 46, memo: 'Expired' },
    ]);
    expect(loyaltyPosting('return_clawback', -2, S, 'Back')[0]).toMatchObject({ accountCode: '2430', side: 'debit', amount: 2 });
    expect(loyaltyPosting('adjust', 5, S, 'Fix')[0]).toMatchObject({ accountCode: '4070', side: 'debit' });
    expect(loyaltyPosting('adjust', -5, S, 'Fix')[0]).toMatchObject({ accountCode: '2430', side: 'debit' });
  });

  const biscuits = { description: 'Biscuits', quantity: 5, unitPrice: 260, unitCost: 0 };

  it('E11: 500 points and 1,034.00 cash pay 1,300.00 + VAT 234.00', () => {
    const r = buildSalesInvoicePosting({
      lines: [biscuits],
      vatRatePercent: 18,
      cashSplit: [{ accountCode: '1000', amount: 1034 }],
      pointsTender: { amount: 500 },
    });
    expect(r.lines).toEqual([
      { accountCode: '1000', side: 'debit', amount: 1034, memo: 'Sales invoice' },
      { accountCode: '2430', side: 'debit', amount: 500, memo: 'Sales invoice: loyalty points' },
      { accountCode: '4000', side: 'credit', amount: 1300, memo: 'Sales invoice' },
      { accountCode: '2200', side: 'credit', amount: 234, memo: 'Output VAT 18%' },
    ]);
  });

  it('points with one other tender use the control account for the rest; points can pay the whole bill', () => {
    const rest = buildSalesInvoicePosting({ lines: [biscuits], vatRatePercent: 18, settledCashAccountCode: '1000', pointsTender: { amount: 500 } });
    expect(rest.lines[0]).toEqual({ accountCode: '1000', side: 'debit', amount: 1034, memo: 'Sales invoice' });
    const all = buildSalesInvoicePosting({ lines: [biscuits], vatRatePercent: 18, settledCashAccountCode: '1000', pointsTender: { amount: 1534 } });
    expect(all.lines.filter((l) => l.accountCode === '1000')).toEqual([]);
  });

  it('points carried below what they pay: the difference reduces revenue through 4070', () => {
    const r = buildSalesInvoicePosting({ lines: [biscuits], vatRatePercent: 18, settledCashAccountCode: '1000', pointsTender: { amount: 46, carryingValue: 45.53 } });
    expect(r.lines).toContainEqual({ accountCode: '2430', side: 'debit', amount: 45.53, memo: 'Sales invoice: loyalty points' });
    expect(r.lines).toContainEqual({ accountCode: '4070', side: 'debit', amount: 0.47, memo: 'Sales invoice: loyalty points above their carried value' });
  });

  it('VAT on the cash part only (setting): 1,034.00 cash carries 157.73 VAT; the rest stays in revenue', () => {
    expect(vatWithPoints({ grandTotal: 1534, vatTotal: 234, vatRatePercent: 18, pointsPaid: 500 }, 'cash_only')).toBe(157.73);
    expect(vatWithPoints({ grandTotal: 1534, vatTotal: 234, vatRatePercent: 18, pointsPaid: 500 }, 'full_price')).toBe(234);
    const r = buildSalesInvoicePosting({
      lines: [biscuits],
      vatRatePercent: 18,
      settledCashAccountCode: '1000',
      pointsTender: { amount: 500, vatOnPoints: 'cash_only' },
    });
    expect(r.vatTotal).toBe(157.73);
    expect(r.lines).toContainEqual({ accountCode: '4000', side: 'credit', amount: 1376.27, memo: 'Sales invoice' });
  });

  it('refuses points over the bill and payments that do not add up', () => {
    expect(() => buildSalesInvoicePosting({ lines: [biscuits], vatRatePercent: 18, pointsTender: { amount: 2000 } })).toThrow(/cannot pay more than the bill/);
    expect(() =>
      buildSalesInvoicePosting({ lines: [biscuits], vatRatePercent: 18, cashSplit: [{ accountCode: '1000', amount: 1000 }], pointsTender: { amount: 500 } }),
    ).toThrow(/do not add up/);
  });

  it('a full return of B-0101 gives the 500 points back first and refunds 1,034.00 cash', () => {
    const r = buildSalesReturnPosting({ lines: [biscuits], vatRatePercent: 18, refundCashAccountCode: '1000', pointsRefund: { amount: 500 } });
    expect(r.lines).toEqual([
      { accountCode: '4100', side: 'debit', amount: 1300, memo: 'Sales return' },
      { accountCode: '2200', side: 'debit', amount: 234, memo: 'Output VAT reverse 18%' },
      { accountCode: '1000', side: 'credit', amount: 1034, memo: 'Sales return' },
      { accountCode: '2430', side: 'credit', amount: 500, memo: 'Sales return: loyalty points' },
    ]);
  });

  it('a return without points is unchanged', () => {
    const r = buildSalesReturnPosting({ lines: [biscuits], vatRatePercent: 18, refundCashAccountCode: '1000' });
    expect(r.lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['4100', 'debit', 1300],
      ['2200', 'debit', 234],
      ['1000', 'credit', 1534],
    ]);
  });
});
