import { createRequire } from 'node:module';
import path from 'node:path';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

// The tools module reads the books through server actions; these tests cover what it offers and its arithmetic, so the
// readers are stubbed and nothing touches a database.
vi.mock('server-only', () => ({}));
vi.mock('@bookone/db', () => ({ pgClient: vi.fn(), withTenantContext: vi.fn() }));
vi.mock('@/app/actions/financial-statements', () => ({ getFinancialStatements: vi.fn() }));
vi.mock('@/app/actions/workspace', () => ({ getReports: vi.fn(), listAccountsWithBalances: vi.fn(), listTransactions: vi.fn() }));
vi.mock('@/app/actions/parties', () => ({ listParties: vi.fn() }));
vi.mock('@/app/actions/commercial-docs', () => ({ getApAgingSummary: vi.fn(), getArAgingSummary: vi.fn() }));
vi.mock('@/app/actions/inventory', () => ({ listStockLevels: vi.fn() }));
vi.mock('@/app/actions/assets', () => ({ listAssets: vi.fn() }));
vi.mock('@/lib/docs-search', () => ({ searchDocs: vi.fn(() => []) }));

const { askBooksTools, ASK_TOOL_NAMES } = await import('@/lib/ai-tools');
const { strictSchema } = await import('../../ai/src/anthropic');
const { toolLabel, toView } = await import('@/lib/ai-view');
const { AiMarkdown, safeHref } = await import('@/components/ai/ai-markdown');

const webRequire = createRequire(path.resolve(__dirname, '../../../apps/web/package.json'));
const { renderToStaticMarkup } = webRequire('react-dom/server') as typeof import('react-dom/server');

function gate(keys: string[], modules = { assets: true, inventory: true, sales: true, purchase: true }) {
  return {
    tenantId: 't1',
    timeZone: 'Asia/Colombo',
    modules,
    access: { allows: (key: string) => keys.includes(key) } as never,
  };
}

const names = (g: ReturnType<typeof gate>) => askBooksTools(g).map((t) => t.name);

describe('Ask the books tools follow the job (AI_AGENTS_DESIGN 5.2)', () => {
  it('a job with no screens gets only arithmetic and the guide', () => {
    expect(names(gate([]))).toEqual(['calculate', 'search_docs']);
  });

  it('reports access offers the statements, not the ledger or parties', () => {
    const n = names(gate(['accounting.reports.read']));
    expect(n).toEqual(expect.arrayContaining(['profit_and_loss', 'balance_sheet', 'cash_flow', 'trial_balance', 'vat_summary']));
    expect(n).not.toContain('account_ledger');
    expect(n).not.toContain('party_balances');
    expect(n).not.toContain('search_transactions');
  });

  it('module tools need the module as well as the permission', () => {
    const keys = ['inventory.levels.read', 'assets.register.read', 'sales.aging.read'];
    expect(names(gate(keys))).toEqual(expect.arrayContaining(['stock_levels', 'assets_summary', 'aging']));
    const off = names(gate(keys, { assets: false, inventory: false, sales: false, purchase: false }));
    expect(off).not.toContain('stock_levels');
    expect(off).not.toContain('assets_summary');
    expect(off).not.toContain('aging');
  });

  it('every tool has a strict schema with every property required', () => {
    const all = askBooksTools(gate(['accounting.reports.read', 'accounting.accounts.read', 'accounting.journal.read', 'accounting.transactions.read', 'parties.customers.read', 'inventory.levels.read', 'assets.register.read', 'sales.aging.read']));
    expect(all.map((t) => t.name).sort()).toEqual([...ASK_TOOL_NAMES].sort());
    for (const t of all) {
      const s = t.inputSchema as { type: string; properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
      expect(s.type, t.name).toBe('object');
      expect(s.additionalProperties, t.name).toBe(false);
      expect([...s.required].sort(), t.name).toEqual(Object.keys(s.properties).sort());
      // What Anthropic receives (strict tools reject numeric, length and pattern constraints with a 400): none left.
      const sent = JSON.stringify(strictSchema(t.inputSchema));
      for (const k of ['minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'maxItems']) expect(sent, `${t.name} ${k}`).not.toContain(`"${k}":`);
    }
  });

  it('nothing the AI can call writes: no bank sessions tool in Release A', () => {
    expect(ASK_TOOL_NAMES).not.toContain('bank_sessions');
  });
});

describe('calculate works in cents', () => {
  const calc = askBooksTools(gate([])).find((t) => t.name === 'calculate')!;
  const run = async (operation: string, values: number[]) => {
    const out = await calc.run({ operation, values } as never);
    return out.isError ? null : (JSON.parse(out.content) as { result: number }).result;
  };

  it('adds without floating point drift', async () => {
    expect(await run('sum', [0.1, 0.2])).toBe(0.3);
    expect(await run('sum', [1234.56, 7890.12, 0.01])).toBe(9124.69);
  });

  it('difference, percent and percent change', async () => {
    expect(await run('difference', [6040, 4534])).toBe(1506);
    expect(await run('percent', [6040, 4534])).toBe(133.22);
    expect(await run('percent_change', [110, 100])).toBe(10);
    expect(await run('percent_change', [-50, -100])).toBe(50);
  });

  it('refuses division by zero and a missing figure', async () => {
    expect(await run('percent', [5, 0])).toBeNull();
    expect(await run('difference', [5])).toBeNull();
  });
});

describe('the panel view of a stored chat', () => {
  it('labels tool calls in plain words', () => {
    expect(toolLabel('profit_and_loss', { period: 'this_month' })).toMatch(/profit and loss/i);
    expect(toolLabel('party_balances', { side: 'vendors' })).toMatch(/suppliers/);
    expect(toolLabel('calculate', { operation: 'sum', values: [1] })).toMatch(/sum$/);
    expect(toolLabel('unknown_tool', {})).toBe('Used unknown tool');
  });

  it('attaches results to chips, joins a tool loop into one answer and drops reasoning', () => {
    const view = toView([
      { id: 'm1', role: 'user', content: [{ type: 'text', text: 'Profit?' }], model: null },
      {
        id: 'm2',
        role: 'assistant',
        model: 'm',
        content: [
          { type: 'thinking', text: 'secret', signature: 's' } as never,
          { type: 'text', text: 'Reading. ' },
          { type: 'tool_call', id: 'c1', name: 'profit_and_loss', input: { period: 'this_month' } },
        ],
      },
      { id: 'm3', role: 'tool', model: null, content: [{ type: 'tool_result', id: 'c1', content: '{"profit":6040}' }] },
      { id: 'm4', role: 'assistant', model: 'm', content: [{ type: 'text', text: 'Profit is LKR 6,040.00.' }] },
    ]);
    expect(view).toHaveLength(2);
    expect(view[0]).toMatchObject({ kind: 'user', text: 'Profit?' });
    const answer = view[1] as Extract<(typeof view)[number], { kind: 'assistant' }>;
    expect(answer.id).toBe('m2');
    expect(answer.parts.map((p) => p.type)).toEqual(['text', 'tool', 'text']);
    expect(JSON.stringify(answer)).not.toContain('secret');
    const chip = answer.parts.find((p) => p.type === 'tool');
    expect(chip?.type === 'tool' && chip.chip.preview).toBe('{"profit":6040}');
  });
});

describe('answers render as safe Markdown', () => {
  const html = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, { text }));

  it('follows only same-site paths and https links', () => {
    expect(safeHref('/reports?r=pl')).toEqual({ href: '/reports?r=pl', internal: true });
    expect(safeHref('https://ird.gov.lk')).toEqual({ href: 'https://ird.gov.lk', internal: false });
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('data:text/html,x')).toBeNull();
  });

  it('a bad link shows as text and raw HTML is escaped', () => {
    const out = html('[click](javascript:alert(1)) <img src=x onerror=alert(1)>');
    expect(out).not.toContain('href="javascript');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('tables right-align figures', () => {
    const out = html('| Line | Amount |\n|---|---|\n| Revenue | 4,534.00 |');
    expect(out).toContain('<table');
    expect(out).toMatch(/class="num"[^>]*>4,534.00</);
  });
});
