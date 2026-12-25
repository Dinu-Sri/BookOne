/**
 * Profit or loss with a column for each brand, location or department (docs/DEPARTMENTS_DESIGN.md DP2, roadmap item 19).
 *
 * Every column is the ordinary statement of that column's accounts, so a line means the same here as in the company's statement, and
 * the columns have to add up to the statement of the whole. Nothing is left out: what has no brand, location or department has a column.
 */
import { profitFrom, statementOfProfitOrLoss, type Statement, type StatementAccount, type StatementLine } from './professional-statements';

/** Income or expense of one account in one column. `column` null: it has no brand, location or department. */
export type SplitRow = StatementAccount & { column: string | null };

export type SplitColumn = { id: string | null; label: string };

export type SplitLine = {
  key: string;
  label: string;
  kind: StatementLine['kind'];
  level?: number;
  amounts: number[];
  total: number;
  accounts?: Array<{ code: string; name: string; amounts: number[]; total: number }>;
};

export type SplitStatement = {
  title: string;
  columns: SplitColumn[];
  lines: SplitLine[];
  checks: Statement['checks'];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function merge(rows: readonly SplitRow[]): StatementAccount[] {
  const byCode = new Map<string, StatementAccount>();
  for (const { column: _column, ...row } of rows) {
    const known = byCode.get(row.code);
    byCode.set(row.code, known ? { ...known, debit: r2(known.debit + row.debit), credit: r2(known.credit + row.credit) } : { ...row });
  }
  return [...byCode.values()];
}

/**
 * @param known the names, in the order they should show. A column without any amount is left out. An id with no name still shows.
 * @param ledgerProfit the profit of the same period from the ledger, or null when the reader sees only a part of the company.
 */
export function splitProfitOrLoss(input: {
  rows: readonly SplitRow[];
  known: ReadonlyArray<{ id: string; label: string }>;
  emptyLabel: string;
  ledgerProfit: number | null;
  statement?: (accounts: StatementAccount[]) => Statement;
}): SplitStatement {
  const build = input.statement ?? ((accounts) => statementOfProfitOrLoss(accounts));
  const used = new Set(input.rows.filter((r) => Math.abs(r.debit) >= 0.005 || Math.abs(r.credit) >= 0.005).map((r) => r.column));
  const names = new Set(input.known.map((k) => k.id));
  const columns: SplitColumn[] = [
    ...input.known.filter((k) => used.has(k.id)),
    ...[...used].filter((id): id is string => id !== null && !names.has(id)).map((id) => ({ id, label: 'Unknown' })),
    ...(used.has(null) ? [{ id: null, label: input.emptyLabel }] : []),
  ];
  const whole = merge(input.rows);
  const total = build(whole);
  const parts = columns.map((c) => build(merge(input.rows.filter((r) => r.column === c.id))));
  const partLines = parts.map((p) => new Map(p.lines.map((l) => [l.key, l])));

  const lines: SplitLine[] = total.lines.map((l) => {
    const mine = partLines.map((p) => p.get(l.key));
    return {
      key: l.key,
      label: l.label,
      kind: l.kind,
      level: l.level,
      amounts: mine.map((m) => m?.amount ?? 0),
      total: l.amount,
      accounts: l.accounts?.map((a) => ({
        code: a.code,
        name: a.name,
        amounts: mine.map((m) => m?.accounts?.find((x) => x.code === a.code)?.amount ?? 0),
        total: a.amount,
      })),
    };
  });

  const off = lines.map((l) => r2(l.amounts.reduce((s, x) => s + x, 0) - l.total)).filter((d) => Math.abs(d) >= 0.005);
  const checks: Statement['checks'] = [{ label: 'The columns add up to the total', ok: off.length === 0, difference: off[0] ?? 0 }];
  if (input.ledgerProfit !== null) {
    const difference = r2(profitFrom(whole) - input.ledgerProfit);
    checks.push({ label: "The total is the company's profit", ok: Math.abs(difference) < 0.005, difference });
  }
  return { title: total.title, columns, lines, checks };
}

/** Rolls a sub-department up into its department. */
export function rollUp(rows: readonly SplitRow[], parentOf: ReadonlyMap<string, string>): SplitRow[] {
  return rows.map((r) => (r.column && parentOf.has(r.column) ? { ...r, column: parentOf.get(r.column)! } : r));
}
