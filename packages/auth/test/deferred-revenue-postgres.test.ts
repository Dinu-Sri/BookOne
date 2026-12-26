import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { addMonths } from '@bookone/accounting';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sriLankaMonth } from '../../../apps/web/src/lib/sri-lanka-day';

/**
 * Income earned over time against Postgres (docs/DEFERRED_REVENUE_DESIGN.md, roadmap 6), through the real actions with the real permission
 * checks: an invoice credits the promise and not income, months are released in order and once, a month closes only after its release, the
 * newest release can be undone, a credit note takes back what was never earned, and nothing reverses behind its back.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Deferred' }, session: { id: `cg-sess-${who.email}` } }) } } }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => undefined }) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
/** Months counted from this one: at(-4) is four months ago, so every release below is of a month that ended. */
const at = (n: number) => addMonths(sriLankaMonth(), n);
const last = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

describe.skipIf(!runPg)('income earned over time', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  let userId: string;
  const support = randomUUID();

  const line = (description: string, unitPrice: number, more = {}) => ({ description, quantity: 1, unitPrice, accountCode: '4010', ...more });
  const document = async (documentType: string, issueDate: string, lines: object[], more = {}) =>
    (await actions('commercial-docs')).createCommercialDocument!({ documentType, partyName: 'ZZ-TEST Retail Chain', issueDate, invoiceKind: 'tax_invoice', idempotencyKey: randomUUID(), lines, ...more } as never);
  const invoice = async (issueDate: string, lines: object[], more = {}): Promise<string> => {
    const r = await document('sales_invoice', issueDate, lines, more);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.id;
  };
  const txOf = async (id: string) => String((await sql`SELECT transaction_id FROM business_documents WHERE id = ${id}`)[0]!.transaction_id);
  const entryOf = async (tx: string) =>
    (await sql`SELECT a.code, l.side, l.amount::text FROM journal_entries je JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id
      WHERE je.transaction_id = ${tx} ORDER BY a.code, l.side, l.amount`).map((r) => `${r.code} ${r.side} ${r.amount}`);
  const register = async (documentId?: string) => {
    const { schedules } = await import('../../../apps/web/src/lib/deferred-revenue');
    const { withTenantContext } = await import('@bookone/db');
    return withTenantContext(tenantId, () => schedules(tenantId, { documentId }));
  };
  const next = async () => (await import('../../../apps/web/src/lib/deferred-revenue')).nextRelease(await register());
  const release = async (month: string, operationKey: string = randomUUID()) => (await actions('deferred-revenue')).releaseRevenue!({ month, operationKey } as never);
  const lastRun = async () => String((await sql`SELECT transaction_id FROM deferred_revenue_releases WHERE tenant_id = ${tenantId} AND kind = 'release' AND is_live ORDER BY created_at DESC LIMIT 1`)[0]!.transaction_id);
  const reverse = async (tx: string) => (await actions('record-entry')).reverseTransactionById!(tx as never, randomUUID() as never);
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: ${r.error}`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.email = seed.companies.alpha.owner.email;
    userId = seed.companies.alpha.owner.id;
    tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true })} WHERE id = ${tenantId}`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, '1', '18')`;
    const { classifiedSeedValues } = await import('@bookone/accounting');
    const s = classifiedSeedValues({ code: '4010', name: 'Subscription revenue', type: 'revenue' } as never);
    await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side, subtype, purpose, is_group, is_system, is_contra, cash_flow_class, liquidity, reconcilable, control_role, is_active, version)
      SELECT ${tenantId}, ${s.code}, ${s.name}, ${s.type}, ${s.normalSide}, ${s.subtype}, ${s.purpose}, '0', '0', ${s.isContra}, ${s.cashFlowClass}, ${s.liquidity}, ${s.reconcilable}, ${s.controlRole}, '1', 1
       WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE tenant_id = ${tenantId} AND code = '4010')`;
    await sql`INSERT INTO inventory_products (id, tenant_id, sku, name, product_type, sell_price, tax_status, revenue_account_code, earn_over_months)
      VALUES (${support}, ${tenantId}, 'SUP-6', 'ZZ-TEST support', 'service', '600', 'standard', '4010', 6)`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 60_000);

  let year: string;
  it('an invoice for a year credits the promise, the customer owes all of it, and VAT is due now', async () => {
    year = await invoice(`${at(-4)}-05`, [line('ZZ-TEST subscription', 360_000, { earnOver: { firstMonth: at(-4), months: 12 } }), line('ZZ-TEST set-up', 1000)]);
    expect(await entryOf(await txOf(year))).toEqual(['1300 debit 425980.00', '2200 credit 64980.00', '2420 credit 360000.00', '4010 credit 1000.00']);
    expect(await register(year)).toMatchObject([{ firstMonth: at(-4), months: 12, amount: 36_000_000, left: 36_000_000, state: 'earning', customer: 'ZZ-TEST Retail Chain', income: { code: '4010' }, deferral: { code: '2420', name: 'Deferred revenue' } }]);
  });

  it('a product that is earned over months does so by itself; the form can say no; goods never are', async () => {
    const auto = await invoice(`${at(-3)}-10`, [{ productId: support, description: 'ZZ-TEST support', quantity: 1, unitPrice: 600 }]);
    expect(await register(auto)).toMatchObject([{ firstMonth: at(-3), months: 6, amount: 60_000 }]);
    const once = await invoice(`${at(-3)}-10`, [{ productId: support, description: 'ZZ-TEST support', quantity: 1, unitPrice: 600, earnOver: null }]);
    expect(await register(once)).toEqual([]);
    for (const [months, message] of [[1, /2 to 120 months/], [121, /2 to 120 months/]] as const)
      expect((await document('sales_invoice', `${at(-3)}-10`, [line('ZZ-TEST wrong', 100, { earnOver: { firstMonth: at(-3), months } })])).error).toMatch(message);
    expect((await document('sales_invoice', `${at(-3)}-10`, [line('ZZ-TEST wrong account', 100, { accountCode: '6800', earnOver: { firstMonth: at(-3), months: 3 } })])).error).toMatch(/income account/);
  });

  it('a header discount and two lines are shared to the cent', async () => {
    const id = await invoice(`${at(-3)}-12`, [line('ZZ-TEST A', 100.01, { earnOver: { firstMonth: at(-3), months: 3 } }), line('ZZ-TEST B', 33.33, { earnOver: { firstMonth: at(-2), months: 2 } }), line('ZZ-TEST C', 50)], { headerDiscount: 7.77 });
    const credited = (await entryOf(await txOf(id))).find((e) => e.startsWith('2420'))!.split(' ')[2];
    expect((await register(id)).reduce((t, s) => t + s.amount, 0)).toBe(Math.round(Number(credited) * 100));
  });

  it('a month is released once, in order, with one pair of lines for each invoice line', async () => {
    expect((await next()).month).toBe(at(-4));
    expect((await release(at(-3))).error).toMatch(/months are posted in order/);
    expect((await release(at(0))).error).toMatch(/months are posted in order|has not ended/);
    const key = randomUUID();
    const first = await release(at(-4), key);
    expect(first, JSON.stringify(first)).toMatchObject({ ok: true });
    expect(await release(at(-4), key)).toEqual(first);
    expect((await release(at(-4))).error).toMatch(/Nothing to release|months are posted in order/);
    const tx = await lastRun();
    expect(await entryOf(tx)).toEqual(['2420 debit 30000.00', '4010 credit 30000.00']);
    expect((await sql`SELECT date FROM transactions WHERE id = ${tx}`)[0]!.date).toBe(last(at(-4)));
  });

  it('a month closes only after its revenue is released', async () => {
    const { closeMonth } = await actions('period-close');
    expect((await closeMonth!(at(-3) as never)).error).toMatch(/Release deferred revenue for/);
    expect(await release(at(-3))).toMatchObject({ ok: true });
    expect((await findings()).filter((f) => /CG-A1[45]/.test(f))).toEqual([]);
  });

  it('only the newest release is undone, in its own screen, and the month can be run again', async () => {
    const { undoRelease } = await actions('deferred-revenue');
    const second = await lastRun();
    const first = String((await sql`SELECT transaction_id FROM deferred_revenue_releases WHERE tenant_id = ${tenantId} AND run_month = ${at(-4)} LIMIT 1`)[0]!.transaction_id);
    expect((await reverse(second)).error).toMatch(/Undo it in Sales → Deferred revenue/);
    expect((await undoRelease!({ transactionId: first, reason: 'test', operationKey: randomUUID() } as never)).error).toMatch(/newest release first/);
    expect(await undoRelease!({ transactionId: second, reason: 'Wrong months', operationKey: randomUUID() } as never)).toMatchObject({ ok: true });
    expect((await next()).month).toBe(at(-3));
    expect(await release(at(-3))).toMatchObject({ ok: true });
    expect(await release(at(-2))).toMatchObject({ ok: true });
  });

  it('a credit note takes back what was never earned; the rest comes off income', async () => {
    const back = async (issueDate: string, quantity: number, unitPrice = 360_000) => document('sales_return', issueDate, [{ description: 'ZZ-TEST subscription', quantity, unitPrice }], { sourceDocumentId: year });
    expect((await back(`${at(0)}-01`, 0.5)).error).toMatch(/Release the revenue of/);
    const part = await back(`${at(-1)}-15`, 0.5);
    expect(part, JSON.stringify(part)).toMatchObject({ ok: true });
    // Three months are earned: 270,000 was left, so all of the 180,000 comes off the promise.
    expect(await entryOf(await txOf(part.id))).toEqual(['1300 credit 212400.00', '2200 debit 32400.00', '2420 debit 180000.00']);
    expect(await register(year)).toMatchObject([{ credited: 18_000_000, left: 9_000_000 }]);
    // Nine months share the 90,000 that is left.
    expect((await next()).lines.find((l) => l.description === 'ZZ-TEST subscription')).toMatchObject({ month: at(-1), amount: 1_000_000 });
    const rest = await back(`${at(-1)}-20`, 0.5);
    expect(rest, JSON.stringify(rest)).toMatchObject({ ok: true });
    expect(await entryOf(await txOf(rest.id))).toEqual(['1300 credit 212400.00', '2200 debit 32400.00', '2420 debit 90000.00', '4100 debit 90000.00']);
    expect(await register(year)).toMatchObject([{ left: 0, state: 'earned' }]);
    expect((await reverse(await txOf(rest.id))).error).toMatch(/cannot be undone/);
  });

  it('a draft remembers how its line is earned, and posts nothing', async () => {
    const id = await invoice(`${at(-1)}-23`, [line('ZZ-TEST draft', 1200, { earnOver: { firstMonth: at(0), months: 4, method: 'by_day' } })], { intent: 'draft' });
    expect(await register(id)).toEqual([]);
    expect((await (await actions('commercial-docs')).getCommercialDocument!(id as never)).lines[0].earn).toEqual({ on: true, first: at(0), months: '4', method: 'by_day' });
  });

  it('a company that chose it has its months released by itself, but not one a person undid', async () => {
    const { runDeferredAutoOnce } = await import('../../../apps/web/src/lib/deferred-auto');
    expect(await runDeferredAutoOnce()).toBe(0);
    await sql`UPDATE sales_settings SET deferred_release = 'auto', deferred_auto_by = ${userId} WHERE tenant_id = ${tenantId}`;
    expect((await next()).month).toBe(at(-1));
    expect(await runDeferredAutoOnce()).toBe(1);
    expect(await runDeferredAutoOnce()).toBe(0);
    expect(await (await actions('deferred-revenue')).undoRelease!({ transactionId: await lastRun(), reason: 'test', operationKey: randomUUID() } as never)).toMatchObject({ ok: true });
    expect(await runDeferredAutoOnce()).toBe(0);
    expect(await release(at(-1))).toMatchObject({ ok: true });
  });

  it('CoreGuard finds nothing wrong in this company', async () => {
    const all = await findings();
    expect(all.join('\n')).toBe('');
  });

  it('an invoice is undone only before its first release, and its schedule ends with it', async () => {
    expect((await reverse(await txOf(year))).error).toMatch(/already released or credited/);
    const wrong = await invoice(`${at(-1)}-22`, [line('ZZ-TEST mistake', 1200, { earnOver: { firstMonth: at(-1), months: 12 } })]);
    const undone = await reverse(await txOf(wrong));
    expect(undone, JSON.stringify(undone)).toMatchObject({ success: true });
    expect(await register(wrong)).toMatchObject([{ state: 'reversed', left: 0 }]);
    expect((await findings()).filter((f) => /CG-A1[45]/.test(f))).toEqual([]);
  });
});
