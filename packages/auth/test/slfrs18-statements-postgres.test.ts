import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The accounting standard of the statements against Postgres (docs/SLFRS18_PRESENTATION_DESIGN.md, migration 119): the setting
 * decides the layout by financial year, a confirmed category moves an account, and no profit changes.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined }));
vi.mock('@/lib/dimension-scope', () => ({ assertDimensionScope: async () => undefined, currentDimensionScope: async () => ({}) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const key = () => randomUUID();
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd as never;
};

describe.skipIf(!runPg)('statements under SLFRS 18', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const id: Record<string, string> = {};
  const post = async (date: string, lines: [string, 'debit' | 'credit', string][]) => {
    const r = await (await actions('general-journal')).postJournalEntry!({
      operationKey: key(), date, reason: 'ZZ-TEST year',
      lines: lines.map(([code, side, amount]) => ({ accountId: id[code], debit: side === 'debit' ? amount : '', credit: side === 'credit' ? amount : '' })),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const statements = async () => (await actions('financial-statements')).getFinancialStatements!('2026-04-01_2027-03-31' as never);
  const figure = (s: any, line: string) => s.lines.find((l: any) => l.key === line);
  const save = async (values: Record<string, string>) => (await actions('statement-settings')).saveStatementSettingsAction!(form({ financeBusiness: '0', earlyFrom: '', ...values }));

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    for (const [code, name, type, side] of [['4391', 'ZZ Consulting', 'revenue', 'credit'], ['4392', 'ZZ Bank Interest Received', 'revenue', 'credit'], ['6991', 'ZZ Loan Interest', 'expense', 'debit'], ['6992', 'ZZ Bank Charges', 'expense', 'debit'], ['2991', 'ZZ Clearing', 'liability', 'credit']]) {
      const [row] = await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side) VALUES (${who.tenantId}, ${code!}, ${name!}, ${type!}, ${side!}) RETURNING id`;
      id[code!] = row!.id;
    }
    // Last year half of this year. This year: 1,000 consulting, 60 interest received, 200 loan interest, 40 bank charges. Profit 820.
    await post('2025-06-10', [['4391', 'credit', '500'], ['4392', 'credit', '30'], ['6991', 'debit', '100'], ['6992', 'debit', '20'], ['2991', 'debit', '410']]);
    await post('2026-06-10', [['4391', 'credit', '1000'], ['4392', 'credit', '60'], ['6991', 'debit', '200'], ['6992', 'debit', '40'], ['2991', 'debit', '820']]);
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) await (await import('../../../scripts/coreguard/seed')).cleanupPilotSeed(databaseUrl, seed);
  }, 120_000);

  it('keeps the layout of SLFRS for SMEs until the company chooses another', async () => {
    const pack = await statements();
    expect(pack).toMatchObject({ layout: 'classic', standard: { short: 'SLFRS for SMEs' }, restated: null });
    expect(figure(pack.profitOrLoss, 'profit_before_financing_and_tax')).toBeUndefined();
    expect(figure(pack.profitOrLoss, 'profit_for_period')).toMatchObject({ amount: 820, compare: 410 });
  });

  it('keeps LKAS 1 for a year that begins before 2027, unless the company begins early', async () => {
    expect(await save({ standard: 'slfrs' })).toMatchObject({ ok: true });
    expect(await statements()).toMatchObject({ layout: 'classic', standard: { short: 'LKAS 1' } });
    expect(await save({ standard: 'slfrs', earlyFrom: '2026-05-01' })).toMatchObject({ ok: false });
    expect(await save({ standard: 'slfrs', earlyFrom: '2026-04-01' })).toMatchObject({ ok: true });
  });

  it('shows the new subtotals, the same profit, and last year restated', async () => {
    const pack = await statements();
    expect(pack).toMatchObject({ layout: 'slfrs18', standard: { short: 'SLFRS 18' } });
    const pl = pack.profitOrLoss;
    expect(figure(pl, 'operating_profit')).toMatchObject({ amount: 960, compare: 480 });
    expect(figure(pl, 'profit_before_financing_and_tax')).toMatchObject({ amount: 1020, compare: 510 });
    expect(figure(pl, 'profit_for_period')).toMatchObject({ amount: 820, compare: 410 });
    expect(pl.checks.every((c: any) => c.ok)).toBe(true);
    expect(pack.restated.sameProfit).toBe(true);
    expect(pack.restated.changes.map((c: any) => [c.code, c.amount])).toEqual([['4392', 30], ['6991', -100], ['6992', -20]]);
    const split = await (await actions('profit-parts')).getProfitSplit!({ period: '2026-04-01_2027-03-31', by: 'location', filter: { location: null, brand: null, department: null } } as never);
    expect(split.lines.find((l: any) => l.key === 'profit_before_financing_and_tax').total).toBe(1020);
    expect(split.checks.every((c: any) => c.ok)).toBe(true);
  });

  it('moves an account when a person confirms another category, and the profit stays', async () => {
    const settings = await actions('statement-settings');
    const row = async (code: string) => (await settings.getStatementAdmin!()).accounts.find((a: any) => a.code === code);
    expect(await row('6992')).toMatchObject({ saved: null, proposed: 'operating', sure: false });
    expect(await settings.saveCategoryAction!(form({ id: id['6992']!, category: 'financing' }))).toMatchObject({ ok: true });
    const pl = (await statements()).profitOrLoss;
    expect(figure(pl, 'operating_profit').amount).toBe(1000);
    expect(figure(pl, 'profit_for_period').amount).toBe(820);
    expect(await settings.saveCategoryAction!(form({ id: id['2991']!, category: 'financing' }))).toMatchObject({ ok: false, error: 'Choose an income or expense account.' });
    // Only the clear ones are confirmed together.
    expect(await settings.confirmSureCategoriesAction!()).toMatchObject({ ok: true });
    expect(await row('6991')).toMatchObject({ saved: 'financing' });
    expect((await settings.getStatementAdmin!()).accounts.filter((a: any) => !a.saved).every((a: any) => !a.sure)).toBe(true);
  });

  it('does not present SLFRS 18 for a lending business, and forgets the early start', async () => {
    expect(await save({ standard: 'slfrs', financeBusiness: '1', earlyFrom: '2026-04-01' })).toMatchObject({ ok: true });
    expect(await statements()).toMatchObject({ layout: 'classic', restated: null });
    expect((await sql`SELECT early_from, finance_business FROM statement_settings WHERE tenant_id = ${who.tenantId}`)[0]).toMatchObject({ early_from: null, finance_business: true });
  });
});
