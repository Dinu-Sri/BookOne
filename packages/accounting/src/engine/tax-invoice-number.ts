/**
 * Tax invoice numbers: gazette 2481/22, Annexure I, 4.1 a (in force since 1 October 2026 by gazette 2500/106): YYMMM_CODE_SERIAL, for example
 * 26JUL_BR03_1. The database holds every new number to the same form (guard G29, migration 110).
 */
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

/** 'never' (recommended) is the gazette's rule: the serial goes on from the month before. It allows a restart "where it is necessary". */
export const TAX_INVOICE_SERIAL_RESETS = ['never', 'monthly', 'yearly'] as const;
export type TaxInvoiceSerialReset = (typeof TAX_INVOICE_SERIAL_RESETS)[number];

/** The gazette asks for "at least one digit but not more than fifteen digits" of an alphanumeric code. Both readings of "digit" are met. */
export const TAX_INVOICE_CODE_RULE = 'Use 1 to 15 letters and numbers, with at least one number. No spaces or symbols.';

/** The same rule for a form field, where small letters are welcome: they are saved as capitals. */
export const TAX_INVOICE_CODE_PATTERN = '(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{1,15}';

export function isTaxInvoiceCode(code: string): boolean {
  return /^(?=[A-Z0-9]*[0-9])[A-Z0-9]{1,15}$/.test(code);
}

/** The code to print: a code saved before the rule loses its symbols, is cut to length and gets a number if it has none. */
export function taxInvoiceCode(saved: string | null | undefined): string {
  const code = (saved ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
  return isTaxInvoiceCode(code) ? code : `${code.slice(0, 13)}01`;
}

export function taxInvoicePeriod(issueDate: string): { yearYy: string; monthMmm: string } {
  const monthMmm = MONTHS[Number(issueDate.slice(5, 7)) - 1];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || !monthMmm) throw new Error('A tax invoice needs a valid date.');
  return { yearYy: issueDate.slice(2, 4), monthMmm };
}

export function formatTaxInvoiceNumber(issueDate: string, code: string, serial: number): string {
  const { yearYy, monthMmm } = taxInvoicePeriod(issueDate);
  return `${yearYy}${monthMmm}_${code}_${serial}`;
}

/** The next serial of a code, from the last serial of each month. A month's own last serial always counts, so no number comes back. */
export function nextTaxInvoiceSerial(
  reset: TaxInvoiceSerialReset,
  months: ReadonlyArray<{ yearYy: string; monthMmm: string; lastSerial: number }>,
  issueDate: string,
): number {
  const { yearYy, monthMmm } = taxInvoicePeriod(issueDate);
  const counted = months.filter((m) => reset === 'never' || (m.yearYy === yearYy && (reset === 'yearly' || m.monthMmm === monthMmm)));
  return Math.max(0, ...counted.map((m) => Number(m.lastSerial))) + 1;
}
