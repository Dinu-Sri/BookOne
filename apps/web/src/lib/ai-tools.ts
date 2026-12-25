import 'server-only';

/**
 * Ask the books tools (docs/AI_AGENTS_DESIGN.md section 4.2). Read only. Each tool calls the same server function its screen
 * uses, in the company's context, and is offered to the model only when this person's job may read that screen. Each run
 * checks the permission again, because several report functions leave the check to their page.
 *
 * What a tool returns is what the model sees: figures, names and dates, never phone numbers, emails or addresses
 * (section 9). Every result carries the screen it came from, so the answer can link to it.
 */
import { pgClient, withTenantContext } from '@bookone/db';
import type { JsonSchema, Tool, ToolOutput } from '@bookone/ai';
import type { LoadedAccess } from '@bookone/auth';
import { getFinancialStatements } from '@/app/actions/financial-statements';
import { getReports, listAccountsWithBalances, listTransactions } from '@/app/actions/workspace';
import { listParties } from '@/app/actions/parties';
import { getApAgingSummary, getArAgingSummary } from '@/app/actions/commercial-docs';
import { listStockLevels } from '@/app/actions/inventory';
import { listAssets } from '@/app/actions/assets';
import { normalizePeriodToken, resolvePeriodBounds } from '@/lib/period-range';
import { searchDocs } from '@/lib/docs-search';

export type ToolGate = {
  tenantId: string;
  access: LoadedAccess;
  modules: { assets: boolean; inventory: boolean; sales: boolean; purchase: boolean };
  timeZone: string;
};

type Def = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** The read permission the screen behind this tool needs. */
  allowed: (g: ToolGate) => boolean;
  run: (input: Record<string, unknown>, g: ToolGate) => Promise<ToolOutput>;
};

const PERIOD: JsonSchema = {
  type: 'string',
  description:
    'Period: this_month, last_month, mtd, qtd, ytd, this_fy, last_fy (financial year starts in April), all, a month as YYYY-MM, or a range as YYYY-MM-DD_YYYY-MM-DD.',
};
const DATE_OR_NULL: JsonSchema = { type: ['string', 'null'], description: 'A date as YYYY-MM-DD, or null for today.' };
const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const r2 = (n: number) => Math.round(n * 100) / 100;
const can = (g: ToolGate, key: string) => g.access.allows(key, 'read');
const out = (data: unknown, summary: string): ToolOutput => ({ content: JSON.stringify(data), summary });
const denied = (): ToolOutput => ({ content: 'This person may not read that screen.', isError: true, summary: 'Not allowed' });

function period(raw: unknown, g: ToolGate) {
  const token = normalizePeriodToken(typeof raw === 'string' ? raw.trim() : 'this_month');
  const b = resolvePeriodBounds(token, { timeZone: g.timeZone });
  return { token, from: b.from, to: b.to, label: b.label };
}

const inCtx = <T>(g: ToolGate, fn: () => Promise<T>) => withTenantContext(g.tenantId, fn);

function statementTool(name: string, id: 'profit_or_loss' | 'financial_position' | 'cash_flows', what: string): Def {
  return {
    name,
    description: `The company's ${what} for a period, line by line with the previous period for comparison, from Reports.`,
    inputSchema: obj({ period: PERIOD }),
    allowed: (g) => can(g, 'accounting.reports.read'),
    async run(input, g) {
      if (!can(g, 'accounting.reports.read')) return denied();
      const p = period(input.period, g);
      const pack = await inCtx(g, () => getFinancialStatements(p.token));
      const st = [pack.profitOrLoss, pack.financialPosition, pack.cashFlows].find((s) => s.id === id);
      const lines = (st?.lines ?? [])
        .filter((l) => l.kind !== 'heading' || l.amount !== 0)
        .map((l) => ({ label: l.label, kind: l.kind, amount: r2(l.amount), compare: l.compare === null ? null : r2(l.compare) }));
      return out(
        {
          statement: st?.title ?? what,
          standard: pack.standard.short,
          period: pack.period.label,
          from: pack.period.from,
          to: pack.period.to,
          compare: pack.compare?.label ?? null,
          currency: pack.currency,
          lines,
          checks: (st?.checks ?? []).filter((c) => !c.ok).map((c) => ({ label: c.label, difference: r2(c.difference) })),
          link: `/reports?period=${encodeURIComponent(p.token)}`,
        },
        `${st?.title ?? what}, ${pack.period.label}`,
      );
    },
  };
}

const DEFS: Def[] = [
  statementTool('profit_and_loss', 'profit_or_loss', 'profit and loss (income statement)'),
  statementTool('balance_sheet', 'financial_position', 'balance sheet (statement of financial position) at the end of the period'),
  statementTool('cash_flow', 'cash_flows', 'cash flow statement'),
  {
    name: 'trial_balance',
    description: 'Trial balance: every account with its debit or credit balance at the end of the period. Also gives the VAT summary for the period.',
    inputSchema: obj({ period: PERIOD }),
    allowed: (g) => can(g, 'accounting.reports.read'),
    async run(input, g) {
      if (!can(g, 'accounting.reports.read')) return denied();
      const p = period(input.period, g);
      const data = await inCtx(g, () => getReports(p.token));
      const rows = data.trialBalance
        .filter((r) => Math.abs(r.debit) > 0.004 || Math.abs(r.credit) > 0.004)
        .map((r) => ({ code: r.accountCode, name: r.accountName, type: r.type, debit: r2(r.debit), credit: r2(r.credit) }));
      return out(
        {
          period: p.label,
          as_at: p.to,
          rows,
          total_debit: r2(rows.reduce((s, r) => s + r.debit, 0)),
          total_credit: r2(rows.reduce((s, r) => s + r.credit, 0)),
          vat: { output_vat: r2(data.vat.outputVat), input_vat: r2(data.vat.inputVat), net_payable: r2(data.vat.netPayable) },
          link: `/reports?period=${encodeURIComponent(p.token)}`,
        },
        `${rows.length} accounts, ${p.label}`,
      );
    },
  },
  {
    name: 'vat_summary',
    description: 'VAT for a period: output VAT, input VAT and the net VAT payable (from the VAT accounts), from Reports.',
    inputSchema: obj({ period: PERIOD }),
    allowed: (g) => can(g, 'accounting.reports.read'),
    async run(input, g) {
      if (!can(g, 'accounting.reports.read')) return denied();
      const p = period(input.period, g);
      const v = (await inCtx(g, () => getReports(p.token))).vat;
      return out(
        {
          period: p.label,
          output_vat: r2(v.outputVat),
          input_vat: r2(v.inputVat),
          net_payable: r2(v.netPayable),
          note: v.disclaimer,
          link: `/reports?period=${encodeURIComponent(p.token)}`,
        },
        `VAT, ${p.label}`,
      );
    },
  },
  {
    name: 'find_accounts',
    description: 'Find accounts in the chart of accounts by code or words in the name, with their balance today. Use it to get the code for account_ledger.',
    inputSchema: obj({ text: { type: 'string', description: 'Code or words, e.g. "bank charges" or "6500".' } }),
    allowed: (g) => can(g, 'accounting.accounts.read'),
    async run(input, g) {
      if (!can(g, 'accounting.accounts.read')) return denied();
      const words = String(input.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const all = await inCtx(g, () => listAccountsWithBalances());
      const hits = all
        .filter((a) => a.isActive !== '0')
        .filter((a) => words.every((w) => a.code.toLowerCase().includes(w) || a.name.toLowerCase().includes(w)))
        .slice(0, 25)
        .map((a) => ({ code: a.code, name: a.name, type: a.type, balance: r2(a.balance) }));
      return out({ accounts: hits, more: hits.length === 25, link: '/accounts' }, `${hits.length} accounts`);
    },
  },
  {
    name: 'account_ledger',
    description:
      "One account's lines for a period, oldest first, with the opening balance and running balance (debits positive for debit-normal accounts). 50 lines a page.",
    inputSchema: obj({
      account: { type: 'string', description: 'The account code (use find_accounts first if you only know the name).' },
      period: PERIOD,
      page: { type: 'integer', minimum: 1, maximum: 200, description: 'Page number, 1 first.' },
    }),
    allowed: (g) => can(g, 'accounting.journal.read') || can(g, 'accounting.accounts.read'),
    async run(input, g) {
      if (!(can(g, 'accounting.journal.read') || can(g, 'accounting.accounts.read'))) return denied();
      const p = period(input.period, g);
      const page = Math.max(1, Math.min(200, Number(input.page) || 1));
      const code = String(input.account ?? '').trim();
      return inCtx(g, async () => {
        const q = pgClient();
        const [acct] = await q<{ id: string; code: string; name: string; normal_side: string }[]>`
          SELECT id, code, name, normal_side FROM accounts WHERE tenant_id = ${g.tenantId} AND code = ${code} AND voided_at IS NULL`;
        if (!acct) return { content: `No account with code ${code}. Use find_accounts.`, isError: true, summary: 'Account not found' };
        const sign = acct.normal_side === 'credit' ? -1 : 1;
        const signed = q`CASE WHEN l.side = 'debit' THEN l.amount::numeric ELSE -l.amount::numeric END`;
        const [open] = p.from
          ? await q<{ s: string }[]>`
              SELECT coalesce(sum(${signed}), 0) AS s FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
               WHERE l.account_id = ${acct.id} AND l.voided_at IS NULL AND e.voided_at IS NULL AND e.entry_date < ${p.from}`
          : [{ s: '0' }];
        const window = q`l.account_id = ${acct.id} AND l.voided_at IS NULL AND e.voided_at IS NULL
                         ${p.from ? q`AND e.entry_date >= ${p.from}` : q``} ${p.to ? q`AND e.entry_date <= ${p.to}` : q``}`;
        const [tot] = await q<{ n: number; s: string }[]>`
          SELECT count(*)::int AS n, coalesce(sum(${signed}), 0) AS s
            FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id WHERE ${window}`;
        const before = await q<{ s: string }[]>`
          SELECT coalesce(sum(x.v), 0) AS s FROM (
            SELECT ${signed} AS v FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
             WHERE ${window} ORDER BY e.entry_date, e.created_at, l.id LIMIT ${(page - 1) * 50}) x`;
        const rows = await q<{ entry_date: string; memo: string | null; entry_memo: string; side: string; amount: string; v: string }[]>`
          SELECT e.entry_date, l.memo, e.memo AS entry_memo, l.side, l.amount, ${signed} AS v
            FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id
           WHERE ${window} ORDER BY e.entry_date, e.created_at, l.id LIMIT 50 OFFSET ${(page - 1) * 50}`;
        const opening = Number(open?.s ?? 0) * sign;
        let running = opening + Number(before[0]?.s ?? 0) * sign;
        const lines = rows.map((r) => {
          running += Number(r.v) * sign;
          return { date: r.entry_date, memo: (r.memo || r.entry_memo).slice(0, 160), side: r.side, amount: r2(Number(r.amount)), balance: r2(running) };
        });
        const total = Number(tot?.n ?? 0);
        return out(
          {
            account: `${acct.code} ${acct.name}`,
            period: p.label,
            opening_balance: r2(opening),
            movement: r2(Number(tot?.s ?? 0) * sign),
            closing_balance: r2(opening + Number(tot?.s ?? 0) * sign),
            line_count: total,
            page,
            pages: Math.max(1, Math.ceil(total / 50)),
            lines,
            link: `/journal?period=${encodeURIComponent(p.token)}`,
          },
          `${acct.code} ${acct.name}: ${total} lines, ${p.label}`,
        );
      });
    },
  },
  {
    name: 'search_transactions',
    description: 'Find transactions in a period by words in the party, description or category. Returns up to 40, newest first, with the total.',
    inputSchema: obj({ text: { type: 'string', description: 'Words to find; empty for all.' }, period: PERIOD }),
    allowed: (g) => can(g, 'accounting.transactions.read'),
    async run(input, g) {
      if (!can(g, 'accounting.transactions.read')) return denied();
      const p = period(input.period, g);
      const rows = await inCtx(g, () => listTransactions({ period: p.token, q: String(input.text ?? '').trim() || undefined }));
      const list = rows.slice(0, 40).map((t) => ({
        date: t.date,
        party: t.party,
        description: (t.description ?? '').slice(0, 120),
        direction: t.direction,
        category: t.categoryName,
        amount: r2(Number(t.amount)),
        account: t.paymentAccountName,
      }));
      const sum = (dir: string) => r2(rows.filter((t) => t.direction === dir).reduce((s, t) => s + Number(t.amount), 0));
      return out(
        { period: p.label, count: rows.length, total_in: sum('in'), total_out: sum('out'), transactions: list, more: rows.length > 40, link: `/transactions?period=${encodeURIComponent(p.token)}` },
        `${rows.length} transactions, ${p.label}`,
      );
    },
  },
  {
    name: 'party_balances',
    description: 'Customers or suppliers with what they owe or are owed today, largest first. Optional words to find one by name.',
    inputSchema: obj({
      side: { type: 'string', enum: ['customers', 'vendors'], description: 'customers or vendors (suppliers).' },
      text: { type: ['string', 'null'], description: 'Words in the name, or null for all with a balance.' },
    }),
    allowed: (g) => can(g, 'parties.customers.read') || can(g, 'parties.vendors.read'),
    async run(input, g) {
      const vendors = input.side === 'vendors';
      if (!can(g, vendors ? 'parties.vendors.read' : 'parties.customers.read')) return denied();
      const rows = await inCtx(g, () =>
        listParties({ kind: vendors ? 'vendor' : 'customer', q: typeof input.text === 'string' ? input.text : undefined, hasBalance: input.text ? 'all' : 'yes' }),
      );
      const list = rows
        .map((r) => {
          const x = r as unknown as { name: string; displayName: string | null; openReceivable?: number; openPayable?: number; openBalance?: number; lastActivity?: string | null };
          return { name: x.displayName || x.name, balance: r2(Number(vendors ? (x.openPayable ?? x.openBalance ?? 0) : (x.openReceivable ?? x.openBalance ?? 0))), last_activity: x.lastActivity ?? null };
        })
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 30);
      return out(
        { side: vendors ? 'suppliers' : 'customers', count: rows.length, total: r2(list.reduce((s, r) => s + r.balance, 0)), parties: list, more: rows.length > 30, link: vendors ? '/parties/vendors' : '/parties/customers' },
        `${rows.length} ${vendors ? 'suppliers' : 'customers'}`,
      );
    },
  },
  {
    name: 'aging',
    description: 'Unpaid customer invoices (receivables) or supplier bills (payables) by how overdue they are, as at a date: totals per bucket and the largest items.',
    inputSchema: obj({
      side: { type: 'string', enum: ['customers', 'vendors'], description: 'customers (receivables) or vendors (payables).' },
      as_of: DATE_OR_NULL,
    }),
    allowed: (g) => (g.modules.sales && can(g, 'sales.aging.read')) || (g.modules.purchase && can(g, 'purchase.aging.read')),
    async run(input, g) {
      const vendors = input.side === 'vendors';
      if (!can(g, vendors ? 'purchase.aging.read' : 'sales.aging.read')) return denied();
      const asOf = typeof input.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.as_of) ? input.as_of : undefined;
      const s = await inCtx(g, () => (vendors ? getApAgingSummary(asOf) : getArAgingSummary(asOf)));
      const items = [...s.rows]
        .sort((a, b) => b.balanceDue - a.balanceDue)
        .slice(0, 25)
        .map((r) => ({ number: r.documentNumber, party: r.partyName, issued: r.issueDate, due: r.dueDate, balance_due: r2(r.balanceDue), days_past_due: r.daysPastDue, bucket: r.bucket }));
      const t = s.totals;
      return out(
        {
          side: vendors ? 'payables' : 'receivables',
          as_at: asOf ?? 'today',
          totals: { current: r2(t.current), days_1_30: r2(t.d1_30), days_31_60: r2(t.d31_60), days_61_90: r2(t.d61_90), over_90: r2(t.d90_plus) },
          grand_total: r2(s.grandTotal),
          open_items: s.rows.length,
          largest: items,
          link: vendors ? '/purchase/aging' : '/sales/aging',
        },
        `${vendors ? 'Payables' : 'Receivables'} aging, ${s.rows.length} open`,
      );
    },
  },
  {
    name: 'stock_levels',
    description: 'Stock on hand by product and location with value and reorder status. Optional words to find products.',
    inputSchema: obj({ text: { type: ['string', 'null'], description: 'Words in the product name or SKU, or null for all.' } }),
    allowed: (g) => g.modules.inventory && can(g, 'inventory.levels.read'),
    async run(input, g) {
      if (!can(g, 'inventory.levels.read')) return denied();
      const rows = await inCtx(g, () => listStockLevels({ q: typeof input.text === 'string' ? input.text : undefined }));
      const list = rows.slice(0, 40).map((r) => ({
        sku: r.sku,
        product: r.name,
        location: r.locationName,
        on_hand: r.qtyOnHand,
        available: r.qtyAvailable,
        value: r2(Number(r.stockValue)),
        below_reorder: Boolean(r.belowReorder),
      }));
      return out(
        { count: rows.length, total_value: r2(rows.reduce((s, r) => s + Number(r.stockValue), 0)), below_reorder: rows.filter((r) => r.belowReorder).length, items: list, more: rows.length > 40, link: '/inventory/levels' },
        `${rows.length} stock lines`,
      );
    },
  },
  {
    name: 'assets_summary',
    description: 'Fixed assets in use: cost, depreciation to date and book value, in total, by category, and the largest assets.',
    inputSchema: obj({ category: { type: ['string', 'null'], description: 'Words in a category name, or null for all.' } }),
    allowed: (g) => g.modules.assets && can(g, 'assets.register.read'),
    async run(input, g) {
      if (!can(g, 'assets.register.read')) return denied();
      const data = await inCtx(g, () => listAssets());
      const want = typeof input.category === 'string' ? input.category.toLowerCase() : '';
      const active = data.assets.filter((a) => a.status === 'active' && (!want || a.category.toLowerCase().includes(want)));
      const now = (a: (typeof active)[number]) => (a as unknown as { now: { cost: number; accumulated: number; bookValue: number } }).now;
      const byCat = new Map<string, { count: number; cost: number; depreciation: number; book_value: number }>();
      for (const a of active) {
        const c = byCat.get(a.category) ?? { count: 0, cost: 0, depreciation: 0, book_value: 0 };
        c.count += 1;
        c.cost += now(a).cost;
        c.depreciation += now(a).accumulated;
        c.book_value += now(a).bookValue;
        byCat.set(a.category, c);
      }
      const categories = [...byCat.entries()].map(([name, c]) => ({ name, count: c.count, cost: r2(c.cost), depreciation: r2(c.depreciation), book_value: r2(c.book_value) }));
      return out(
        {
          count: active.length,
          cost: r2(categories.reduce((s, c) => s + c.cost, 0)),
          depreciation: r2(categories.reduce((s, c) => s + c.depreciation, 0)),
          book_value: r2(categories.reduce((s, c) => s + c.book_value, 0)),
          categories,
          largest: [...active].sort((a, b) => now(b).bookValue - now(a).bookValue).slice(0, 15).map((a) => ({ tag: a.tag, name: a.name, category: a.category, book_value: r2(now(a).bookValue) })),
          link: '/assets',
        },
        `${active.length} assets`,
      );
    },
  },
  {
    name: 'calculate',
    description: 'Exact arithmetic on figures from other tools: sum, difference (a minus b), percent (a as a percent of b) or percent_change (from b to a). Always use it instead of doing sums yourself.',
    inputSchema: obj({
      operation: { type: 'string', enum: ['sum', 'difference', 'percent', 'percent_change'] },
      values: { type: 'array', items: { type: 'number' }, description: 'For sum: the figures. For the others: [a, b].' },
    }),
    allowed: () => true,
    async run(input) {
      const v = Array.isArray(input.values) ? input.values.map(Number).filter(Number.isFinite) : [];
      const cents = (n: number) => Math.round(n * 100);
      const op = String(input.operation);
      let result: number | null = null;
      if (op === 'sum') result = v.reduce((s, n) => s + cents(n), 0) / 100;
      else if (v.length === 2) {
        const [a, b] = v as [number, number];
        if (op === 'difference') result = (cents(a) - cents(b)) / 100;
        if (op === 'percent') result = b === 0 ? null : r2((a / b) * 100);
        if (op === 'percent_change') result = b === 0 ? null : r2(((a - b) / Math.abs(b)) * 100);
      }
      if (result === null) return { content: 'Cannot work that out (give two figures, and b must not be zero).', isError: true, summary: 'Not calculated' };
      return out({ operation: op, values: v, result }, `${op} = ${result}`);
    },
  },
  {
    name: 'search_docs',
    description: 'Search the BookOne user guide for how to do something in BookOne. Returns matching sections with links.',
    inputSchema: obj({ query: { type: 'string' } }),
    allowed: () => true,
    async run(input) {
      const hits = searchDocs(String(input.query ?? ''), 6);
      return out({ results: hits }, `${hits.length} guide sections`);
    },
  },
];

/** The tools this person may use, ready for the harness. */
export function askBooksTools(g: ToolGate): Tool[] {
  return DEFS.filter((d) => d.allowed(g)).map((d) => ({
    name: d.name,
    description: d.description,
    inputSchema: d.inputSchema,
    run: (input: never) => d.run(input as Record<string, unknown>, g),
  }));
}

export const ASK_TOOL_NAMES = DEFS.map((d) => d.name);
