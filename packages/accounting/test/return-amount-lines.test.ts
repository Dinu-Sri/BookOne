import { describe, expect, it } from 'vitest';
import { amountCreditNoteTotal, creditNoteAccountOptions, creditNoteVatRate, DISCOUNTS_ALLOWED_ACCOUNT, returnQtyExceeded, returnLinesForQtyCheck } from '../src/document-guards';
import { salesDocumentPostsOutputVat } from '../src/index';

// Staging finding F2 (v2.46.1): a linked credit note with an amount line (no product, own account)
// was refused by the screen's quantity check, although the server leaves such lines out of it.
describe('amount lines on a linked sales return', () => {
  const source = [{ productId: null, description: 'Consulting service', quantity: 1 }];
  const lines = [
    { productId: '', description: 'Settlement discount', quantity: '1' },
  ];

  it('leaves no-product lines out of the quantity check when they post to their own account', () => {
    const checked = returnLinesForQtyCheck(lines, '4000');
    expect(checked).toEqual([]);
    expect(returnQtyExceeded(source, [], checked)).toBe(false);
  });

  it('still checks no-product lines that go to sales returns (4100)', () => {
    const checked = returnLinesForQtyCheck(lines, '4100');
    expect(checked).toHaveLength(1);
    expect(returnQtyExceeded(source, [], checked)).toBe(true);
  });

  it('always checks product lines', () => {
    const withProduct = [{ productId: 'p1', description: 'Chair', quantity: '2' }];
    expect(returnLinesForQtyCheck(withProduct, '4000')).toEqual([
      { productId: 'p1', description: 'Chair', quantity: 2 },
    ]);
  });
});

describe('total shown for an amount credit note (staging finding F2, v2.46.1)', () => {
  it('adds the invoice VAT to a linked credit note, as the server posts it', () => {
    expect(amountCreditNoteTotal({ net: 1000, withVat: true, vatRatePercent: 18 })).toEqual({ vat: 180, total: 1180 });
  });
  it('adds no VAT when the credit note takes no VAT (commercial invoice)', () => {
    expect(amountCreditNoteTotal({ net: 1000, withVat: false, vatRatePercent: 18 })).toEqual({ vat: 0, total: 1000 });
  });
});

describe('credit note not linked to an invoice (owner request 2026-12-08)', () => {
  it('posts output VAT when it is a credit note for a tax invoice', () => {
    expect(salesDocumentPostsOutputVat({ documentType: 'sales_return', invoiceKind: 'tax_invoice' })).toBe(true);
    expect(salesDocumentPostsOutputVat({ documentType: 'sales_return', invoiceKind: 'commercial' })).toBe(false);
  });
  it('shows the company rate on the footer', () => {
    expect(
      creditNoteVatRate({ linkedVatRatePercent: null, invoiceKind: 'tax_invoice', vatRegistered: true, saleChannel: 'local', domesticRatePercent: 18 }),
    ).toBe(18);
    expect(
      creditNoteVatRate({ linkedVatRatePercent: null, invoiceKind: 'commercial', vatRegistered: true, saleChannel: 'local', domesticRatePercent: 18 }),
    ).toBe(0);
    expect(
      creditNoteVatRate({ linkedVatRatePercent: 15, invoiceKind: 'commercial', vatRegistered: true, saleChannel: 'local', domesticRatePercent: 18 }),
    ).toBe(15);
  });
});

describe('accounts offered for a credit note line with no product (owner request 2026-12-08)', () => {
  it('always offers discounts allowed, even when the chart does not have it yet', () => {
    const opts = creditNoteAccountOptions([{ code: '4000', name: 'Sales Revenue' }, { code: '4100', name: 'Sales returns' }]);
    expect(opts.map((o) => o.code)).toEqual(['4100', DISCOUNTS_ALLOWED_ACCOUNT.code, '4000']);
    expect(DISCOUNTS_ALLOWED_ACCOUNT).toEqual({ code: '4060', name: 'Discounts allowed', type: 'revenue', normalSide: 'debit' });
  });
  it('keeps the company name of 4060 when it exists', () => {
    const opts = creditNoteAccountOptions([{ code: '4060', name: 'Cash discounts given' }]);
    expect(opts).toEqual([
      { code: '4100', name: 'Sales returns' },
      { code: '4060', name: 'Cash discounts given' },
    ]);
  });
});
