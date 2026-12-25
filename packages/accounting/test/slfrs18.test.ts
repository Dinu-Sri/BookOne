import { describe, expect, it } from 'vitest';
import { statementOfCashFlows, statementOfFinancialPosition, statementOfProfitOrLoss } from '../src/professional-statements';
import { splitProfitOrLoss } from '../src/split-statement';
import { layoutFor, proposeCategory, reconcileLayouts, slfrs18CashFlows, slfrs18FinancialPosition, slfrs18Line, slfrs18ProfitOrLoss, STATEMENT_CATEGORIES, yearStart, type CategorisedAccount } from '../src/slfrs18';

/** Worked by hand: sales 1,000,000; cost 600,000; commission income 20,000; delivery 30,000; salaries 150,000; bank charges 5,000;
 *  bank interest received 12,000; loan interest 40,000; income tax 50,000. Profit 157,000. */
const acc = (code: string, name: string, type: string, amount: number, over: Partial<CategorisedAccount> = {}): CategorisedAccount => ({
  code, name, type, debit: type === 'expense' ? amount : 0, credit: type === 'revenue' ? amount : 0, ...over,
});
const year: CategorisedAccount[] = [
  acc('4000', 'Sales', 'revenue', 1_000_000, { subtype: 'sales' }),
  acc('4300', 'Other Income', 'revenue', 20_000, { subtype: 'other_income' }),
  acc('4310', 'Bank Interest Received', 'revenue', 12_000, { subtype: 'other_income' }),
  acc('5000', 'Cost of Goods Sold', 'expense', 600_000, { subtype: 'cogs' }),
  acc('6300', 'Delivery', 'expense', 30_000),
  acc('6200', 'Salaries', 'expense', 150_000),
  acc('6100', 'Bank Charges', 'expense', 5_000),
  acc('6900', 'Loan Interest', 'expense', 40_000),
  acc('7000', 'Income Tax', 'expense', 50_000),
];
const figures = (s: { lines: { key: string; amount: number }[] }) => Object.fromEntries(s.lines.map((l) => [l.key, l.amount]));

describe('SLFRS 18 profit or loss', () => {
  it('puts every amount in its category, with the two required subtotals', () => {
    const s = slfrs18ProfitOrLoss(year);
    expect(figures(s)).toMatchObject({
      revenue: 1_000_000, cost_of_sales: 600_000, gross_profit: 400_000, other_income: 20_000, distribution: 30_000, administrative: 155_000,
      operating_profit: 235_000, investing_result: 12_000, profit_before_financing_and_tax: 247_000, interest_borrowings: 40_000, other_financing: 0,
      profit_before_tax: 207_000, income_tax: 50_000, profit_for_period: 157_000,
    });
    expect(s.checks[0]!.ok).toBe(true);
    expect(figures(s)).not.toHaveProperty('discontinued');
  });

  it('has the same profit as the other layout, with any categories', () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round += 1) {
      const some = year.map((a) => ({ ...a, debit: next(1_000_000) / 100, credit: next(1_000_000) / 100, statementCategory: next(3) ? STATEMENT_CATEGORIES[next(5)]! : null }));
      const s = slfrs18ProfitOrLoss(some);
      expect(s.checks[0]!.ok).toBe(true);
      expect(figures(s).profit_for_period).toBeCloseTo(figures(statementOfProfitOrLoss(some)).profit_for_period!, 2);
      // Each account once.
      const codes = s.lines.flatMap((l) => l.accounts ?? []).map((a) => a.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it('a stored category wins over the name; income in financing lowers the cost, an expense in investing lowers the income', () => {
    const s = slfrs18ProfitOrLoss([
      acc('4310', 'Bank Interest Received', 'revenue', 100, { statementCategory: 'operating', subtype: 'other_income' }),
      acc('4320', 'Loan written off by the lender', 'revenue', 30, { statementCategory: 'financing' }),
      acc('6910', 'Guarantee fee', 'expense', 50, { statementCategory: 'financing' }),
      acc('6920', 'Cost of the investment flat', 'expense', 8, { statementCategory: 'investing' }),
      acc('6930', 'Closed branch', 'expense', 5, { statementCategory: 'discontinued' }),
    ]);
    expect(figures(s)).toMatchObject({ other_income: 100, operating_profit: 100, investing_result: -8, other_financing: 20, profit_before_tax: 72, profit_continuing: 72, discontinued: -5, profit_for_period: 67 });
  });

  it('proposes, and says when a person should look', () => {
    const of = (name: string, type = 'expense') => proposeCategory({ name, type });
    expect(of('Loan Interest')).toEqual({ category: 'financing', sure: true });
    expect(of('Overdraft interest')).toEqual({ category: 'financing', sure: false });
    expect(of('Bank Charges')).toEqual({ category: 'operating', sure: false });
    expect(of('Income Tax')).toEqual({ category: 'income_tax', sure: true });
    expect(of('Exchange loss')).toEqual({ category: 'operating', sure: false });
    expect(of('Rent')).toEqual({ category: 'operating', sure: true });
    expect(of('Interest received', 'revenue')).toEqual({ category: 'investing', sure: true });
    expect(of('Interest from late customers', 'revenue')).toEqual({ category: 'operating', sure: false });
    expect(of('Gain on disposal of a vehicle', 'revenue')).toEqual({ category: 'operating', sure: true });
    expect(of('Bank', 'asset')).toBeNull();
    expect(slfrs18Line(acc('1000', 'Cash', 'asset', 1))).toBeNull();
  });

  it('compares both years in the new layout, and lists what moved in the old year', () => {
    const last = year.map((a) => ({ ...a, debit: a.debit / 2, credit: a.credit / 2 }));
    const s = slfrs18ProfitOrLoss(year, last);
    expect(s.lines.find((l) => l.key === 'operating_profit')!.compare).toBe(117_500);
    const r = reconcileLayouts(last);
    expect(r.sameProfit).toBe(true);
    expect(r.changes).toEqual([
      { code: '4310', name: 'Bank Interest Received', from: 'Other income', to: 'Income from investments and cash', amount: 6_000 },
      { code: '6100', name: 'Bank Charges', from: 'Finance costs', to: 'Administrative expenses', amount: -2_500 },
      { code: '6900', name: 'Loan Interest', from: 'Finance costs', to: 'Interest on borrowings and leases', amount: -20_000 },
    ]);
  });
});

describe('which layout a period has', () => {
  const layout = (periodEnd: string, over = {}) => layoutFor({ standard: 'slfrs', periodEnd, ...over });
  const calendar = { years: [{ startDate: '2026-01-01', endDate: '2026-12-31' }, { startDate: '2027-01-01', endDate: '2027-12-31' }] };
  it('begins with the first year that starts on or after 1 January 2027', () => {
    expect(yearStart('2027-03-31')).toBe('2026-04-01');
    expect(layout('2027-03-31')).toBe('classic');
    expect(layout('2027-04-01')).toBe('slfrs18');
    expect(layout('2027-01-31', calendar)).toBe('slfrs18');
    expect(layout('2026-12-31', calendar)).toBe('classic');
  });
  it('can begin early, and is only for full SLFRS and companies that do not lend or invest as their business', () => {
    expect(layout('2026-12-31', { early: '2026-04-01' })).toBe('slfrs18');
    expect(layout('2026-03-31', { early: '2026-04-01' })).toBe('classic');
    expect(layout('2028-03-31', { standard: 'slfrs_sme' })).toBe('classic');
    expect(layout('2028-03-31', { financeBusiness: true })).toBe('classic');
  });
});

describe('the other statements under SLFRS 18', () => {
  const account = (code: string, name: string, type: string, more = {}) => ({ code, name, type, ...more });
  const bank = account('1100', 'Bank', 'asset', { subtype: 'bank' });
  let entry = 0;
  /** Cash in is positive. */
  const cash = (other: ReturnType<typeof account>, amount: number) => {
    entry += 1;
    const [a, b] = amount > 0 ? (['debit', 'credit'] as const) : (['credit', 'debit'] as const);
    return [{ entryId: `e${entry}`, account: bank, side: a, amount: Math.abs(amount) }, { entryId: `e${entry}`, account: other, side: b, amount: Math.abs(amount) }];
  };
  const lines = [
    ...cash(account('4000', 'Sales', 'revenue', { subtype: 'sales' }), 100_000),
    ...cash(account('6000', 'Rent', 'expense'), -30_000),
    ...cash(account('6900', 'Loan Interest', 'expense'), -8_000),
    ...cash(account('2150', 'Interest payable', 'liability'), -2_000),
    ...cash(account('4310', 'Bank Interest Received', 'revenue'), 1_500),
    ...cash(account('2500', 'Bank Loan', 'liability'), 40_000),
  ];
  const input = { lines, openingCash: 0, closingCash: 101_500 };
  const amounts = (s: { lines: { key: string; amount: number }[] }) => Object.fromEntries(s.lines.map((l) => [l.key, l.amount]));

  it('puts interest paid in financing and interest received in investing', () => {
    const now = slfrs18CashFlows(input);
    expect(amounts(now)).toMatchObject({ net_operating: 70_000, investment_income: 1_500, net_investing: 1_500, interest_paid: -10_000, borrowings: 40_000, net_financing: 30_000, net_change: 101_500 });
    expect(now.checks.every((c) => c.ok)).toBe(true);
    // The other layout stays as it was.
    expect(amounts(statementOfCashFlows(input))).toMatchObject({ net_operating: 61_500, net_financing: 40_000, net_change: 101_500 });
  });

  it('follows a category a person confirmed', () => {
    const charges = cash(account('6100', 'Bank Charges', 'expense', { statementCategory: 'financing' }), -500);
    expect(amounts(slfrs18CashFlows({ lines: charges, openingCash: 500, closingCash: 0 }))).toMatchObject({ interest_paid: -500, net_financing: -500 });
  });

  it('gives goodwill its own line, with the same totals', () => {
    const closing = [acc('1500', 'Goodwill', 'asset', 0, { debit: 5_000 }), acc('1510', 'Software', 'asset', 0, { debit: 3_000 }), acc('3000', 'Capital', 'equity', 0, { credit: 8_000 })];
    const now = slfrs18FinancialPosition(closing);
    expect(amounts(now)).toMatchObject({ goodwill: 5_000, intangibles: 3_000, total_non_current_assets: 8_000, total_assets: 8_000 });
    expect(amounts(statementOfFinancialPosition(closing))).toMatchObject({ intangibles: 8_000, total_assets: 8_000 });
  });
});

it('keeps the continuing profit of a part that has nothing discontinued', () => {
  const row = (column: string, code: string, name: string, type: string, amount: number, over = {}) => ({ column, ...acc(code, name, type, amount, over) });
  const rows = [
    row('a', '4000', 'Sales', 'revenue', 100, { subtype: 'sales' }),
    row('b', '4000', 'Sales', 'revenue', 50, { subtype: 'sales' }),
    row('b', '6950', 'Old factory', 'expense', 20, { statementCategory: 'discontinued' }),
  ];
  const s = splitProfitOrLoss({ rows, known: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], emptyLabel: '-', ledgerProfit: 130, statement: (a) => slfrs18ProfitOrLoss(a, null, true) });
  expect(s.lines.find((l) => l.key === 'profit_continuing')).toMatchObject({ amounts: [100, 50], total: 150 });
  expect(s.lines.find((l) => l.key === 'profit_for_period')).toMatchObject({ amounts: [100, 30], total: 130 });
  expect(s.checks.every((c) => c.ok)).toBe(true);
});
