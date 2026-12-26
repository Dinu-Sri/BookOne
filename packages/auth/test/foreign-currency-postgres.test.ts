import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { addMonths } from '@bookone/accounting';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sriLankaMonth } from '../../../apps/web/src/lib/sri-lanka-day';

/**
 * Invoices and bills in another currency against Postgres (docs/FOREIGN_CURRENCY_DESIGN.md, roadmap 9), through the real actions with the
 * real permission checks and the figures of the golden companies GC-006 and GC-008: a document posts at its rate, a payment in its own
 * currency books the exchange difference, the last payment clears both currencies, month end is valued and taken back, and a month closes
 * only after that.
 */
const runPg = process.env.COREGUARD_PILOT === '1';
const who = vi.hoisted(() => ({ email: '' }));
vi.mock('server-only', () => ({}));
vi.mock('../src/auth', () => ({ auth: { api: { getSession: async () => ({ user: { id: `cg-auth-${who.email}`, email: who.email, name: 'Foreign' }, session: { id: `cg-sess-${who.email}` } }) } } }));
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

describe.skipIf(!runPg)('invoices and bills in another currency', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let tenantId: string;
  const fabric = randomUUID();

  const line = (unitPrice: number, more = {}) => ({ description: 'ZZ-TEST development', quantity: 1, unitPrice, accountCode: '4000', ...more });
  const document = async (documentType: string, issueDate: string, lines: object[], more = {}) =>
    (await actions('commercial-docs')).createCommercialDocument!({ documentType, partyName: documentType.startsWith('sales') ? 'ZZ-TEST Koala Web' : 'ZZ-TEST Jiangsu Textile', issueDate, saleChannel: documentType.startsWith('sales') ? 'export' : 'local', idempotencyKey: randomUUID(), lines, ...more } as never);
  const usd = async (documentType: string, issueDate: string, lines: object[], fxRate: string, more = {}): Promise<string> => {
    const r = await document(documentType, issueDate, lines, { currency: 'USD', fxRate, ...more });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.id;
  };
  const doc = async (id: string) => (await sql`SELECT currency, fx_rate::float8 AS rate, fx_total::text, total::text, balance_due::text AS due, status, transaction_id AS tx FROM business_documents WHERE id = ${id}`)[0]!;
  const txOf = async (id: string) => String((await doc(id)).tx);
  const entryOf = async (tx: string) =>
    (await sql`SELECT a.code, l.side, sum(l.amount)::text AS amount FROM journal_entries je JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id
      WHERE je.transaction_id = ${tx} GROUP BY a.code, l.side ORDER BY a.code, l.side`).map((r) => `${r.code} ${r.side} ${r.amount}`);
  const pay = async (id: string, paymentDate: string, fx: { amount: number; rate: string; cash?: number } | undefined) => {
    const d = await doc(id);
    const sale = (await sql`SELECT document_type FROM business_documents WHERE id = ${id}`)[0]!.document_type === 'sales_invoice';
    const input = { paymentDate, paymentAccountCode: '1100', allocations: [{ documentId: id, amount: Number(d.due), fx }] };
    const docs = await actions('documents');
    return sale ? docs.receiveCustomerPayments!({ ...input, idempotencyKey: randomUUID() } as never) : docs.payVendorBills!({ ...input, operationKey: randomUUID() } as never);
  };
  const paid = async (...args: Parameters<typeof pay>): Promise<string> => {
    const r = await pay(...args);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.paymentIds[0];
  };
  const revalue = async (month: string, USD: string) => (await actions('foreign-currency')).revalueMonth!({ month, rates: { USD }, operationKey: randomUUID() } as never);
  const reverse = async (tx: string) => (await actions('record-entry')).reverseTransactionById!(tx as never, randomUUID() as never);
  const inTenant = async <T,>(work: (fx: typeof import('../../../apps/web/src/lib/foreign-currency')) => Promise<T>): Promise<T> => {
    const fx = await import('../../../apps/web/src/lib/foreign-currency');
    const { withTenantContext } = await import('@bookone/db');
    return withTenantContext(tenantId, () => work(fx));
  };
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
    tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
    await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
    await sql`UPDATE tenants SET modules = ${sql.json({ sales: true, purchase: true, inventory: true })} WHERE id = ${tenantId}`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${tenantId}, '1', '18')`;
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${tenantId}, 'fifo', 'block')`;
    await sql`INSERT INTO inventory_products (id, tenant_id, sku, name, product_type, unit_cost, sell_price, tax_status) VALUES (${fabric}, ${tenantId}, 'FAB-OX', 'ZZ-TEST Oxford fabric', 'physical', '0', '0', 'standard')`;
    await sql`INSERT INTO accounts (tenant_id, code, name, type, normal_side) SELECT ${tenantId}, '1100', 'Bank', 'asset', 'debit' WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE tenant_id = ${tenantId} AND code = '1100')`;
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

  it('needs the setting, a rate and a type that can be in another currency', async () => {
    const day = `${at(-3)}-15`;
    expect((await document('sales_invoice', day, [line(2000)], { currency: 'USD', fxRate: '300' })).error).toMatch(/Switch on foreign currency/);
    expect(await (await actions('foreign-currency')).saveForeignCurrencySettings!({ on: true, revalue: 'monthly' } as never)).toMatchObject({ ok: true });
    for (const [type, more, message] of [
      ['sales_invoice', { fxRate: '' }, /Enter the rate/],
      ['sales_invoice', { fxRate: '300', currency: 'XYZ' }, /Choose the currency/],
      ['sales_invoice', { fxRate: '300', paymentAccountCode: '1100' }, /on credit/],
      ['import_purchase', { fxRate: '300', dutyAmount: 10 }, /Customs is paid in LKR/],
      ['quotation', { fxRate: '300' }, /Only sales invoices/],
    ] as const)
      expect((await document(type, day, [line(2000)], { currency: 'USD', ...more })).error).toMatch(message);
  });

  let first: string;
  it('an invoice of USD 2,000.00 at 300.00, paid at 302.50, is a gain of 5,000.00 (GC-006 E04, E14)', async () => {
    first = await usd('sales_invoice', `${at(-3)}-05`, [line(2000)], '300.00');
    expect(await doc(first)).toMatchObject({ currency: 'USD', rate: 300, fx_total: '2000.00', total: '600000.00', due: '600000.00' });
    expect(await entryOf(await txOf(first))).toEqual(['1300 debit 600000.00', '4000 credit 600000.00']);
    expect((await pay(first, `${at(-3)}-20`, undefined)).error).toMatch(/is in USD/);
    expect((await pay(first, `${at(-3)}-20`, { amount: 2000.01, rate: '302.50' })).error).toMatch(/Only USD 2000.00 is open/);
    const tx = await paid(first, `${at(-3)}-20`, { amount: 2000, rate: '302.50' });
    expect(await entryOf(tx)).toEqual(['1100 debit 605000.00', '1300 credit 600000.00', '4600 credit 5000.00']);
    expect(await doc(first)).toMatchObject({ due: '0.00', status: 'paid' });
  });

  it('a bill of USD 10,000.00 at 300.00, paid at 301.00, is a loss of 10,000.00, and the stock keeps its cost (GC-008 E02, E07)', async () => {
    const bill = await usd('import_purchase', `${at(-3)}-06`, [{ productId: fabric, description: 'ZZ-TEST Oxford fabric', quantity: 5000, unitPrice: 2 }], '300.00', { supplierInvoiceNumber: 'JT-118' });
    expect(await entryOf(await txOf(bill))).toEqual(['2100 credit 3000000.00', '5100 debit 3000000.00']);
    expect(await entryOf(await paid(bill, `${at(-3)}-25`, { amount: 10_000, rate: '301.00' }))).toEqual(['1100 credit 3010000.00', '2100 debit 3000000.00', '4600 debit 10000.00']);
    expect((await sql`SELECT unit_cost::text FROM inventory_products WHERE id = ${fabric}`)[0]!.unit_cost).toBe('600.00');
  });

  it('small prices, a discount, a delivery charge and part payments end at zero in both currencies', async () => {
    const id = await usd('sales_invoice', `${at(-3)}-07`, [line(0.015, { quantity: 1000 }), line(33.33, { quantity: 3, discountAmount: 4.99, discountType: 'fixed', discountValue: 4.99 })], '301.337', { headerDiscountType: 'percent', headerDiscountValue: 10, freightAmount: 7.5 });
    // 15.00 + 95.00 = 110.00, less 10 % = 99.00, plus 7.50.
    const d = await doc(id);
    expect(d.fx_total).toBe('106.50');
    expect(Math.abs(Number(d.total) - 106.5 * 301.337)).toBeLessThan(0.05);
    await paid(id, `${at(-3)}-21`, { amount: 33.33, rate: '299.1' });
    await paid(id, `${at(-3)}-22`, { amount: 40, rate: '1', cash: 12_050 });
    const last = await paid(id, `${at(-3)}-23`, { amount: 33.17, rate: '305' });
    expect(await doc(id)).toMatchObject({ due: '0.00', status: 'paid' });
    // Undone, it is open again in both currencies.
    expect(await reverse(last)).toMatchObject({ success: true });
    expect((await inTenant((fx) => fx.openForeign(tenantId, id)))!.open.foreign).toBe(3317);
    await paid(id, `${at(-3)}-24`, { amount: 33.17, rate: '305' });
    expect(await doc(id)).toMatchObject({ due: '0.00' });
  });

  let second: string;
  it('what is open at month end is valued at the closing rate and taken back the next day (GC-006 E15, E18, E19)', async () => {
    second = await usd('sales_invoice', `${at(-2)}-20`, [line(1500)], '303.00');
    const { closeMonth } = await actions('period-close');
    expect((await closeMonth!(at(-2) as never)).error).toMatch(/Value what is open in other currencies/);
    expect(await revalue(at(-2), '305.00')).toMatchObject({ ok: true, message: expect.stringMatching(/gain of LKR 3,000.00/) });
    const [run] = await sql`SELECT transaction_id, reversal_transaction_id FROM fx_revaluations WHERE tenant_id = ${tenantId} AND month = ${at(-2)}`;
    expect(await entryOf(run!.transaction_id)).toEqual(['1305 debit 3000.00', '4600 credit 3000.00']);
    expect(await entryOf(run!.reversal_transaction_id)).toEqual(['1305 credit 3000.00', '4600 debit 3000.00']);
    expect((await sql`SELECT date FROM transactions WHERE id = ANY(${[run!.transaction_id, run!.reversal_transaction_id]}) ORDER BY date`).map((r) => r.date)).toEqual([last(at(-2)), `${at(-1)}-01`]);
    expect((await revalue(at(-2), '305.00')).error).toMatch(/already valued/);
    expect((await reverse(run!.transaction_id)).error).toMatch(/run the month again/);
    // Another closing rate posts only the change.
    expect(await revalue(at(-2), '304.00')).toMatchObject({ ok: true, message: expect.stringMatching(/loss of LKR 1,500.00/) });
    expect(await inTenant((fx) => fx.revaluationDue(tenantId, at(-2)))).toBe(false);
  });

  it('paid at 301.00 it is a loss of 3,000.00 (GC-006 E23)', async () => {
    expect(await entryOf(await paid(second, `${at(-1)}-10`, { amount: 1500, rate: '301.00' }))).toEqual(['1100 debit 451500.00', '1300 credit 454500.00', '4600 debit 3000.00']);
  });

  it('a payment entered late in a valued month makes the month due again, and a new run takes its value back', async () => {
    const id = await usd('sales_invoice', `${at(-2)}-22`, [line(100)], '300.00');
    expect(await inTenant((fx) => fx.revaluationDue(tenantId, at(-2)))).toBe(true);
    expect(await revalue(at(-2), '304.00')).toMatchObject({ ok: true, message: expect.stringMatching(/gain of LKR 400.00/) });
    await paid(id, `${at(-2)}-26`, { amount: 100, rate: '302.00' });
    expect(await revalue(at(-2), '304.00')).toMatchObject({ ok: true, message: expect.stringMatching(/loss of LKR 400.00/) });
  });

  it('a credit note follows its invoice at the invoice rate, and the rest is paid', async () => {
    const id = await usd('sales_invoice', `${at(-1)}-12`, [line(0.333, { quantity: 1000 })], '300.55');
    const back = async (quantity: number) => document('sales_return', `${at(-1)}-13`, [{ description: 'ZZ-TEST development', quantity, unitPrice: 100 }], { sourceDocumentId: id });
    const part = await back(400);
    expect(part, JSON.stringify(part)).toMatchObject({ ok: true });
    expect(await doc(part.id)).toMatchObject({ currency: 'USD', rate: 300.55, fx_total: '133.20', total: '40033.26' });
    expect((await inTenant((fx) => fx.openForeign(tenantId, id)))!.open).toMatchObject({ foreign: 19_980 });
    const rest = await back(600);
    expect(rest, JSON.stringify(rest)).toMatchObject({ ok: true });
    expect(await doc(id)).toMatchObject({ due: '0.00' });
    expect((await inTenant((fx) => fx.openForeign(tenantId, id)))!.open).toEqual({ foreign: 0, carrying: 0 });
  });

  it('a draft keeps its currency and posts at the rate it is saved with', async () => {
    const id = await usd('sales_invoice', `${at(-1)}-14`, [line(50)], '300.00', { intent: 'draft' });
    expect(await doc(id)).toMatchObject({ currency: 'USD', fx_total: '50.00', tx: null });
    await usd('sales_invoice', `${at(-1)}-14`, [line(50)], '310.00', { existingDraftId: id });
    expect(await doc(id)).toMatchObject({ total: '15500.00', fx_total: '50.00' });
    expect((await inTenant((fx) => fx.realisedGains(tenantId))).map((g) => g.gain)).toContain(-300_000);
  });

  it('a month without anything open in another currency needs no value; a yearly company waits for its year end', async () => {
    expect(await inTenant((fx) => fx.revaluationDue(tenantId, at(-4)))).toBe(false);
    expect(await inTenant((fx) => fx.revaluationDue(tenantId, at(-1)))).toBe(true);
    expect(await (await actions('foreign-currency')).saveForeignCurrencySettings!({ on: true, revalue: 'yearly' } as never)).toMatchObject({ ok: true });
    const [year] = await sql`SELECT 1 FROM financial_years WHERE tenant_id = ${tenantId} AND voided_at IS NULL AND end_date = ${last(at(-1))}`;
    expect(await inTenant((fx) => fx.revaluationDue(tenantId, at(-1)))).toBe(Boolean(year));
  });

  it('CoreGuard finds nothing wrong in this company', async () => {
    expect((await findings()).join('\n')).toBe('');
  });
});
