import { describe, expect, it } from 'vitest';
import { statementOfProfitOrLoss } from '../src/professional-statements';
import { rollUp, splitProfitOrLoss, type SplitRow } from '../src/split-statement';

const row = (column: string | null, code: string, name: string, type: string, side: 'debit' | 'credit', amount: number, subtype?: string): SplitRow => ({
  column, code, name, type, subtype, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0,
});
const rows = [
  row('kandy', '4000', 'Sales', 'revenue', 'credit', 1000.1, 'sales'),
  row('galle', '4000', 'Sales', 'revenue', 'credit', 500.2, 'sales'),
  row('kandy', '5000', 'Cost of goods sold', 'expense', 'debit', 600, 'cogs'),
  row('galle', '4100', 'Sales returns', 'revenue', 'debit', 50, 'sales_return'),
  row(null, '6000', 'Rent', 'expense', 'debit', 200.05),
];
const known = [
  { id: 'galle', label: 'Galle' },
  { id: 'jaffna', label: 'Jaffna' },
  { id: 'kandy', label: 'Kandy' },
];
const amounts = (s: ReturnType<typeof splitProfitOrLoss>, key: string) => [...s.lines.find((l) => l.key === key)!.amounts, s.lines.find((l) => l.key === key)!.total];

describe('profit or loss split into columns', () => {
  const split = splitProfitOrLoss({ rows, known, emptyLabel: 'No location', ledgerProfit: 650.25 });

  it('has a column for each place with an amount, in the order given, and one for what has none', () => {
    expect(split.columns).toEqual([{ id: 'galle', label: 'Galle' }, { id: 'kandy', label: 'Kandy' }, { id: null, label: 'No location' }]);
  });

  it('adds up across every line to the statement of the company', () => {
    expect(amounts(split, 'revenue')).toEqual([450.2, 1000.1, 0, 1450.3]);
    expect(amounts(split, 'gross_profit')).toEqual([450.2, 400.1, 0, 850.3]);
    expect(amounts(split, 'profit_for_period')).toEqual([450.2, 400.1, -200.05, 650.25]);
    expect(split.checks).toEqual([
      { label: 'The columns add up to the total', ok: true, difference: 0 },
      { label: "The total is the company's profit", ok: true, difference: 0 },
    ]);
    const company = statementOfProfitOrLoss([
      ...rows.filter((r) => r.code !== '4000'),
      row(null, '4000', 'Sales', 'revenue', 'credit', 1500.3, 'sales'),
    ]);
    expect(split.lines.map((l) => [l.key, l.total])).toEqual(company.lines.map((l) => [l.key, l.amount]));
  });

  it('shows the accounts behind a line, column by column', () => {
    expect(split.lines.find((l) => l.key === 'revenue')!.accounts).toEqual([
      { code: '4000', name: 'Sales', amounts: [500.2, 1000.1, 0], total: 1500.3 },
      { code: '4100', name: 'Sales returns', amounts: [-50, 0, 0], total: -50 },
    ]);
  });

  it('says when the total is not the profit in the ledger', () => {
    const off = splitProfitOrLoss({ rows, known, emptyLabel: 'No location', ledgerProfit: 600 });
    expect(off.checks[1]).toEqual({ label: "The total is the company's profit", ok: false, difference: 50.25 });
    expect(splitProfitOrLoss({ rows, known, emptyLabel: '-', ledgerProfit: null }).checks).toHaveLength(1);
  });

  it('never drops an amount whose place it does not know', () => {
    const s = splitProfitOrLoss({ rows: [...rows, row('gone', '6000', 'Rent', 'expense', 'debit', 10)], known, emptyLabel: 'No location', ledgerProfit: 640.25 });
    expect(s.columns.map((c) => c.label)).toEqual(['Galle', 'Kandy', 'Unknown', 'No location']);
    expect(s.checks.every((c) => c.ok)).toBe(true);
  });

  it('rolls sub-departments up into their department', () => {
    const rolled = rollUp([row('sales-colombo', '6000', 'Rent', 'expense', 'debit', 10), row('sales', '6000', 'Rent', 'expense', 'debit', 5), row(null, '6000', 'Rent', 'expense', 'debit', 1)], new Map([['sales-colombo', 'sales']]));
    expect(rolled.map((r) => r.column)).toEqual(['sales', 'sales', null]);
  });

  it('is empty when nothing was posted', () => {
    const s = splitProfitOrLoss({ rows: [], known, emptyLabel: 'No location', ledgerProfit: 0 });
    expect(s.columns).toEqual([]);
    expect(s.checks.every((c) => c.ok)).toBe(true);
  });
});
