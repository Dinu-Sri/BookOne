import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Runs the real server actions against the pilot database, then the Sentinel over the company they wrote.
 * Sign-in, permissions and Next.js are stubbed; the database, its guards and the checks are real.
 */
const runPg = process.env.COREGUARD_PILOT === '1' || process.env.COREGUARD_REQUIRE_POSTGRES === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => who }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined }));
vi.mock('@/lib/module-access', () => ({
  assertModuleWrite: async () => undefined,
  requireModuleWriteOrRedirect: async () => undefined,
}));
vi.mock('@/lib/dimension-scope', () => ({
  assertDimensionScope: async () => undefined,
  columnInScope: () => undefined,
  currentDimensionScope: async () => ({}),
}));
vi.mock('@/lib/commerce-notify', () => ({ notifyCommerce: async () => undefined }));
vi.mock('@/app/actions/inventory-settings', () => ({ getInventorySettings: async () => ({ negativeStockPolicy: 'block' }) }));
vi.mock('@/app/actions/parties', () => ({
  ensureParty: async ({ name, kind }: { name: string; kind: string }) => {
    const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
    try {
      await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
      const [row] = await sql`INSERT INTO parties (tenant_id, name, kind) VALUES (${who.tenantId}, ${name}, ${kind}) RETURNING id, name`;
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

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe.skipIf(!runPg)('stock and document writers leave books the Sentinel accepts', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const shop = randomUUID();

  /** A form action that succeeds ends in a redirect; anything else is a failure. */
  const submit = async (action: (data: FormData) => Promise<unknown>, values: Record<string, string>) => {
    try {
      const result = await action(form(values));
      throw new Error(`no redirect: ${JSON.stringify(result)}`);
    } catch (error) {
      if (!String((error as { digest?: string }).digest).startsWith('NEXT_REDIRECT')) throw error;
    }
  };
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) =>
      run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))),
    );
  };
  const addProduct = async (sku: string, openingQty: string, openingLocationId: string) => {
    const { createProductFromForm } = await import('../../../apps/web/src/app/actions/inventory');
    await submit(createProductFromForm, {
      sku, name: sku, productType: 'physical', unitCost: '250.00', sellPrice: '400.00', openingQty, openingLocationId, sellable: 'on',
    });
    const [row] = await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = ${sku}`;
    return String(row.id);
  };
  const movements = async (productId: string) =>
    (await sql`
      SELECT movement_type, quantity::float8 AS qty, from_location_id AS "from", to_location_id AS "to"
        FROM inventory_movements WHERE product_id = ${productId} ORDER BY created_at, quantity DESC`).map((r) => ({ ...r }));

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method) VALUES (${who.tenantId}, 'fifo')`;
  }, 60_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 60_000);

  it('assigning unassigned stock to a location records a transfer and moves the lots', async () => {
    const { updateProductFromForm } = await import('../../../apps/web/src/app/actions/inventory');
    const product = await addProduct('UNASSIGNED', '7', '');
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'Colombo', 'shop')`;
    expect(await findings()).toEqual([]);
    await submit(updateProductFromForm, {
      id: product, sku: 'UNASSIGNED', name: 'UNASSIGNED', productType: 'physical', unitCost: '250.00', sellPrice: '400.00', assignLocationId: shop,
    });
    expect(await movements(product)).toEqual([
      { movement_type: 'adjustment', qty: 7, from: null, to: null },
      { movement_type: 'transfer', qty: 7, from: null, to: shop },
    ]);
    expect(await findings()).toEqual([]);
  }, 60_000);

  it('opening stock and adjustments record their location (GC-001 E03, E12)', async () => {
    const { createStockDocFromForm } = await import('../../../apps/web/src/app/actions/inventory');
    const product = await addProduct('LED-9W', '100', shop);
    const adjust = (quantity: string) =>
      submit(createStockDocFromForm, {
        docType: 'adjustment', docDate: new Date().toISOString().slice(0, 10), fromLocationId: shop, lineCount: '1',
        line_0_productId: product, line_0_quantity: quantity,
      });
    await adjust('-5');
    await adjust('2');
    expect(await movements(product)).toEqual([
      { movement_type: 'adjustment', qty: 100, from: null, to: shop },
      { movement_type: 'adjustment', qty: -5, from: shop, to: null },
      { movement_type: 'adjustment', qty: 2, from: null, to: shop },
    ]);
    expect(await findings()).toEqual([]);
  }, 60_000);

  it.each([
    ['customer_invoice', '4000', '1300', 'debit'],
    ['sales_invoice', '4000', '1300', 'debit'],
    ['vendor_bill', '6800', '2100', 'credit'],
  ] as const)('%s from createDocument is posted and on the right control account', async (documentType, accountCode, control, side) => {
    const { createDocument } = await import('../../../apps/web/src/app/actions/documents');
    expect(
      await createDocument({
        documentType, partyName: `Party ${documentType}`, issueDate: '2026-04-12', description: 'Goods', quantity: 1, unitPrice: 500, accountCode,
      }),
    ).toEqual({ ok: true });
    const rows = await sql`
      SELECT bd.posted_at IS NOT NULL AS posted, jl.side FROM business_documents bd
        JOIN journal_entries je ON je.transaction_id = bd.transaction_id
        JOIN journal_lines jl ON jl.journal_entry_id = je.id
        JOIN accounts a ON a.id = jl.account_id AND a.code = ${control}
       WHERE bd.tenant_id = ${who.tenantId} AND bd.document_type = ${documentType}`;
    expect(rows.map((r) => ({ ...r }))).toEqual([{ posted: true, side }]);
    expect(await findings()).toEqual([]);
  }, 60_000);

  // Last: negative stock has no lot, so CG-I02 reports this product from the start; only CG-I01 is asserted.
  it('assigning negative unassigned stock is a transfer out of the location', async () => {
    const { updateProductFromForm } = await import('../../../apps/web/src/app/actions/inventory');
    const product = await addProduct('NEGATIVE', '0', '');
    await sql`UPDATE inventory_stock_levels SET qty_on_hand = -3 WHERE product_id = ${product}`;
    await sql`INSERT INTO inventory_movements (tenant_id, user_id, movement_type, product_id, quantity, movement_date)
              VALUES (${who.tenantId}, ${who.id}, 'sale', ${product}, -3, '2026-04-12')`;
    await submit(updateProductFromForm, {
      id: product, sku: 'NEGATIVE', name: 'NEGATIVE', productType: 'physical', unitCost: '250.00', sellPrice: '400.00', assignLocationId: shop,
    });
    expect((await movements(product))[1]).toEqual({ movement_type: 'transfer', qty: 3, from: shop, to: null });
    expect((await findings()).filter((f) => f.startsWith('CG-I01'))).toEqual([]);
  }, 60_000);
});
