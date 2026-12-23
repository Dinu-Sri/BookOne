import { describe, expect, it } from 'vitest';
import { TAX_INVOICE_CODE_PATTERN, formatTaxInvoiceNumber, isTaxInvoiceCode, nextTaxInvoiceSerial, taxInvoiceCode } from '../src/engine/tax-invoice-number';

/** Gazette 2481/22, Annexure I, 4.1 a. */
describe('tax invoice numbers', () => {
  it("gives the gazette's own example: first invoice of July 2026 from branch BR03", () => {
    expect(formatTaxInvoiceNumber('2026-07-15', 'BR03', 1)).toBe('26JUL_BR03_1');
    expect(formatTaxInvoiceNumber('2027-01-01', '01', 125)).toBe('27JAN_01_125');
  });

  it('stays within 40 characters with the longest code and serial', () => {
    expect(formatTaxInvoiceNumber('2026-12-31', 'ABCDEFGHIJKLMN9', 2147483647).length).toBeLessThanOrEqual(40);
  });

  it('takes a code of 1 to 15 letters and digits with a digit in it', () => {
    for (const good of ['1', '01', 'BR03', 'ABCDEFGHIJKLMN9']) expect(isTaxInvoiceCode(good), good).toBe(true);
    for (const bad of ['', 'COL', 'BR-03', 'BR 03', 'br03', 'ABCDEFGHIJKLMNO9']) expect(isTaxInvoiceCode(bad), bad).toBe(false);
  });

  it('uses the same rule on the form, small letters included', () => {
    const field = new RegExp(`^(?:${TAX_INVOICE_CODE_PATTERN})$`, 'v');
    for (const c of ['1', 'BR03', 'br03', '', 'COL', 'BR-03', 'ABCDEFGHIJKLMNO9']) expect(field.test(c), c).toBe(isTaxInvoiceCode(c.toUpperCase()));
  });

  it('makes a usable code from one saved before the rule', () => {
    expect(['01', 'br-03', 'COL', 'HEAD OFFICE COLOMBO', '', '///', null].map((c) => taxInvoiceCode(c))).toEqual(['01', 'BR03', 'COL01', 'HEADOFFICECOL01', '01', '01', '01']);
    for (const c of ['x', 'ABCDEFGHIJKLMNOPQ7', 'සිංහල']) expect(isTaxInvoiceCode(taxInvoiceCode(c)), c).toBe(true);
  });

  const rows = [
    { yearYy: '26', monthMmm: 'NOV', lastSerial: 41 },
    { yearYy: '26', monthMmm: 'DEC', lastSerial: 7 },
    { yearYy: '25', monthMmm: 'DEC', lastSerial: 90 },
  ];
  it('continues from the last number, or restarts where the company chose to', () => {
    expect(nextTaxInvoiceSerial('never', rows, '2027-01-05')).toBe(91);
    expect(nextTaxInvoiceSerial('yearly', rows, '2026-12-05')).toBe(42);
    expect(nextTaxInvoiceSerial('yearly', rows, '2027-01-05')).toBe(1);
    expect(nextTaxInvoiceSerial('monthly', rows, '2026-12-05')).toBe(8);
    expect(nextTaxInvoiceSerial('monthly', rows, '2027-01-05')).toBe(1);
    expect(nextTaxInvoiceSerial('never', [], '2026-12-05')).toBe(1);
  });

  it('never gives a number of the month again when the choice changes in the middle of it', () => {
    for (const reset of ['never', 'yearly', 'monthly'] as const) expect(nextTaxInvoiceSerial(reset, rows, '2026-12-20')).toBeGreaterThan(7);
  });
});
