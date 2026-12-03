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
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => who, inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({ assertPermission: async () => undefined }));
vi.mock('@/lib/module-access', () => ({
  assertModuleWrite: async () => undefined,
  requireModuleWriteOrRedirect: async () => undefined,
}));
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
vi.mock('@/app/actions/parties', () => ({
  ensureParty: async ({ name, kind }: { name: string; kind: string }) => {
    const sql = postgres((process.env.COREGUARD_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL)!, { max: 1 });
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
  data.set('idempotencyKey', randomUUID());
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
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${who.tenantId}, 'fifo', 'block')`;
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

  it('BR-4: a physical product without a cost is not sold; services are', async () => {
    const { createCommercialDocument } = await import('../../../apps/web/src/app/actions/commercial-docs');
    const { createStockDocFromForm } = await import('../../../apps/web/src/app/actions/inventory');
    const sell = (documentType: string, productId: string) =>
      createCommercialDocument({
        documentType, partyName: 'Customer Cost', issueDate: new Date().toISOString().slice(0, 10), locationId: shop, paymentAccountCode: documentType === 'pos_sale' ? '1000' : undefined,
        idempotencyKey: randomUUID(), lines: [{ productId, description: 'NO-COST', quantity: 1, unitPrice: 400 }],
      } as Parameters<typeof createCommercialDocument>[0]);
    const product = await addProduct('NO-COST', '0', shop);
    await sql`UPDATE inventory_products SET unit_cost = 0 WHERE id = ${product}`;
    await submit(createStockDocFromForm, {
      docType: 'adjustment', docDate: new Date().toISOString().slice(0, 10), fromLocationId: shop, lineCount: '1', line_0_productId: product, line_0_quantity: '5',
    });
    const count = async () => (await sql`SELECT (SELECT count(*) FROM transactions WHERE tenant_id = ${who.tenantId}) || '/' || (SELECT count(*) FROM business_documents WHERE tenant_id = ${who.tenantId}) || '/' || (SELECT count(*) FROM inventory_movements WHERE tenant_id = ${who.tenantId}) AS n`)[0]!.n;
    const before = await count();
    for (const type of ['sales_invoice', 'pos_sale']) {
      const refused = await sell(type, product);
      expect(refused, type).toMatchObject({ ok: false });
      expect(refused.error).toMatch(/NO-COST has no cost/);
    }
    expect(await count()).toBe(before);
    await sql`UPDATE inventory_products SET unit_cost = 250 WHERE id = ${product}`;
    expect((await sell('sales_invoice', product)).error, 'FIFO uses the lots, which still have no cost').toMatch(/Stock adjustments/);
    expect((await sql`SELECT sum(qty_remaining)::float AS q FROM inventory_cost_layers WHERE product_id = ${product}`)[0]!.q).toBe(5);
    await sql`UPDATE inventory_products SET product_type = 'service' WHERE id = ${product}`;
    const service = await sell('sales_invoice', product);
    await sql`UPDATE inventory_products SET product_type = 'physical' WHERE id = ${product}`;
    expect(service).toMatchObject({ ok: true });
  }, 60_000);

  it.each([
    ['purchase', undefined, '2100'],
    ['cash_purchase', '1000', '1000'],
  ])('BR-5: a mixed %s puts goods 600 in stock and the repair 100 in expense', async (documentType, paymentAccountCode, credit) => {
    const { createCommercialDocument } = await import('../../../apps/web/src/app/actions/commercial-docs');
    const sku = `MIXED-${documentType}`;
    const product = await addProduct(sku, '0', shop);
    const made = await createCommercialDocument({
      documentType, partyName: 'Supplier Mixed', issueDate: new Date().toISOString().slice(0, 10), locationId: shop, paymentAccountCode, idempotencyKey: randomUUID(),
      lines: [{ productId: product, description: sku, quantity: 2, unitPrice: 300 }, { description: 'Repair', quantity: 1, unitPrice: 100, accountCode: '6800' }],
    } as Parameters<typeof createCommercialDocument>[0]);
    expect(made).toMatchObject({ ok: true });
    const rows = await sql`
      SELECT a.code, jl.side, jl.amount::text AS amount FROM business_documents bd JOIN journal_entries je ON je.transaction_id = bd.transaction_id
        JOIN journal_lines jl ON jl.journal_entry_id = je.id JOIN accounts a ON a.id = jl.account_id WHERE bd.id = ${made.id!} ORDER BY jl.side DESC, a.code`;
    expect(rows.map((r) => `${r.side} ${r.code} ${r.amount}`)).toEqual(['debit 5100 600.00', 'debit 6800 100.00', `credit ${credit} 700.00`]);
    expect((await sql`SELECT sum(qty_remaining * unit_cost)::float AS v FROM inventory_cost_layers WHERE product_id = ${product}`)[0]!.v).toBe(600);
    expect(await findings()).toEqual([]);
  }, 60_000);

  it.each([
    ['customer_invoice', '4000', '1300', 'debit'],
    ['sales_invoice', '4000', '1300', 'debit'],
    ['vendor_bill', '6800', '2100', 'credit'],
  ] as const)('%s from createDocument is posted and on the right control account', async (documentType, accountCode, control, side) => {
    const { createDocument } = await import('../../../apps/web/src/app/actions/documents');
    expect(
      await createDocument({ operationKey: randomUUID(),
        documentType, partyName: `Party ${documentType}`, issueDate: '2026-04-12', description: 'Goods', quantity: 1, unitPrice: 500, accountCode,
      }),
    ).toEqual({ ok: true });
    const rows = await sql`
      SELECT bd.posted_at IS NOT NULL AS posted, jl.side FROM business_documents bd
        JOIN journal_entries je ON je.transaction_id = bd.transaction_id
        JOIN journal_lines jl ON jl.journal_entry_id = je.id
        JOIN accounts a ON a.id = jl.account_id AND a.code = ${control}
        JOIN parties p ON p.id = bd.party_id AND p.name = ${`Party ${documentType}`}
       WHERE bd.tenant_id = ${who.tenantId} AND bd.document_type = ${documentType}`;
    expect(rows.map((r) => ({ ...r }))).toEqual([{ posted: true, side }]);
    expect(await findings()).toEqual([]);
  }, 60_000);

  describe('write-off cost', () => {
    const adjust = async (product: string, quantity: string) => {
      const { createStockDocFromForm } = await import('../../../apps/web/src/app/actions/inventory');
      await submit(createStockDocFromForm, {
        docType: 'adjustment', docDate: new Date().toISOString().slice(0, 10), fromLocationId: shop, lineCount: '1',
        line_0_productId: product, line_0_quantity: quantity,
      });
    };
    const setCost = (product: string, cost: string) => sql`UPDATE inventory_products SET unit_cost = ${cost} WHERE id = ${product}`;
    /** Journal of the product's latest write-off, with the unit cost kept on the movement and the document line. */
    const writeOff = async (product: string) => {
      const [m] = await sql`
        SELECT m.transaction_id, m.unit_cost::text AS movement, l.unit_cost::text AS line
          FROM inventory_movements m JOIN inventory_stock_doc_lines l ON l.stock_doc_id = m.reference_id
         WHERE m.product_id = ${product} AND m.quantity < 0 ORDER BY m.created_at DESC LIMIT 1`;
      const lines = await sql`
        SELECT a.code, jl.side, jl.amount::text AS amount FROM journal_lines jl
          JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id
         WHERE je.transaction_id = ${m.transaction_id} ORDER BY jl.side DESC`;
      return { journal: lines.map((r) => `${r.side} ${r.code} ${r.amount}`), movement: m.movement, line: m.line };
    };
    /** Inventory in the ledger minus the value of the lots left, for the whole company. */
    const drift = async () => {
      const [r] = await sql`
        SELECT ((SELECT COALESCE(SUM(CASE jl.side WHEN 'debit' THEN jl.amount ELSE -jl.amount END), 0)
                   FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
                  WHERE a.tenant_id = ${who.tenantId} AND a.code = '5100')
              - (SELECT COALESCE(SUM(qty_remaining * unit_cost), 0) FROM inventory_cost_layers
                  WHERE tenant_id = ${who.tenantId} AND voided_at IS NULL))::numeric(18,2)::text AS d`;
      return r.d;
    };
    /** 1 unit at 250.00, then 10 at 260.00. */
    const twoLots = async (sku: string) => {
      const product = await addProduct(sku, '1', shop);
      await setCost(product, '260.00');
      await adjust(product, '10');
      return product;
    };

    it('FIFO: the journal takes the cost of the lots used, to the cent (GC-001 E12)', async () => {
      const before = await drift();
      const product = await twoLots('WRITE-OFF');

      // 1 x 250.00 + 2 x 260.00. The rounded average 256.67 x 3 would give 770.01.
      await adjust(product, '-3');
      expect(await writeOff(product)).toEqual({ journal: ['debit 6800 770.00', 'credit 5100 770.00'], movement: '256.67', line: '256.67' });

      // E12: 5 from the 260.00 lot are 1,300.00, whatever the product's own cost says.
      await setCost(product, '255.00');
      await adjust(product, '-5');
      expect(await writeOff(product)).toEqual({ journal: ['debit 6800 1300.00', 'credit 5100 1300.00'], movement: '260.00', line: '260.00' });

      // The product cost follows the lots left, as it does after a sale, so the stock report agrees with the ledger.
      const [row] = await sql`SELECT unit_cost::text AS cost FROM inventory_products WHERE id = ${product}`;
      expect(row.cost).toBe('260.00');
      expect(await drift()).toBe(before);
      expect(await findings()).toEqual([]);
    }, 60_000);

    it('FIFO: cost of sales is the exact cost of the lots sold, not a rounded average', async () => {
      const { createCommercialDocument } = await import('../../../apps/web/src/app/actions/commercial-docs');
      const before = await drift();
      const product = await twoLots('FIFO-SALE');
      const sold = await createCommercialDocument({
        documentType: 'sales_invoice', partyName: 'Customer FIFO', issueDate: new Date().toISOString().slice(0, 10), locationId: shop,
        idempotencyKey: randomUUID(), lines: [{ productId: product, description: 'FIFO-SALE', quantity: 3, unitPrice: 400 }],
      } as Parameters<typeof createCommercialDocument>[0]);
      expect(sold).toMatchObject({ ok: true });
      const rows = await sql`
        SELECT a.code, jl.side, jl.amount::text AS amount FROM business_documents bd
          JOIN journal_entries je ON je.transaction_id = bd.transaction_id
          JOIN journal_lines jl ON jl.journal_entry_id = je.id JOIN accounts a ON a.id = jl.account_id
         WHERE bd.id = ${sold.id!} AND a.code IN ('5000', '5100') ORDER BY a.code`;
      expect(rows.map((r) => `${r.side} ${r.code} ${r.amount}`)).toEqual(['debit 5000 770.00', 'credit 5100 770.00']);
      expect(await drift()).toBe(before);
      expect(await findings()).toEqual([]);
    }, 60_000);

    it('other costing methods still write off at the product cost', async () => {
      const product = await twoLots('LAST-COST');
      await sql`UPDATE inventory_settings SET costing_method = 'last' WHERE tenant_id = ${who.tenantId}`;
      try {
        await adjust(product, '-3');
      } finally {
        await sql`UPDATE inventory_settings SET costing_method = 'fifo' WHERE tenant_id = ${who.tenantId}`;
      }
      expect(await writeOff(product)).toEqual({ journal: ['debit 6800 780.00', 'credit 5100 780.00'], movement: '260.00', line: '260.00' });
      // Back to FIFO: the ledger gave up 780.00, the lots 770.00. Changing the method with stock on hand leaves that difference, and the Sentinel names it.
      const found = await findings();
      expect(found.map((f) => f.slice(0, 6)), found.join(' | ')).toEqual(['CG-I03']);
      expect(await drift()).toBe('-10.00');
    }, 60_000);
  });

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
