import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Stocktake Release B (docs/STOCKTAKE_DESIGN.md 11.2) through the real actions on Postgres: who may post, what blocks a posting,
 * stock with no location, average cost, FIFO write-down. After every posting the Sentinel (CG-I01/02/03/06/08 and the rest) is silent.
 * The owner's worked example (FIFO, 3 short, 5 damaged written down) is golden GC-010 E23.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin', jobSlug: 'admin' as string | null }));
const job = vi.hoisted(() => ({ denied: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async (key: string) => {
    if (job.denied.includes(key)) throw new Error('You do not have permission to do that.');
  },
  requireWriteOrRedirect: async () => undefined,
  getMyAccess: async () => ({ jobSlug: who.jobSlug, allows: (key: string) => !job.denied.includes(key) }),
}));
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
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const DAY = '2026-06-10';
const ACCOUNTS = { shortage: '6800', surplus: '6800', writeDown: '6800' };

describe.skipIf(!runPg)('stocktake posting (Release B)', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const shop = randomUUID();

  const asAdmin = () => Object.assign(who, { role: 'admin', jobSlug: 'admin' });
  const asOwner = () => Object.assign(who, { role: 'owner', jobSlug: 'owner' });
  const method = (m: string) => sql`UPDATE inventory_settings SET costing_method = ${m} WHERE tenant_id = ${who.tenantId}`;

  const product = async (sku: string, unitCost: string) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ idempotencyKey: randomUUID(), sku, name: sku, productType: 'physical', unitCost, sellPrice: '900.00', openingQty: '0', sellable: 'on' })) data.set(k, v);
    await (await actions('inventory')).createProductFromForm!(data as never).catch((e) => {
      if (!String(e.digest).startsWith('NEXT_REDIRECT')) throw e;
    });
    return String((await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = ${sku}`)[0]!.id);
  };
  /** Stock in through an adjustment (no location when `place` is empty). */
  const stockIn = async (productId: string, qty: number, place: string) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({
      idempotencyKey: randomUUID(), docType: 'adjustment', docDate: '2026-06-01', reason: 'Opening', fromLocationId: place, lineCount: '1', accountCode: '6800',
      line_0_productId: productId, line_0_quantity: String(qty),
    })) data.set(k, v);
    await (await actions('inventory')).createStockDocFromForm!(data as never).catch((e) => {
      if (!String(e.digest).startsWith('NEXT_REDIRECT')) throw e;
    });
  };
  const st = () => actions('stocktakes');
  const detail = async (id: string) => (await (await st()).getStocktake!(id as never)) as any;
  /** Start, count every line (sku → [good, damaged]), finish and hand over. Returns the session and its version. */
  const counted = async (place: string, counts: Record<string, [string, string]>, productIds: string[]) => {
    const started = await (await st()).startStocktake!({ locationId: place, countType: 'selected', productIds, accountingDate: DAY } as never);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const id = String(started.id);
    for (const line of (await detail(id)).lines) {
      const [good, damaged] = counts[line.sku]!;
      const r = await (await st()).saveCount!({ sessionId: id, lineId: line.id, qtyGood: good, qtyDamaged: damaged, clientOpId: randomUUID() } as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    for (const step of ['finishCounting', 'handOverForPosting']) {
      const r = await (await st())[step]!({ sessionId: id, expectedVersion: (await detail(id)).version } as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    }
    return { id, version: (await detail(id)).version as number };
  };
  const post = async (id: string, version: number, writeDowns: { lineId: string; nrvUnit: string }[] = []) =>
    (await st()).postStocktake!({ sessionId: id, expectedVersion: version, accounts: ACCOUNTS, writeDowns, operationKey: randomUUID() } as never);
  const level = async (productId: string) =>
    (await sql`SELECT coalesce(l.name, '-') AS place, s.qty_on_hand::float AS q FROM inventory_stock_levels s LEFT JOIN locations l ON l.id = s.location_id
                WHERE s.product_id = ${productId} AND s.qty_on_hand <> 0 ORDER BY 1`).map((r) => `${r.place} ${r.q}`);
  const journal = async (id: string) =>
    (await sql`
      SELECT a.code, l.side, SUM(l.amount)::numeric(14,2)::text AS amount
        FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
        JOIN journal_entries e ON e.transaction_id = d.transaction_id JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id
       WHERE p.session_id = ${id} AND p.purpose = 'difference' GROUP BY a.code, l.side ORDER BY l.side DESC, a.code`).map((l) => `${l.side} ${l.code} ${l.amount}`);
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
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
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${who.tenantId}, 'average', 'block')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'Shop', 'shop')`;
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

  it('average cost, stock with no location: the counter cannot post; the owner may post their own count, recorded', async () => {
    asAdmin();
    const nail = await product('NAIL-1', '40.00');
    await stockIn(nail, 10, '');
    const { NO_LOCATION } = await import('../../../apps/web/src/lib/stocktake');
    const places = (await (await st()).getStocktakeFormData!()) as { locations: { id: string; name: string }[] };
    expect(places.locations[0]).toMatchObject({ id: NO_LOCATION, name: 'Default (no location)' });

    const { id, version } = await counted(NO_LOCATION, { 'NAIL-1': ['7', '1'] }, [nail]);
    expect((await post(id, version)).error).toMatch(/You counted this stocktake/);

    asOwner();
    expect((await post(id, version - 1)).error).toMatch(/changed by someone else/);
    const done = await post(id, version);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true, transfer: expect.stringMatching(/^TRF-/), writeDown: null });
    expect(await level(nail)).toEqual(['- 7', 'Default · Damaged 1']);
    // 2 short at the average cost of 40.
    expect(await journal(id)).toEqual(['debit 6800 80.00', 'credit 5100 80.00']);
    expect((await detail(id)).state).toBe('posted');
    const actionsLogged = (await sql`SELECT action FROM stocktake_events WHERE session_id = ${id} ORDER BY created_at`).map((r) => r.action);
    expect(actionsLogged).toEqual(expect.arrayContaining(['approved_own_count', 'posted']));
    expect((await post(id, version + 1)).error).toMatch(/Only a stocktake whose differences were handed over/);
    expect(await findings()).toEqual([]);
  });

  it('the costing method may not change between the count and the posting; average has no write-down', async () => {
    asOwner();
    const bolt = await product('BOLT-1', '25.00');
    await stockIn(bolt, 20, shop);
    const { id, version } = await counted(shop, { 'BOLT-1': ['18', '1'] }, [bolt]);
    const line = (await detail(id)).lines[0].id;
    expect((await post(id, version, [{ lineId: line, nrvUnit: '5' }])).error).toMatch(/write-down needs FIFO/);
    await method('fifo');
    try {
      expect((await post(id, version)).error).toMatch(/costing method changed/);
    } finally {
      await method('average');
    }
    // A line can still be left out while awaiting posting (staging 2026-12-10: a found item that is not a product); the plan changed,
    // so a posting screen opened before is stale.
    const out = await (await st()).excludeLine!({ sessionId: id, lineId: line, reason: 'Belongs to a customer' } as never);
    expect(out, JSON.stringify(out)).toMatchObject({ ok: true });
    expect((await detail(id)).version).toBe(version + 1);
    expect((await post(id, version)).error).toMatch(/changed by someone else/);
  });

  it('FIFO at a place: shortage at lot cost, damaged written down; a value at or above cost is refused; no permission, no posting', async () => {
    asOwner();
    await method('fifo');
    const tile = await product('TILE-1', '500.00');
    await stockIn(tile, 10, shop);
    const { id, version } = await counted(shop, { 'TILE-1': ['6', '2'] }, [tile]);
    const line = (await detail(id)).lines[0].id;

    job.denied = ['inventory.stocktakes.approve'];
    try {
      expect((await post(id, version)).error).toMatch(/permission/);
    } finally {
      job.denied = [];
    }
    expect((await post(id, version, [{ lineId: line, nrvUnit: '500' }])).error).toMatch(/not below cost/);
    const done = await post(id, version, [{ lineId: line, nrvUnit: '150' }]);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true, adjustment: expect.stringMatching(/^ADJ-/), writeDown: expect.stringMatching(/^WDN-/) });
    expect(await level(tile)).toEqual(['Shop 6', 'Shop · Damaged 2']);
    expect(await journal(id)).toEqual(['debit 6800 1700.00', 'credit 5100 1700.00']);
    const [wd] = await sql`SELECT cost_total::text, nrv_total::text, amount::text FROM stocktake_write_downs WHERE session_id = ${id}`;
    expect(wd).toEqual({ cost_total: '1000.00', nrv_total: '300.00', amount: '700.00' });
    expect(await findings()).toEqual([]);
  });
});
