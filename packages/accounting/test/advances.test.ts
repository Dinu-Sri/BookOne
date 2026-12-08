import { describe, expect, it } from 'vitest';
import {
  advanceVatShare,
  splitVatInclusive,
  customerAdvanceRefundLines,
  COA01_ADVANCE_EXAMPLES,
  TAXABLE_ADVANCE_REFUSAL,
  advanceOutstanding,
  canApplyAdvance,
  cashNetFromLines,
  customerAdvanceApplyLines,
  customerAdvanceIssueLines,
  linesBalance,
  staffAdvanceExpenseLines,
  staffAdvanceIssueLines,
  staffAdvanceReturnLines,
  supplierAdvanceApplyLines,
  supplierAdvanceIssueLines,
} from '../src/advances';

describe('COA-01 advance mechanics (non-VAT)', () => {
  it('customer: receive 1000, apply 400, remaining 600 with no extra revenue', () => {
    const issue = customerAdvanceIssueLines(COA01_ADVANCE_EXAMPLES.customer.issue);
    const apply = customerAdvanceApplyLines(COA01_ADVANCE_EXAMPLES.customer.apply);
    expect(linesBalance(issue)).toBe(true);
    expect(linesBalance(apply)).toBe(true);
    expect(apply.some((line) => line.accountCode === '4000')).toBe(false);
    const remaining = advanceOutstanding({
      kind: 'customer',
      issued: 1000,
      applied: 400,
      refunded: 0,
      expenseSettled: 0,
      returnedCash: 0,
    });
    expect(remaining).toBe(600);
    expect(canApplyAdvance({ kind: 'customer', issued: 1000, applied: 400, refunded: 0, expenseSettled: 0, returnedCash: 0 }, 700).ok).toBe(
      false,
    );
  });

  it('supplier: pay 1000, apply 400, remaining 600', () => {
    expect(linesBalance(supplierAdvanceIssueLines(1000))).toBe(true);
    expect(linesBalance(supplierAdvanceApplyLines(400))).toBe(true);
    expect(
      advanceOutstanding({ kind: 'supplier', issued: 1000, applied: 400, refunded: 0, expenseSettled: 0, returnedCash: 0 }),
    ).toBe(600);
  });

  it('staff: issue 1000, expense 400, return 100, remaining 500, cash net out 900', () => {
    const issue = staffAdvanceIssueLines(1000);
    const expense = staffAdvanceExpenseLines(400);
    const returned = staffAdvanceReturnLines(100);
    expect(linesBalance([...issue, ...expense, ...returned])).toBe(true);
    const remaining = advanceOutstanding({
      kind: 'staff',
      issued: 1000,
      applied: 0,
      refunded: 0,
      expenseSettled: 400,
      returnedCash: 100,
    });
    expect(remaining).toBe(500);
    const cashNet = cashNetFromLines([...issue, ...expense, ...returned], ['1000']);
    expect(cashNet).toBe(-900);
  });

  it('refuses taxable advances until a sourced VAT contract exists', () => {
    expect(TAXABLE_ADVANCE_REFUSAL).toMatch(/sourced VAT contract/i);
  });
});

describe('customer advance with VAT (golden GC-001 E15a, GC-003 E03a, GC-006 E02)', () => {
  it('splits the money received into the advance and its VAT', () => {
    expect(splitVatInclusive(59_000, 18)).toEqual({ net: 50_000, vat: 9_000 });
    expect(splitVatInclusive(199_125, 18)).toEqual({ net: 168_750, vat: 30_375 });
    expect(splitVatInclusive(100, 0)).toEqual({ net: 100, vat: 0 });
  });
  it('posts the VAT when the money arrives', () => {
    expect(customerAdvanceIssueLines(50_000, '1100', 9_000).map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['1100', 'debit', 59_000],
      ['2410', 'credit', 50_000],
      ['2200', 'credit', 9_000],
    ]);
  });
  it('takes the VAT back when the advance pays an invoice or is refunded, the last step taking what is left', () => {
    expect(advanceVatShare(59_000, { net: 50_000, vat: 9_000 })).toEqual({ net: 50_000, vat: 9_000 });
    expect(advanceVatShare(100, { net: 200, vat: 36 })).toEqual({ net: 84.75, vat: 15.25 });
    expect(advanceVatShare(36, { net: 115.25, vat: 20.75 })).toEqual({ net: 30.51, vat: 5.49 });
    expect(advanceVatShare(100, { net: 84.74, vat: 15.26 })).toEqual({ net: 84.74, vat: 15.26 });
    expect(customerAdvanceApplyLines(50_000, 9_000).map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['2410', 'debit', 50_000],
      ['2200', 'debit', 9_000],
      ['1300', 'credit', 59_000],
    ]);
    expect(customerAdvanceRefundLines(100, '1100', 18).map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['2410', 'debit', 100],
      ['2200', 'debit', 18],
      ['1100', 'credit', 118],
    ]);
  });
});
