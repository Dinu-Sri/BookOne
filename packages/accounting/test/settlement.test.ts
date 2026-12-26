import { describe, expect, it } from 'vitest';
import { customerDebitNotePosting, feeWarning, matchReport, moneyRefundParts, returnLineDescription, shareAmount, readReport, reportCents, reportColumns, reportTable, settlementPosting, type SettlementInput, type SettlementLineKind } from '../src';

const line = (kind: SettlementLineKind, amount: number, matched = true) => ({ kind, reference: kind, amount, matched });
const post = (x: Partial<SettlementInput>) => {
  const r = settlementPosting({ kind: 'gateway', lines: [], feeNet: 0, feeVat: 0, feeInvoiceNumber: null, net: 0, ...x });
  return r.ok ? r.postings.map((p) => `${p.role} ${p.side} ${p.amount}`) : r.error;
};

describe('payouts of gateways and couriers (EC-01 to EC-04)', () => {
  it('golden E06: a gateway keeps its fee', () => {
    expect(post({ lines: [line('charge', 1109200)], feeNet: 33276, net: 1075924 })).toEqual(['bank debit 1075924', 'fee debit 33276', 'clearing credit 1109200']);
  });
  it('golden E14: a refund comes off the payout', () => {
    expect(post({ lines: [line('charge', 1994200), line('refund', 531000)], feeNet: 59826, net: 1403374 })).toEqual(['bank debit 1403374', 'fee debit 59826', 'clearing credit 1463200']);
  });
  it('golden E07: a courier with a tax invoice for its fee', () => {
    const x = { kind: 'courier' as const, lines: [line('cod', 932200)], feeNet: 70000, feeVat: 12600, net: 849600 };
    expect(post({ ...x, feeInvoiceNumber: 'CRI-0401' })).toEqual(['bank debit 849600', 'fee debit 70000', 'fee_vat debit 12600', 'clearing credit 932200']);
    expect(post(x)).toMatch(/number of its tax invoice/);
  });
  it('more refunds than payments: the bank pays', () => {
    expect(post({ lines: [line('chargeback', 1000)], net: -1000 })).toEqual(['bank credit 1000', 'clearing debit 1000']);
  });
  it('refuses one cent off, an unmatched line, the wrong kind and an empty payout', () => {
    expect(post({ lines: [line('charge', 1000)], net: 999 })).toMatch(/The difference is -0\.01/);
    expect(post({ lines: [line('refund', 1000, false)], net: -1000 })).toMatch(/no credit note/);
    expect(post({ lines: [line('cod', 1000)], net: 1000 })).toMatch(/card payments only/);
    expect(post({ kind: 'courier', lines: [line('charge', 1000)], net: 1000 })).toMatch(/cash on delivery only/);
    expect(post({})).toMatch(/Add the orders/);
  });
  it('warns when the fee is far from the agreed one', () => {
    expect(feeWarning({ base: 1994200, feeNet: 59826, rateBp: 300, lines: 2 })).toBeNull();
    expect(feeWarning({ base: 100000, feeNet: 5000, rateBp: 300, lines: 1 })).toMatch(/5\.00 %.*Agreed: 3\.00 %/);
    expect(feeWarning({ base: 100000, feeNet: 5000, rateBp: null, lines: 1 })).toBeNull();
  });
  it('a chargeback is a debit note on a clearing account; any other debit note needs income', () => {
    expect(customerDebitNotePosting({ amount: 10, incomeAccountCode: '1210', clearing: true }).lines.map((l) => `${l.accountCode} ${l.side}`)).toEqual(['1300 debit', '1210 credit']);
    expect(() => customerDebitNotePosting({ amount: 10, incomeAccountCode: '1210' })).toThrow(/income account/);
    expect(() => customerDebitNotePosting({ amount: 10, incomeAccountCode: '1200', clearing: true })).toThrow(/clearing account/);
  });
});

it('a returned product takes the wording of its line of the sale', () => {
  const sold = [{ productId: 'p', description: 'Power bank, red', quantity: 1 }, { productId: 'p', description: 'Power bank', quantity: 3 }, { productId: null, description: 'Delivery', quantity: 1 }];
  const back = (productId: string | null, description: string, quantity = 1) => returnLineDescription({ productId, description, quantity }, sold);
  expect(back('p', 'PB-10K', 2)).toBe('Power bank');
  expect(back('p', 'power bank ')).toBe('power bank ');
  expect(back('p', 'PB-10K', 9)).toBe('Power bank, red');
  expect(back('q', 'Other')).toBe('Other');
  expect(back(null, 'Discount')).toBe('Discount');
});

describe('money given back without goods', () => {
  const sale = { saleTotal: 1180, saleTax: 180, returnedTotal: 0, returnedTax: 0 };
  it('money given back is shared over the departments of its sale to the cent', () => {
    expect(shareAmount(790, [700, 90])).toEqual([700, 90]);
    expect(shareAmount(100, [1, 1, 1])).toEqual([33.34, 33.33, 33.33]);
    expect(shareAmount(50, [0, 0])).toEqual([50, 0]);
    for (const [amount, weights] of [[0.01, [5, 7]], [84.75, [333.33, 333.33, 333.34]], [1234.56, [0, 10, 0.5]]] as const) {
      expect(Math.round(shareAmount(amount, weights).reduce((a, b) => a + b, 0) * 100)).toBe(Math.round(amount * 100));
    }
  });

  it('holds VAT in the share of its sale, and is exactly what the customer gets', () => {
    expect(moneyRefundParts({ ...sale, amount: 100 })).toEqual({ net: 84.75, vat: 15.25 });
    expect(moneyRefundParts({ ...sale, amount: 1180 })).toEqual({ net: 1000, vat: 180 });
    expect(moneyRefundParts({ ...sale, saleTax: 0, amount: 100 })).toEqual({ net: 100, vat: 0 });
    // A mixed order: 500 taxed, 500 exempt.
    expect(moneyRefundParts({ ...sale, saleTotal: 1090, saleTax: 90, amount: 109 })).toEqual({ net: 100, vat: 9 });
  });
  it('the parts of any split add up to the sale', () => {
    for (const cuts of [[333.33, 333.33, 513.34], [0.01, 1179.99], [999.99, 180.01]]) {
      let [total, tax] = [0, 0];
      for (const amount of cuts) {
        const p = moneyRefundParts({ ...sale, returnedTotal: total, returnedTax: tax, amount });
        expect(Math.round((p.net + p.vat) * 100)).toBe(Math.round(amount * 100));
        total = Math.round((total + amount) * 100) / 100;
        tax = Math.round((tax + p.vat) * 100) / 100;
      }
      expect([total, tax]).toEqual([1180, 180]);
    }
  });
});

describe("a gateway's report", () => {
  it('reads amounts', () => {
    expect(['Rs 1,234.50', '(500.00)', '-500', '12.345', 'abc', '', 'LKR 9'].map(reportCents)).toEqual([123450, -50000, -50000, null, null, null, 900]);
  });
  it('finds the columns, leaves out totals, and matches order and amount', () => {
    const table = reportTable([['PayHere'], ['Order ID', 'Amount', 'Fee', 'Net'], ['WEB-1004', '19,942.00', '598.26', '1'], ['CN-0001', '-5,310.00', '', ''], ['WEB-9', '10', '', ''], ['Total', '14,632.00', '', '']])!;
    const columns = reportColumns(table.heads, null);
    expect(columns).toEqual({ reference: 'Order ID', amount: 'Amount', fee: 'Fee' });
    const { rows, skipped } = readReport(table, columns);
    expect(skipped).toEqual([6]);
    const items = [
      { transactionId: 'a', reference: 'INV-1', order: 'WEB-1004', amount: 1994200, kind: 'charge' as const },
      { transactionId: 'b', reference: 'CN-0001', order: null, amount: 531000, kind: 'refund' as const },
    ];
    expect(matchReport(rows, items).map((m) => m.item?.transactionId ?? m.problem)).toEqual(['a', 'b', 'order']);
  });
});
