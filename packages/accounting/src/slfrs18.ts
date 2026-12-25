/**
 * Statement of profit or loss under SLFRS 18 (docs/SLFRS18_PRESENTATION_DESIGN.md, roadmap item 20): operating, investing and
 * financing categories with the two required subtotals. Presentation only: the same accounts and the same profit as the other layout.
 *
 * An account's category is stored once a person confirms it. Until then BookOne proposes one here, and says when it is not sure.
 */
import {
  cashFlowGroup,
  fpGroup,
  lineFrom,
  notes,
  plGroup,
  profitFrom,
  statementOfCashFlows,
  statementOfFinancialPosition,
  statementOfProfitOrLoss,
  totalLine,
  type Statement,
  type StatementAccount,
  type StatementLine,
} from './professional-statements';

export const STATEMENT_CATEGORIES = ['operating', 'investing', 'financing', 'income_tax', 'discontinued'] as const;
export type StatementCategory = (typeof STATEMENT_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<StatementCategory, string> = {
  operating: 'Operating',
  investing: 'Investing',
  financing: 'Financing',
  income_tax: 'Income tax',
  discontinued: 'Discontinued operation',
};

export type CategorisedAccount = StatementAccount;

export const isStatementCategory = (value: unknown): value is StatementCategory => STATEMENT_CATEGORIES.includes(value as StatementCategory);

/** What BookOne proposes. `sure` false: a person should look at it before the year is reported. Without a clear answer it is operating, the standard's own remainder. */
export function proposeCategory(a: Pick<StatementAccount, 'name' | 'type'>): { category: StatementCategory; sure: boolean } | null {
  const name = a.name.toLowerCase();
  if (a.type !== 'revenue' && a.type !== 'expense') return null;
  if (/discontinued/.test(name)) return { category: 'discontinued', sure: false };
  if (/exchange (gain|loss|difference)|forex|currency (gain|loss)/.test(name)) return { category: 'operating', sure: false };
  if (a.type === 'revenue') {
    // Interest a customer pays on a late invoice belongs to the main business.
    if (/interest/.test(name)) return /customer|late|overdue/.test(name) ? { category: 'operating', sure: false } : { category: 'investing', sure: /bank|deposit|saving|treasury|received|income/.test(name) };
    if (/dividend/.test(name)) return { category: 'investing', sure: true };
    if (/investment|share of profit|associate/.test(name)) return { category: 'investing', sure: false };
    return { category: 'operating', sure: true };
  }
  if (/income tax|corporate tax|deferred tax/.test(name)) return { category: 'income_tax', sure: true };
  if (/overdraft/.test(name)) return { category: 'financing', sure: false };
  if (/interest|finance (cost|charge)|loan cost/.test(name)) return { category: 'financing', sure: /loan|lease|borrow|debenture|finance/.test(name) };
  if (/bank charge|bank fee|card fee|merchant fee|loan/.test(name)) return { category: 'operating', sure: false };
  return { category: 'operating', sure: true };
}

export function categoryOf(a: CategorisedAccount): StatementCategory | null {
  if (a.type !== 'revenue' && a.type !== 'expense') return null;
  return isStatementCategory(a.statementCategory) ? a.statementCategory : proposeCategory(a)!.category;
}

export type Slfrs18Line =
  | 'revenue'
  | 'cost_of_sales'
  | 'other_income'
  | 'distribution'
  | 'administrative'
  | 'investing_result'
  | 'interest_borrowings'
  | 'other_financing'
  | 'income_tax'
  | 'discontinued';

/** The one line an account is on. Its category decides first; inside operating, its function. */
export function slfrs18Line(a: CategorisedAccount): Slfrs18Line | null {
  const category = categoryOf(a);
  if (!category) return null;
  if (category === 'investing') return 'investing_result';
  if (category === 'financing') return a.type === 'expense' && /interest|loan|lease|borrow|overdraft/i.test(a.name) ? 'interest_borrowings' : 'other_financing';
  if (category === 'income_tax' || category === 'discontinued') return category;
  const group = plGroup(a);
  if (a.type === 'revenue') return group === 'other_income' ? 'other_income' : 'revenue';
  return group === 'cost_of_sales' || group === 'distribution' ? group : 'administrative';
}

const LABEL: Record<Slfrs18Line, string> = {
  revenue: 'Revenue',
  cost_of_sales: 'Cost of sales',
  other_income: 'Other operating income',
  distribution: 'Distribution costs',
  administrative: 'Administrative expenses',
  investing_result: 'Income from investments and cash',
  interest_borrowings: 'Interest on borrowings and leases',
  other_financing: 'Other financing costs',
  income_tax: 'Income tax expense',
  discontinued: 'Result of discontinued operations',
};
/** Lines shown as what they add to profit; the others are shown as costs. */
const ADDS: ReadonlySet<Slfrs18Line> = new Set(['revenue', 'other_income', 'investing_result', 'discontinued']);

/** `showDiscontinued` keeps those lines when there is nothing on them, for a column beside others that do have them. */
export function slfrs18ProfitOrLoss(current: CategorisedAccount[], compare: CategorisedAccount[] | null = null, showDiscontinued = false): Statement {
  const has = compare !== null;
  const cur = current.filter((a) => !a.isGroup);
  const cmp = compare ? compare.filter((a) => !a.isGroup) : null;
  const L = (key: Slfrs18Line): StatementLine => {
    const side = (type: string, sign: number) => notes(cur, cmp, (a) => a.type === type && slfrs18Line(a) === key, sign);
    const adds = ADDS.has(key) ? 1 : -1;
    const accounts = [...side('revenue', adds), ...side('expense', -adds)].sort((x, y) => x.code.localeCompare(y.code, 'en', { numeric: true }));
    return lineFrom(key, LABEL[key], accounts, has, 0);
  };
  const revenue = L('revenue');
  const cos = L('cost_of_sales');
  const gross = totalLine('gross_profit', 'Gross profit', [revenue, cos], has, 'subtotal', [1, -1]);
  const other = L('other_income');
  const dist = L('distribution');
  const admin = L('administrative');
  const operating = totalLine('operating_profit', 'Operating profit', [gross, other, dist, admin], has, 'subtotal', [1, 1, -1, -1]);
  const investing = L('investing_result');
  const beforeFinancing = totalLine('profit_before_financing_and_tax', 'Profit before financing and income taxes', [operating, investing], has);
  const interest = L('interest_borrowings');
  const otherFinancing = L('other_financing');
  const pbt = totalLine('profit_before_tax', 'Profit before tax', [beforeFinancing, interest, otherFinancing], has, 'subtotal', [1, -1, -1]);
  const tax = L('income_tax');
  const continuing = totalLine('profit_continuing', 'Profit from continuing operations', [pbt, tax], has, 'subtotal', [1, -1]);
  const discontinued = L('discontinued');
  const pft = totalLine('profit_for_period', 'Profit for the period', [continuing, discontinued], has, 'total');
  const oci: StatementLine = { key: 'oci', label: 'Other comprehensive income', kind: 'line', level: 0, amount: 0, compare: has ? 0 : null };
  const tci = totalLine('total_comprehensive_income', 'Total comprehensive income for the period', [pft, oci], has, 'total');
  const difference = Math.round((pft.amount - profitFrom(cur)) * 100) / 100;
  return {
    id: 'profit_or_loss',
    title: 'Statement of Profit or Loss and Other Comprehensive Income',
    lines: [
      revenue, cos, gross, other, dist, admin, operating, investing, beforeFinancing, interest, otherFinancing, pbt, tax,
      ...(showDiscontinued || discontinued.accounts?.length ? [continuing, discontinued] : []),
      pft, oci, tci,
    ],
    checks: [{ label: 'Profit agrees with the ledger', ok: Math.abs(difference) < 0.01, difference }],
  };
}

/** Cash flows as LKAS 7 has them once SLFRS 18 applies: interest paid is financing, interest and dividends received are investing. */
export function slfrs18CashFlows(input: Omit<Parameters<typeof statementOfCashFlows>[0], 'groupOf'>): Statement {
  return statementOfCashFlows({
    ...input,
    groupOf: (a) => {
      const category = categoryOf({ ...a, debit: 0, credit: 0 });
      if (category === 'investing') return 'investment_income';
      if (category === 'financing') return 'interest_paid';
      // Interest charged earlier and paid now.
      if (a.type === 'liability' && /interest/i.test(a.name) && !/loan|borrow|lease/i.test(a.name)) return 'interest_paid';
      return cashFlowGroup(a);
    },
  });
}

/** Goodwill has its own line (paragraph 103(d)); the rest is as before. */
export const slfrs18FinancialPosition = (current: StatementAccount[], compare: StatementAccount[] | null = null): Statement =>
  statementOfFinancialPosition(current, compare, (a) => (a.type === 'asset' && /goodwill/i.test(a.name) ? 'goodwill' : fpGroup(a)));

export type LayoutChange = { code: string; name: string; from: string; to: string; /** What the account adds to profit. */ amount: number };

/** The restated comparative year: every line in both layouts, and the accounts that changed line (paragraph C3 of the standard asks for it line by line). */
export function reconcileLayouts(accounts: CategorisedAccount[]): { before: Statement; after: Statement; changes: LayoutChange[]; sameProfit: boolean } {
  const live = accounts.filter((a) => !a.isGroup);
  const before = statementOfProfitOrLoss(live);
  const after = slfrs18ProfitOrLoss(live);
  const where = (s: Statement) => new Map(s.lines.flatMap((l) => (l.accounts ?? []).map((a) => [a.code, l] as const)));
  const [old, now] = [where(before), where(after)];
  const changes = live
    .filter((a) => old.has(a.code) && now.has(a.code) && old.get(a.code)!.key !== now.get(a.code)!.key)
    // Finance costs became interest on borrowings: a new name for the line is a change the reader must see too.
    .map((a) => ({ code: a.code, name: a.name, from: old.get(a.code)!.label, to: now.get(a.code)!.label, amount: profitFrom([a]) }))
    .sort((x, y) => x.code.localeCompare(y.code, 'en', { numeric: true }));
  const profit = (s: Statement) => s.lines.find((l) => l.key === 'profit_for_period')!.amount;
  return { before, after, changes, sameProfit: Math.abs(profit(before) - profit(after)) < 0.005 };
}

export const ACCOUNTING_STANDARDS = ['slfrs_sme', 'slfrs', 'slfrs_smaller'] as const;
export type AccountingStandard = (typeof ACCOUNTING_STANDARDS)[number];
/** SLFRS 18 is for years that begin on or after this day (owner, 2026-12-25). */
export const SLFRS18_FROM = '2027-01-01';

export type StatementLayout = 'classic' | 'slfrs18';

/** First day of the financial year a day is in: the company's own year when it has one, else the year from 1 April. */
export function yearStart(day: string, years: ReadonlyArray<{ startDate: string; endDate: string }> = []): string {
  const own = years.filter((y) => y.startDate <= day && day <= y.endDate).map((y) => y.startDate).sort().pop();
  if (own) return own;
  const [y, m] = day.split('-').map(Number) as [number, number];
  return `${m >= 4 ? y : y - 1}-04-01`;
}

/** The layout of a period: that of the financial year in which it ends. `early` is the first day of the year a company chose to begin with. */
export function layoutFor(input: { standard: string; periodEnd: string; years?: ReadonlyArray<{ startDate: string; endDate: string }>; early?: string | null; financeBusiness?: boolean }): StatementLayout {
  if (input.standard !== 'slfrs' || input.financeBusiness) return 'classic';
  const start = yearStart(input.periodEnd, input.years);
  return start >= SLFRS18_FROM || (!!input.early && start >= input.early) ? 'slfrs18' : 'classic';
}

/** Names the standard a statement follows, for its heading, notes and Excel. */
export function standardWords(standard: string, layout: StatementLayout): { short: string; full: string } {
  if (layout === 'slfrs18') return { short: 'SLFRS 18', full: 'Sri Lanka Accounting Standard SLFRS 18 Presentation and Disclosure in Financial Statements' };
  if (standard === 'slfrs') return { short: 'LKAS 1', full: 'Sri Lanka Accounting Standard LKAS 1 Presentation of Financial Statements' };
  if (standard === 'slfrs_smaller') return { short: 'SLFRS for Smaller Entities', full: 'Sri Lanka Financial Reporting Standard for Smaller Entities' };
  return { short: 'SLFRS for SMEs', full: 'Sri Lanka Accounting Standard for Small and Medium-sized Entities (SLFRS for SMEs)' };
}

/** The statement builders of a layout. */
export function statementsFor(layout: StatementLayout) {
  return layout === 'slfrs18'
    ? { profitOrLoss: slfrs18ProfitOrLoss, financialPosition: slfrs18FinancialPosition, cashFlows: slfrs18CashFlows }
    : { profitOrLoss: statementOfProfitOrLoss, financialPosition: (a: StatementAccount[], b: StatementAccount[] | null = null) => statementOfFinancialPosition(a, b), cashFlows: statementOfCashFlows };
}
