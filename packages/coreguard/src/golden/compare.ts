/** To the cent (guide Step 9). Amounts are integer cents. */
import { formatCents } from '../money';
import type { Golden, Line, StockLine } from './dsl';

const money = (cents: number) => formatCents(BigInt(cents));

function totals<T>(rows: readonly T[], key: (row: T) => string, value: (row: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) if (value(row) !== 0) out.set(key(row), (out.get(key(row)) ?? 0) + value(row));
  return out;
}

function differences(expected: Map<string, number>, actual: Map<string, number>, show: (n: number) => string): string[] {
  return [...new Set([...expected.keys(), ...actual.keys()])]
    .filter((k) => (expected.get(k) ?? 0) !== (actual.get(k) ?? 0))
    .sort()
    .map((k) => `${k}: expected ${show(expected.get(k) ?? 0)}, BookOne ${show(actual.get(k) ?? 0)}`);
}

/**
 * Entries may be split or merged; date, account, side and party (where the key names one) must agree.
 * Cash, bank and card accounts (10 to 12) count net: one sale paid in two ways is a sale and a transfer in BookOne.
 */
export function compareJournal(expected: readonly Line[], actual: readonly Line[]): string[] {
  const named = new Set(expected.filter((l) => l.party).map((l) => l.account));
  const of = (lines: readonly Line[]) =>
    totals(
      netMoney(lines).flatMap((l) => [
        { l, side: 'debit', cents: l.debit },
        { l, side: 'credit', cents: l.credit },
      ]),
      ({ l, side }) => `${l.date} ${l.account} ${side}${named.has(l.account) && l.party ? ` ${l.party}` : ''}`,
      ({ cents }) => cents,
    );
  return differences(of(expected), of(actual), money);
}

function netMoney(lines: readonly Line[]): Line[] {
  const isMoney = (l: Line) => /^1[012]/.test(l.account);
  const net = totals(lines.filter(isMoney), (l) => JSON.stringify([l.date, l.account]), (l) => l.debit - l.credit);
  return [
    ...lines.filter((l) => !isMoney(l)),
    ...[...net].map(([k, v]) => {
      const [date, account] = JSON.parse(k) as [string, string];
      return { date, account, party: null, debit: Math.max(v, 0), credit: Math.max(-v, 0) };
    }),
  ];
}

/** Quantity (in ten-thousandths) and value per product and place. */
export function compareStock(expected: readonly StockLine[], actual: readonly StockLine[]): string[] {
  const place = (s: StockLine) => `${s.product} at ${s.location ?? 'no location'}`;
  const qty = (rows: readonly StockLine[]) => totals(rows, (s) => `${place(s)} quantity`, (s) => Math.round(s.qty * 10_000));
  const value = (rows: readonly StockLine[]) => totals(rows, (s) => `${place(s)} value`, (s) => s.value);
  return [...differences(qty(expected), qty(actual), (n) => String(n / 10_000)), ...differences(value(expected), value(actual), money)];
}

/** Balance per account (debit positive) from the entries of the events that were performed. */
export function expectedLedger(golden: Golden, date: string, skipped: ReadonlySet<string>): Record<string, number> {
  const lines = golden.expected.events.filter((e) => !skipped.has(e.id)).flatMap((e) => e.journal ?? []);
  return Object.fromEntries([...totals(lines.filter((l) => l.date <= date), (l) => l.account, (l) => l.debit - l.credit)].filter(([, v]) => v !== 0).sort());
}

/** The trial balance of the key, less the entries of events BookOne could not do. */
export function expectedTrialBalance(golden: Golden, date: string, skipped: ReadonlySet<string>): Record<string, number> {
  const out = totals(Object.entries(golden.expected.snapshots[date]!.trialBalance), ([code]) => code, ([, v]) => v.debit - v.credit);
  for (const l of golden.expected.events.filter((e) => skipped.has(e.id)).flatMap((e) => e.journal ?? [])) {
    if (l.date <= date) out.set(l.account, (out.get(l.account) ?? 0) - l.debit + l.credit);
  }
  return Object.fromEntries([...out].filter(([, v]) => v !== 0).sort());
}

export function compareBalances(what: string, expected: Record<string, number>, actual: Record<string, number>): string[] {
  return differences(new Map(Object.entries(expected)), new Map(Object.entries(actual)), money).map((d) => `${what} ${d}`);
}
