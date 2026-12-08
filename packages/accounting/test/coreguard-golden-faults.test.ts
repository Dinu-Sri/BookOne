import { describe, expect, it } from 'vitest';
import { buildCashPurchasePosting, buildSalesInvoicePosting, buildSalesReturnPosting, buildStockAdjustmentPosting, buildVendorBillPosting, supplierRebatePosting, expectedPurchaseVat, inferCategory, onInventoryAccounts, vatOn } from '../src';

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

describe('VAT on a delivery charge of a supplier (golden GC-001 E10)', () => {
  it('is claimed with the VAT of the goods', () => {
    const lines = buildCashPurchasePosting({
      total: 21_000, landedExtra: 1_000, vatRatePercent: 18, vatAmount: 3_960, expenseAccountCode: '6800', paymentAccountCode: '1100', isInventoryPurchase: true,
    });
    expect(lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([['5100', 'debit', 22_000], ['2300', 'debit', 3_960], ['1100', 'credit', 25_960]]);
    const bill = buildVendorBillPosting({ total: 21_000, landedExtra: 1_000, vatRatePercent: 18, vatAmount: 3_960, expenseAccountCode: '6800', isInventoryPurchase: true });
    expect(bill.find((l) => l.accountCode === '2100')?.amount).toBe(25_960);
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

describe('one counter sale paid in two ways (golden GC-001 E14, GC-011 E04)', () => {
  const lines = [{ description: 'Goods', quantity: 1, unitPrice: 8000, unitCost: 0, productType: 'service' as const }];

  it('debits each account with what was paid into it', () => {
    const built = buildSalesInvoicePosting({
      lines, vatRatePercent: 18, settledCashAccountCode: '1000',
      cashSplit: [{ accountCode: '1000', amount: 4440 }, { accountCode: '1200', amount: 5000 }],
    });
    const debits = built.lines.filter((l) => l.side === 'debit').map((l) => [l.accountCode, l.amount]);
    expect(debits).toEqual([['1000', 4440], ['1200', 5000]]);
  });

  it('refuses parts that do not add up to the sale', () => {
    expect(() =>
      buildSalesInvoicePosting({ lines, vatRatePercent: 18, cashSplit: [{ accountCode: '1000', amount: 4440 }, { accountCode: '1200', amount: 4999 }] }),
    ).toThrow(/add up/);
  });
});

describe('a credit note for a settlement discount (golden GC-010 E18a)', () => {
  it('debits the discount account the line names, not sales returns', () => {
    const built = buildSalesReturnPosting({
      lines: [{ description: 'Settlement discount 2 %', quantity: 1, unitPrice: 8680, unitCost: 0, productType: 'service', returnAccountCode: '4060' }],
      vatRatePercent: 18,
    });
    expect(built.lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([['4060', 'debit', 8680], ['2200', 'debit', 1562.4], ['1300', 'credit', 10242.4]]);
  });

  it('keeps goods on sales returns beside it', () => {
    const built = buildSalesReturnPosting({
      lines: [
        { description: 'Goods back', quantity: 1, unitPrice: 100, unitCost: 0, productType: 'service' },
        { description: 'Discount', quantity: 1, unitPrice: 50, unitCost: 0, productType: 'service', returnAccountCode: '4060' },
      ],
    });
    expect(built.lines.filter((l) => l.side === 'debit').map((l) => [l.accountCode, l.amount])).toEqual([['4100', 100], ['4060', 50]]);
  });
});

describe('a supplier rebate credit note (golden GC-011 E06)', () => {
  // BILL-0002: 300 soap at 120.00 and 300 biscuits at 200.00; 97 soap and 98 biscuits of that bill are still in stock.
  const bill = [
    { net: 36_000, unitPrice: 120, onHandQty: 97, inventoryAccountCode: '5100', costAccountCode: '5000' },
    { net: 60_000, unitPrice: 200, onHandQty: 98, inventoryAccountCode: '5100', costAccountCode: '5000' },
  ];

  it('lowers the stock still on hand and the cost of what was sold', () => {
    const r = supplierRebatePosting({ rateBp: 500, vatRatePercent: 18, lines: bill });
    expect(r.unitRebates).toEqual([6, 10]);
    expect(r.lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['2100', 'debit', 5_664], ['5100', 'credit', 1_562], ['5000', 'credit', 3_238], ['2300', 'credit', 864],
    ]);
  });

  it('puts a line that is not stock on its own account', () => {
    const r = supplierRebatePosting({ rateBp: 1000, vatRatePercent: 0, lines: [{ net: 500, unitPrice: 500, onHandQty: 0, costAccountCode: '6800' }] });
    expect(r.lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([['2100', 'debit', 50], ['6800', 'credit', 50]]);
  });

  it('refuses a rebate of nothing or more than the bill', () => {
    expect(() => supplierRebatePosting({ rateBp: 0, vatRatePercent: 18, lines: bill })).toThrow();
    expect(() => supplierRebatePosting({ rateBp: 10_001, vatRatePercent: 18, lines: bill })).toThrow();
  });
});
