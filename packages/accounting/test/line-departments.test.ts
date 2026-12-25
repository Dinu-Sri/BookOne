import { describe, expect, it } from 'vitest';
import { applyInputVatApportionment, buildPurchaseReturnPosting, buildSalesInvoicePosting, buildSalesReturnPosting, buildVendorBillPosting, sideTotalsCents } from '../src/index';

/** A department on a document line reaches the income and expense lines it makes, and changes no total. */
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const pick = (lines: { accountCode: string; departmentId?: string; amount: number }[], code: string) =>
  lines.filter((l) => l.accountCode === code).map((l) => [l.departmentId, l.amount]);
const balanced = (lines: Parameters<typeof sideTotalsCents>[0]) => {
  const { debit, credit } = sideTotalsCents(lines);
  expect(debit).toBe(credit);
};
const sale = (description: string, unitPrice: number, departmentId?: string) => ({ description, quantity: 1, unitPrice, unitCost: 10, productType: 'physical', departmentId });

describe('departments of document lines', () => {
  it('a sale: revenue and cost per department, the rounding cent included', () => {
    const built = buildSalesInvoicePosting({ lines: [sale('x', 100, A), sale('y', 50, B), sale('z', 33.33)], headerDiscount: 10, vatRatePercent: 18 });
    const revenue = pick(built.lines, '4000');
    expect(revenue.map(([d]) => d)).toEqual([A, B, undefined]);
    expect(Math.round(revenue.reduce((s, [, n]) => s + (n as number), 0) * 100)).toBe(Math.round(built.netTotal * 100));
    expect(pick(built.lines, '5000')).toEqual([[A, 10], [B, 10], [undefined, 10]]);
    for (const code of ['1300', '2200', '5100']) expect(pick(built.lines, code).every(([d]) => d === undefined)).toBe(true);
    balanced(built.lines);
  });

  it('a return takes them back from the same departments', () => {
    const built = buildSalesReturnPosting({ lines: [sale('x', 100, A), sale('y', 50, B)] });
    expect(pick(built.lines, '4100')).toEqual([[A, 100], [B, 50]]);
    expect(pick(built.lines, '5000')).toEqual([[A, 10], [B, 10]]);
    balanced(built.lines);
  });

  it('a bill and its return: the expense per department, VAT that cannot be claimed with it', () => {
    const lineBuckets = [
      { amount: 60, isInventory: false, expenseAccountCode: '6100', departmentId: A },
      { amount: 40, isInventory: false, expenseAccountCode: '6100', departmentId: B },
    ];
    const bill = buildVendorBillPosting({ total: 100, expenseAccountCode: '6800', vatRatePercent: 18, lineBuckets });
    expect(pick(bill, '6100')).toEqual([[A, 60], [B, 40]]);
    const blocked = applyInputVatApportionment(bill, { vatAccountCode: '2300', claimableCents: 0n, blockedCents: 1800n });
    expect(pick(blocked, '6100')).toEqual([[A, 70.8], [B, 47.2]]);
    const back = buildPurchaseReturnPosting({ total: 100, lineBuckets });
    expect(pick(back, '6100')).toEqual([[A, 60], [B, 40]]);
    balanced(back);
  });

  it('without departments the entry is the same as before', () => {
    const lines = [sale('x', 100), sale('y', 50)];
    expect(buildSalesInvoicePosting({ lines }).lines.filter((l) => l.accountCode === '4000')).toEqual([{ accountCode: '4000', side: 'credit', amount: 150, memo: 'Sales invoice' }]);
  });
});
