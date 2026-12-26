import { standardWords, type AccountingStandard, type StatementLayout } from './slfrs18';

/**
 * Which standard or law each part of BookOne follows, in the words shown on the screens. One list, so the header of a screen, the
 * reports and Company → Accounting standard say the same. "text" says what BookOne does, not what the standard says.
 */
export type StandardArea = 'statements' | 'cashflow' | 'inventory' | 'import' | 'assets' | 'loyalty' | 'deferred' | 'currency' | 'vat' | 'withholding';
export type StandardNote = { area: string; short: string; full: string; text: string };

const SMALLER = { short: 'SLFRS for Smaller Entities', full: 'Sri Lanka Financial Reporting Standard for Smaller Entities' };
const sme = (section: number, title: string) => ({ short: `SLFRS for SMEs, section ${section}`, full: `SLFRS for SMEs, section ${section}: ${title}` });
const own = (short: string, title: string) => ({ short, full: `Sri Lanka Accounting Standard ${short} ${title}` });

type Words = { short: string; full: string };
const AREAS: Record<Exclude<StandardArea, 'statements'>, { area: string; text: string; words: Record<AccountingStandard, Words> | Words }> = {
  cashflow: {
    area: 'Cash flows',
    text: 'Cash is shown as operating, investing and financing, and agrees with the bank and cash accounts.',
    words: { slfrs: own('LKAS 7', 'Statement of Cash Flows'), slfrs_sme: sme(7, 'Statement of Cash Flows'), slfrs_smaller: SMALLER },
  },
  inventory: {
    area: 'Stock',
    text: 'Stock is valued by FIFO or weighted average cost. "Last cost", if your company chose it, is not allowed by the standard: change it in Inventory settings.',
    words: { slfrs: own('LKAS 2', 'Inventories'), slfrs_sme: sme(13, 'Inventories'), slfrs_smaller: SMALLER },
  },
  import: {
    area: 'Imported stock',
    text: 'Duty, freight and the other costs of bringing goods in are part of the cost of the stock.',
    words: { slfrs: own('LKAS 2', 'Inventories'), slfrs_sme: sme(13, 'Inventories'), slfrs_smaller: SMALLER },
  },
  assets: {
    area: 'Fixed assets',
    text: 'Assets are kept at cost less depreciation. Depreciation is spread over the useful life you set, month by month.',
    words: { slfrs: own('LKAS 16', 'Property, Plant and Equipment'), slfrs_sme: sme(17, 'Property, Plant and Equipment'), slfrs_smaller: SMALLER },
  },
  loyalty: {
    area: 'Loyalty points',
    text: 'Part of the sale is held back when points are earned, and becomes income when they are used or expire.',
    words: { slfrs: own('SLFRS 15', 'Revenue from Contracts with Customers'), slfrs_sme: sme(23, 'Revenue'), slfrs_smaller: SMALLER },
  },
  deferred: {
    area: 'Income earned over time',
    text: 'A service billed up front is a liability until it is given. Each month end moves that month to income.',
    words: { slfrs: own('SLFRS 15', 'Revenue from Contracts with Customers'), slfrs_sme: sme(23, 'Revenue'), slfrs_smaller: SMALLER },
  },
  currency: {
    area: 'Foreign currency',
    text: 'An invoice or bill is entered at the rate of its day. What is unpaid is valued at the closing rate, and differences go to profit or loss.',
    words: { slfrs: own('LKAS 21', 'The Effects of Changes in Foreign Exchange Rates'), slfrs_sme: sme(30, 'Foreign Currency Translation'), slfrs_smaller: SMALLER },
  },
  vat: {
    area: 'VAT',
    text: 'VAT is worked out at the rates in VAT settings, and tax invoices use the number format of gazette 2481/22.',
    words: { short: 'VAT Act', full: 'Value Added Tax Act No. 14 of 2002, with its amendments' },
  },
  withholding: {
    area: 'Withholding tax',
    text: 'Tax is kept from supplier payments, with a certificate for each, and is due to the IRD by the 15th of the next month.',
    words: { short: 'Inland Revenue Act', full: 'Inland Revenue Act No. 24 of 2017, with its amendments' },
  },
};

/** What a part of BookOne follows for a company. `layout` matters only to the statements: SLFRS 18 replaces LKAS 1 from 2027. */
export function standardNote(area: StandardArea, standard: AccountingStandard, layout: StatementLayout = 'classic'): StandardNote {
  if (area === 'statements') {
    return {
      area: 'Financial statements',
      ...standardWords(standard, layout),
      text: 'The layout of your profit or loss, financial position and changes in equity. An accountant reviews the statements before they are filed.',
    };
  }
  const a = AREAS[area];
  return { area: a.area, text: a.text, ...('short' in a.words ? a.words : a.words[standard]) };
}

export const STANDARD_AREAS: StandardArea[] = ['statements', ...(Object.keys(AREAS) as Exclude<StandardArea, 'statements'>[])];

/** The screens that say in their header what they follow, by their menu name. Reports says it beside each report. */
export const SCREEN_STANDARD: Readonly<Record<string, StandardArea>> = {
  'Stock Levels': 'inventory',
  'Stock Ledger': 'inventory',
  'Stock Adjustments': 'inventory',
  Stocktakes: 'inventory',
  'Inventory Settings': 'inventory',
  'Import Purchases': 'import',
  'Asset register': 'assets',
  'Add asset': 'assets',
  Depreciation: 'assets',
  Disposals: 'assets',
  'Asset categories': 'assets',
  'Asset Settings': 'assets',
  'Loyalty points': 'loyalty',
  'Deferred revenue': 'deferred',
  'Foreign currency': 'currency',
  'Tax overview': 'vat',
  'VAT settings': 'vat',
  'Input VAT': 'vat',
  'Withholding tax': 'withholding',
};
