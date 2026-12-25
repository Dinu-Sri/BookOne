import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Reports by location, brand and department against Postgres (docs/DEPARTMENTS_DESIGN.md DP2): a department on each document line
 * reaches the ledger and comes back on the return, the side-by-side report adds up to the company's profit, and a filter shows
 * one part only.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined, requireWriteOrRedirect: async () => undefined }));
vi.mock('@/lib/module-access', () => ({ assertModuleWrite: async () => undefined, requireModuleWriteOrRedirect: async () => undefined }));
vi.mock('@/lib/dimension-scope', () => ({
  assertDimensionScope: async () => undefined,
  columnInScope: () => undefined,
  currentDimensionScope: async () => ({}),
  dimensionScopeForUser: async () => ({}),
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));
vi.mock('@/app/actions/inventory-settings', () => ({
  getInventorySettings: async () => (await import('../../../apps/web/src/lib/tenant-settings')).loadInventorySettings(who.tenantId),
}));
vi.mock('@/app/actions/purchase-settings', () => ({
  getPurchaseSettings: async () => (await import('../../../apps/web/src/lib/tenant-settings')).loadPurchaseSettings(who.tenantId),
}));
vi.mock('@/app/actions/parties', () => ({
  ensureParty: async (input: { name: string; kind?: string; isVendor?: boolean }, actor?: { tenantId: string }) => {
    const sql = postgres((process.env.COREGUARD_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL)!, { max: 1 });
    const tenantId = actor?.tenantId ?? who.tenantId;
    const { name, kind = input.isVendor ? 'vendor' : 'customer' } = input;
    try {
      await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
      const [found] = await sql`SELECT id, name FROM parties WHERE tenant_id = ${tenantId} AND name = ${name}`;
      if (found) return found;
      const [row] = await sql`
        INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor)
        VALUES (${tenantId}, ${name}, ${kind}, ${kind === 'customer' ? '1' : '0'}, ${kind === 'vendor' ? '1' : '0'}) RETURNING id, name`;
      return row;
    } finally {
      await sql.end({ timeout: 5 });
    }
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const key = () => randomUUID();
const today = sriLankaToday();
const NOTHING = { location: null, brand: null, department: null };

describe.skipIf(!runPg)('reports by part', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const [sales, service, repairs, kandy, galle] = [key(), key(), key(), key(), key()];

  const make = async (documentType: string, lines: unknown[], extra: Record<string, unknown> = {}) => {
    const r = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType, partyName: 'ZZ-TEST Buyer', issueDate: today, idempotencyKey: key(), lines, ...extra,
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.id as string;
  };
  const departmentsOf = async (documentId: string) =>
    (await sql`SELECT a.type, l.side, l.amount::text, d.name FROM business_documents b JOIN journal_entries e ON e.transaction_id = b.transaction_id
       JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id LEFT JOIN departments d ON d.id = l.department_id
      WHERE b.id = ${documentId} ORDER BY l.amount, a.type`).map((r) => `${r.type} ${r.side} ${r.amount} ${r.name ?? '-'}`);
  const split = async (by: string, filter = NOTHING as Record<string, string | null>, rolledUp = true) =>
    (await actions('profit-parts')).getProfitSplit!({ period: 'today', by, filter, rolledUp } as never);
  const profits = (s: any) => {
    const line = s.lines.find((l: any) => l.key === 'profit_for_period');
    return { ...Object.fromEntries(s.columns.map((c: any, i: number) => [c.label, line.amounts[i]])), total: line.total };
  };

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`INSERT INTO departments (id, tenant_id, name) VALUES (${sales}, ${who.tenantId}, 'Sales'), (${service}, ${who.tenantId}, 'Service')`;
    await sql`INSERT INTO departments (id, tenant_id, name, parent_id) VALUES (${repairs}, ${who.tenantId}, 'Repairs', ${service})`;
    await sql`INSERT INTO department_settings (tenant_id, mode) VALUES (${who.tenantId}, 'optional') ON CONFLICT (tenant_id) DO UPDATE SET mode = 'optional'`;
    await sql`INSERT INTO locations (id, tenant_id, name) VALUES (${kandy}, ${who.tenantId}, 'Kandy'), (${galle}, ${who.tenantId}, 'Galle')`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) await (await import('../../../scripts/coreguard/seed')).cleanupPilotSeed(databaseUrl, seed);
  }, 120_000);

  it('each line of an invoice keeps its own department, the others take the document\'s, and a return gives it back', async () => {
    const invoice = await make('sales_invoice', [
      { description: 'ZZ-TEST goods', quantity: 1, unitPrice: 1000 },
      { description: 'ZZ-TEST repair', quantity: 1, unitPrice: 300, departmentId: repairs },
    ], { departmentId: sales, locationId: kandy });
    expect(await departmentsOf(invoice)).toEqual(['revenue credit 300.00 Repairs', 'revenue credit 1000.00 Sales', 'asset debit 1300.00 -']);
    expect((await sql`SELECT department_id FROM business_document_lines WHERE document_id = ${invoice} AND unit_price = 300`)[0]!.department_id).toBe(repairs);

    const loaded = await (await actions('commercial-docs')).loadInvoiceForReturn!(invoice as never);
    expect(loaded.lines.map((l: any) => l.departmentId)).toEqual(expect.arrayContaining([repairs, undefined]));
    const back = await make('sales_return', [{ description: 'ZZ-TEST repair', quantity: 1, unitPrice: 300, departmentId: repairs }], { departmentId: sales, locationId: kandy, sourceDocumentId: invoice });
    expect(await departmentsOf(back)).toEqual(['asset credit 300.00 -', 'revenue debit 300.00 Repairs']);
  });

  it('a bill line without a department and without one on the document stays without', async () => {
    const bill = await make('purchase', [
      { description: 'ZZ-TEST rent', quantity: 1, unitPrice: 200, accountCode: '6100', departmentId: service },
      { description: 'ZZ-TEST power', quantity: 1, unitPrice: 50, accountCode: '6100' },
    ], { partyName: 'ZZ-TEST Landlord', supplierInvoiceNumber: `ZZ-${key().slice(0, 8)}`, locationId: galle });
    expect(await departmentsOf(bill)).toEqual(['expense debit 50.00 -', 'expense debit 200.00 Service', 'liability credit 250.00 -']);
  });

  it('an order made into an invoice keeps the line departments, but not one archived since', async () => {
    const order = await make('sales_order', [
      { description: 'ZZ-TEST part', quantity: 1, unitPrice: 70, departmentId: repairs },
      { description: 'ZZ-TEST part two', quantity: 1, unitPrice: 30, departmentId: sales },
    ], { locationId: galle });
    await sql`UPDATE departments SET status = 'archived' WHERE id = ${sales}`;
    const made = await (await actions('commercial-docs')).convertDocument!(order as never, 'sales_invoice' as never, { idempotencyKey: key() } as never);
    await sql`UPDATE departments SET status = 'active' WHERE id = ${sales}`;
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect(await departmentsOf(made.id)).toEqual(['revenue credit 30.00 -', 'revenue credit 70.00 Repairs', 'asset debit 100.00 -']);
  });

  it('side by side the parts add up to the profit of the company, and a filter shows one of them', async () => {
    const byPlace = await split('location');
    expect(profits(byPlace)).toEqual({ Kandy: 1000, Galle: -150, total: 850 });
    expect(byPlace.checks.length).toBeGreaterThan(0);
    expect(byPlace.checks.every((c: any) => c.ok), JSON.stringify(byPlace.checks)).toBe(true);
    // Repairs is inside Service, unless it is asked for on its own.
    expect(profits(await split('department'))).toEqual({ Sales: 1000, Service: -130, 'No department': -20, total: 850 });
    expect(profits(await split('department', NOTHING, false))).toMatchObject({ Service: -200, 'Service › Repairs': 70 });
    expect(profits(await split('department', { ...NOTHING, location: kandy })).total).toBe(1000);

    const statements = async (filter?: unknown) => (await actions('financial-statements')).getFinancialStatements!('today' as never, filter as never);
    const profit = (p: any) => p.profitOrLoss.lines.find((l: any) => l.key === 'profit_for_period').amount;
    const [all, one] = [await statements(), await statements({ ...NOTHING, department: service })];
    expect([profit(all), all.onlyFor]).toEqual([850, '']);
    expect([profit(one), one.onlyFor]).toEqual([-130, 'Service']);
    expect(one.headline.profit).toBe(850);

    const entries = await (await actions('workspace')).listJournalEntries!('today' as never, { ...NOTHING, location: galle } as never);
    expect(entries).toHaveLength(2);
  });

  it('CoreGuard finds nothing', async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    expect(runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))))).toEqual([]);
  });

  it('a website sale posts to the departments of its lines, and its refund goes back to them and to the shop', async () => {
    // The real port of the Commerce API, in a company with two shops.
    const { makeCommerceService } = (await import('../../../apps/web/src/lib/commerce-runtime')) as any;
    const { posting } = await makeCommerceService();
    const actor = { tenantId: who.tenantId, userId: who.id, connectionId: key(), locationId: galle, brandId: null, scopes: [], postingMode: 'posting' };
    const order = { externalId: 'W-1', currency: 'LKR', placedAt: `${today}T06:00:00.000Z`, customer: { name: 'ZZ-TEST Buyer' }, lines: [], total: '790.00' };
    const line = (description: string, unitPrice: number, departmentId?: string) => ({ description, quantity: 1, unitPrice, sku: '', accountCode: '4000', ...(departmentId ? { departmentId } : {}) });
    const sale = await posting.postSalesInvoice({
      actor, order, lines: [line('ZZ-TEST web goods', 700, sales), line('ZZ-TEST web repair', 90, repairs)], invoiceKind: 'commercial', idempotencyKey: key(), locationId: galle, issueDate: today,
    });
    expect(await departmentsOf(sale.documentId)).toEqual(['revenue credit 90.00 Repairs', 'revenue credit 700.00 Sales', 'asset debit 790.00 -']);
    const back = await posting.postSalesReturn({
      actor, sourceDocumentId: sale.documentId, idempotencyKey: key(), issueDate: today, restock: false, amount: 790,
      lines: [line('ZZ-TEST web goods', 700), line('ZZ-TEST web repair', 90)],
    });
    expect(await departmentsOf(back.documentId)).toEqual(['revenue debit 90.00 Repairs', 'revenue debit 700.00 Sales', 'asset credit 790.00 -']);
    expect((await sql`SELECT location_id FROM business_documents WHERE id = ${back.documentId}`)[0]!.location_id).toBe(galle);
  });
});
