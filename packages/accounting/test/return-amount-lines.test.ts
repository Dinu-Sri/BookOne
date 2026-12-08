import { describe, expect, it } from 'vitest';
import { amountCreditNoteTotal, returnQtyExceeded, returnLinesForQtyCheck } from '../src/document-guards';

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
    expect(amountCreditNoteTotal({ net: 1000, linked: true, vatRatePercent: 18 })).toEqual({ vat: 180, total: 1180 });
  });
  it('adds no VAT when the credit note is not linked to a tax invoice', () => {
    expect(amountCreditNoteTotal({ net: 1000, linked: false, vatRatePercent: 18 })).toEqual({ vat: 0, total: 1000 });
  });
});
