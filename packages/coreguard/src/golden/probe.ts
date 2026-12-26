/** Reads what BookOne stored, with CoreGuard's own SQL (guide Step 9 item 2). */
import type postgres from 'postgres';
import { compareBalances, expectedTrialBalance } from './compare';
import type { Golden, Line, StockLine } from './dsl';
import type { Probe } from './replay';

/** Month-end figures from BookOne's report functions, in cents. */
export type ReportFigures = Record<string, number>;

export function sqlProbe(input: {
  sql: postgres.Sql;
  tenantId: string;
  golden: Golden;
  /** BookOne's own reports for a month, for the second comparison. */
  reports: (from: string, to: string) => Promise<ReportFigures>;
}): Probe {
  const { sql, tenantId, golden } = input;
  const seen = new Set<string>();
  let stock: Record<string, { qty: number; value: number }> = {};

  return {
    async take(day) {
      const journal: Line[] = [];
      for (const r of await sql`
        SELECT l.id, je.entry_date AS date, a.code AS account, p.name AS party, l.side, (l.amount * 100)::bigint::text AS cents
          FROM journal_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id LEFT JOIN parties p ON p.id = l.party_id
         WHERE l.tenant_id = ${tenantId} AND je.voided_at IS NULL`) {
        if (seen.has(String(r.id))) continue;
        // Dated later than this event (a revaluation is taken back on the next day): it belongs to the event of that day.
        if (day && String(r.date) > day) continue;
        seen.add(String(r.id));
        const cents = Number(r.cents);
        journal.push({
          date: String(r.date),
          account: String(r.account),
          party: r.party ? String(r.party) : null,
          debit: r.side === 'debit' ? cents : 0,
          credit: r.side === 'credit' ? cents : 0,
        });
      }
      const now: typeof stock = {};
      for (const r of await sql`
        SELECT p.sku, o.name AS location, SUM(c.qty_remaining)::text AS qty, SUM(round(c.qty_remaining * c.unit_cost * 100))::bigint::text AS cents
          FROM inventory_cost_layers c JOIN inventory_products p ON p.id = c.product_id LEFT JOIN locations o ON o.id = c.location_id
         WHERE c.tenant_id = ${tenantId} AND c.voided_at IS NULL GROUP BY 1, 2`) {
        now[JSON.stringify([r.sku, r.location])] = { qty: Number(r.qty), value: Number(r.cents) };
      }
      const moved: StockLine[] = [];
      for (const k of new Set([...Object.keys(stock), ...Object.keys(now)])) {
        const [product, location] = JSON.parse(k) as [string, string | null];
        const before = stock[k] ?? { qty: 0, value: 0 };
        const after = now[k] ?? { qty: 0, value: 0 };
        if (before.qty !== after.qty || before.value !== after.value) moved.push({ product, location, qty: after.qty - before.qty, value: after.value - before.value });
      }
      stock = now;
      return { journal, stock: moved };
    },

    async snapshot(date, skipped) {
      const snap = golden.expected.snapshots[date]!;
      const month = `${date.slice(0, 7)}-01`;
      const gone = golden.expected.events.filter((e) => skipped.has(e.id)).flatMap((e) => e.journal ?? []).filter((l) => l.date <= date);
      const out: string[] = [];

      // Some keys give no list per party. Then the entries of the key say who owes what.
      const perParty = (code: string, key: Record<string, { total: number }> | undefined, sign: number) => {
        const out: Record<string, number> = {};
        const add = (party: string | null, cents: number) => (out[party ?? 'nobody'] = (out[party ?? 'nobody'] ?? 0) + sign * cents);
        if (key) {
          for (const [party, v] of Object.entries(key)) out[party] = v.total;
          for (const l of gone) if (l.account === code) add(l.party, l.credit - l.debit);
        } else {
          for (const e of golden.expected.events) if (!skipped.has(e.id)) for (const l of e.journal ?? []) if (l.account === code && l.date <= date) add(l.party, l.debit - l.credit);
        }
        return out;
      };
      const balances = await sql`
        SELECT a.code, (SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) * 100)::bigint::text AS cents
          FROM journal_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id
         WHERE l.tenant_id = ${tenantId} AND je.voided_at IS NULL AND je.entry_date <= ${date} GROUP BY 1`;
      out.push(...compareBalances('trial balance', expectedTrialBalance(golden, date, skipped), Object.fromEntries(balances.map((r) => [String(r.code), Number(r.cents)]))));

      // What each customer owes and each supplier is owed.
      for (const [what, code, key, sign] of [
        ['receivable from', '1300', snap.arAging, 1],
        ['payable to', '2100', snap.apAging, -1],
      ] as const) {
        const actual = await sql`
          SELECT p.name, (SUM(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END) * 100)::bigint::text AS cents
            FROM journal_lines l JOIN journal_entries je ON je.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id LEFT JOIN parties p ON p.id = l.party_id
           WHERE l.tenant_id = ${tenantId} AND je.voided_at IS NULL AND je.entry_date <= ${date} AND a.code = ${code} GROUP BY 1`;
        out.push(...compareBalances(what, perParty(code, key, sign), Object.fromEntries(actual.map((r) => [String(r.name ?? 'nobody'), sign * Number(r.cents)]))));
      }

      // The same month through BookOne's own reports. Entries of events that were not performed are taken out of the key first.
      const types = new Map(golden.scenario.company.accounts.map((a) => [a.code, a.type]));
      const net = (pick: (code: string) => boolean, from = '') => gone.filter((l) => l.date >= from && pick(l.account)).reduce((s, l) => s + l.debit - l.credit, 0);
      const isType = (...wanted: string[]) => (code: string) => wanted.includes(types.get(code) ?? '');
      // The keys count cash and bank (10xx, 11xx). BookOne's report counts card, gateway and courier clearing (12xx) as well, so the key's own 12xx is added.
      const isCash = (code: string) => /^1[012]/.test(code);
      const card = Object.entries(expectedTrialBalance(golden, date, new Set())).reduce((s, [code, cents]) => s + (code.startsWith('12') ? cents : 0), 0);
      const cardInMonth = golden.expected.events.flatMap((e) => e.journal ?? []).filter((l) => l.account.startsWith('12') && l.date >= month && l.date <= date).reduce((s, l) => s + l.debit - l.credit, 0);
      const expected: ReportFigures = {
        'profit for the month': snap.profitOrLossMonth['Profit for the period']! + net(isType('revenue', 'expense'), month),
        'total assets': snap.financialPosition['Total assets']! - net(isType('asset')),
        'total equity': snap.financialPosition['Total equity']! + net(isType('equity', 'revenue', 'expense')),
        'closing cash': snap.cashFlowMonth['Cash and cash equivalents at the end']! + card - net(isCash),
        'output VAT': (snap.vatMonth?.outputTax ?? 0) + net((c) => c === '2200', month),
        'input VAT': (snap.vatMonth?.inputTax ?? 0) - net((c) => c === '2300', month),
        'customer balances': Object.values(perParty('1300', snap.arAging, 1)).reduce((s, v) => s + v, 0),
        'supplier balances': Object.values(perParty('2100', snap.apAging, -1)).reduce((s, v) => s + v, 0),
      };
      // The opening balances are an entry of 1 April in BookOne; the key starts with them.
      if (Object.keys(golden.expected.snapshots)[0] !== date) {
        expected['net cash from operating activities'] = snap.cashFlowMonth['Net cash from operating activities']! + cardInMonth - net(isCash, month);
      }
      const actual = await input.reports(month, date);
      out.push(...compareBalances('report,', expected, Object.fromEntries(Object.keys(expected).map((k) => [k, actual[k] ?? 0]))));
      return out;
    },
  };
}
