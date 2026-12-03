import { describe, expect, it } from 'vitest';
import { buildCashPurchasePosting, buildSalesInvoicePosting, buildStockAdjustmentPosting, buildVendorBillPosting, expectedPurchaseVat, inferCategory, onInventoryAccounts, vatOn } from '../src';

/** Faults the golden companies found (CoreGuard Step 9). */
describe('a category the company made itself', () => {
  it('is used, not replaced by a guess', () => {
    expect(inferCategory('Driver wages for May', 'Various', 'money_out', '5180')).toMatchObject({ accountCode: '5180', source: 'override' });
    expect(inferCategory('Hall hire', 'Various', 'money_in', '4070')).toMatchObject({ accountCode: '4070', source: 'override' });
  });
});

describe('cents', () => {
  it('a bill is posted at its own total when the lines do not round to it (found by property P06)', () => {
    const lines = buildVendorBillPosting({
      total: 100, expenseAccountCode: '6800', lineBuckets: [33.33, 33.33, 33.33].map((amount) => ({ amount, isInventory: false, expenseAccountCode: '6100' })),
    });
    expect(lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([['6100', 'debit', 100], ['2100', 'credit', 100]]);
  });
});

describe('VAT that ends on half a cent (found by property P01)', () => {
  it('is rounded up, whatever the computer makes of the decimals', () => {
    const vat = (lines: { accountCode: string; amount: number }[], code: string) => lines.find((l) => l.accountCode === code)?.amount;
    // 46.75 × 18 % is 8.415.
    expect(vat(buildCashPurchasePosting({ total: 46.75, expenseAccountCode: '6100', paymentAccountCode: '1000', vatRatePercent: 18 }), '2300')).toBe(8.42);
    expect(vat(buildVendorBillPosting({ total: 46.75, expenseAccountCode: '6100', vatRatePercent: 18 }), '2300')).toBe(8.42);
    const sale = buildSalesInvoicePosting({ lines: [{ description: 'x', quantity: 17, unitPrice: 2.75, unitCost: 0, productType: 'service' }], vatRatePercent: 18 });
    expect(sale.vatTotal).toBe(8.42);
    expect(expectedPurchaseVat({ net: 46.75, invoiceKind: 'tax_invoice', vatRegistered: true, ratePercent: 18 }).vatAmount).toBe(8.42);
  });
  it('is exact for every amount at the usual rates', () => {
    const wrong: string[] = [];
    for (const [rate, basis] of [[8, 800n], [12.5, 1250n], [15, 1500n], [18, 1800n], [18.75, 1875n]] as const) {
      for (let cents = 1; cents < 200_000; cents += 7) {
        const right = Number((BigInt(cents) * basis + 5000n) / 10000n) / 100;
        if (vatOn(cents / 100, rate) !== right) wrong.push(`${cents} at ${rate}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('stock bought goes to the inventory account of the product', () => {
  const line = (accountCode: string, side: 'debit' | 'credit', amount: number) => ({ accountCode, side, amount, memo: 'B' });
  const bill = [line('2150', 'debit', 50), line('5100', 'debit', 100), line('6100', 'debit', 10), line('2100', 'credit', 160)];

  it('one account, or several with the cents on the largest', () => {
    expect(onInventoryAccounts(bill, [['5110', 100]])).toEqual([line('2150', 'debit', 50), line('6100', 'debit', 10), line('2100', 'credit', 160), line('5110', 'debit', 100)]);
    expect(onInventoryAccounts(bill, [['5110', 33.33], ['5100', 66.66]]).filter((l) => l.accountCode.startsWith('51'))).toEqual([line('5110', 'debit', 33.33), line('5100', 'debit', 66.67)]);
  });

  it('nothing changes when every product uses the standard account, or there are no goods', () => {
    expect(onInventoryAccounts(bill, [['5100', 60], ['5100', 40]])).toBe(bill);
    expect(onInventoryAccounts(bill, [])).toBe(bill);
  });

  it('goods that leave are a credit', () => {
    const back = [line('2100', 'debit', 100), line('5100', 'credit', 100)];
    expect(onInventoryAccounts(back, [['5110', -100]])).toEqual([line('2100', 'debit', 100), line('5110', 'credit', 100)]);
  });

  it('a write-off uses the chosen expense account and the inventory account of the product', () => {
    expect(
      buildStockAdjustmentPosting({ quantityDelta: -2, unitCost: 5, expenseAccountCode: '6810', inventoryAccountCode: '5110' }).map((l) => [l.accountCode, l.side, l.amount]),
    ).toEqual([['6810', 'debit', 10], ['5110', 'credit', 10]]);
  });
});
