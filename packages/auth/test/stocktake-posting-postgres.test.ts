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

  // Release C (design section 12): undo a posted count.
  const undo = async (id: string, reason = 'Counted the wrong shelf') =>
    (await st()).undoStocktake!({ sessionId: id, expectedVersion: (await detail(id)).version, reason, operationKey: randomUUID() } as never);
  const lotValue = async (productId: string) =>
    (await sql`SELECT coalesce(l.name, '-') AS place, SUM(c.qty_remaining * c.unit_cost)::numeric(14,2)::text AS v FROM inventory_cost_layers c LEFT JOIN locations l ON l.id = c.location_id
                WHERE c.product_id = ${productId} AND c.voided_at IS NULL AND c.qty_remaining > 0 GROUP BY 1 ORDER BY 1`).map((r) => `${r.place} ${r.v}`);

  it('undo: the stock, its lots and the entry go back exactly; once only; needs a reason and the approve permission', async () => {
    asOwner();
    await method('fifo');
    const tile = await product('TILE-U', '500.00');
    await stockIn(tile, 10, shop);
    expect(await lotValue(tile)).toEqual(['Shop 5000.00']);
    const { id, version } = await counted(shop, { 'TILE-U': ['6', '2'] }, [tile]);
    const line = (await detail(id)).lines[0].id;
    expect(await post(id, version, [{ lineId: line, nrvUnit: '150' }])).toMatchObject({ ok: true });
    expect(await level(tile)).toEqual(['Shop 6', 'Shop · Damaged 2']);

    expect((await undo(id, '  ')).error).toMatch(/reason/);
    job.denied = ['inventory.stocktakes.approve'];
    try {
      expect((await undo(id)).error).toMatch(/permission/);
    } finally {
      job.denied = [];
    }
    const done = await undo(id);
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true });
    expect(await level(tile)).toEqual(['Shop 10']);
    expect(await lotValue(tile)).toEqual(['Shop 5000.00']);
    const [s] = await sql`SELECT state, reversal_reason FROM stocktake_sessions WHERE id = ${id}`;
    expect(s).toEqual({ state: 'reversed', reversal_reason: 'Counted the wrong shelf' });
    const [entry] = await sql`
      SELECT t.reversed_by_transaction_id IS NOT NULL AS reversed FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
        JOIN transactions t ON t.id = d.transaction_id WHERE p.session_id = ${id} AND p.purpose = 'difference'`;
    expect(entry!.reversed).toBe(true);
    const net = await sql`
      SELECT a.code, SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END)::numeric(14,2)::text AS net
        FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id JOIN transactions t ON t.id = e.transaction_id JOIN accounts a ON a.id = l.account_id
       WHERE t.id IN (SELECT d.transaction_id FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id WHERE p.session_id = ${id} AND d.transaction_id IS NOT NULL)
       GROUP BY a.code ORDER BY a.code`;
    expect(net.map((r) => `${r.code} ${r.net}`)).toEqual(['5100 0.00', '6800 0.00']);
    expect((await detail(id)).state).toBe('reversed');
    expect((await undo(id)).error).toMatch(/only a posted stocktake/i);
    expect(await findings()).toEqual([]);
  });

  it('undo is refused once the counted goods have moved on; the count stays posted', async () => {
    asOwner();
    await method('fifo');
    const tap = await product('TAP-U', '200.00');
    await stockIn(tap, 4, shop);
    const { id, version } = await counted(shop, { 'TAP-U': ['7', '0'] }, [tap]);
    expect(await post(id, version)).toMatchObject({ ok: true });
    expect(await level(tap)).toEqual(['Shop 7']);
    await stockIn(tap, -7, shop); // every tap leaves, the 3 found ones too
    expect((await undo(id)).error).toMatch(/moved since/);
    expect((await detail(id)).state).toBe('posted');
    expect(await findings()).toEqual([]);
  });

  it('undo on average costing with stock that has no location: found goods leave again and the entry is reversed', async () => {
    asOwner();
    await method('average');
    const nail = await product('NAIL-U', '20.00');
    await stockIn(nail, 5, '');
    const { id, version } = await counted('none', { 'NAIL-U': ['8', '0'] }, [nail]);
    expect(await post(id, version)).toMatchObject({ ok: true });
    expect(await level(nail)).toEqual(['- 8']);
    expect(await undo(id)).toMatchObject({ ok: true });
    expect(await level(nail)).toEqual(['- 5']);
    expect((await detail(id)).state).toBe('reversed');
    expect(await findings()).toEqual([]);
  });

  it('a category count lists the stocked products of the category and its sub-categories, and records the category', async () => {
    asAdmin();
    const top = randomUUID();
    const sub = randomUUID();
    await sql`INSERT INTO inventory_product_categories(id, tenant_id, name) VALUES (${top}, ${who.tenantId}, 'ZZ Tiles')`;
    await sql`INSERT INTO inventory_product_categories(id, tenant_id, name, parent_id) VALUES (${sub}, ${who.tenantId}, 'ZZ Floor tiles', ${top})`;
    const a = await product('CAT-A', '10.00');
    const b = await product('CAT-B', '10.00');
    const other = await product('CAT-X', '10.00');
    await sql`UPDATE inventory_products SET category_id = ${top} WHERE id = ${a}`;
    await sql`UPDATE inventory_products SET category_id = ${sub} WHERE id = ${b}`;
    const started = await (await st()).startStocktake!({ locationId: shop, countType: 'category', categoryId: top, accountingDate: DAY } as never);
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const d = await detail(String(started.id));
    expect(d.lines.map((l: { sku: string }) => l.sku).sort()).toEqual(['CAT-A', 'CAT-B']);
    expect(d.countType).toBe('selected');
    expect(d.categoryName).toBe('ZZ Tiles');
    expect(d.lines.some((l: { sku: string }) => l.sku === 'CAT-X')).toBe(false);
    expect(other).toBeTruthy();
    expect((await (await st()).cancelStocktake!({ sessionId: d.id, expectedVersion: d.version, reason: 'test done' } as never)).ok).toBe(true);
    const empty = randomUUID();
    await sql`INSERT INTO inventory_product_categories(id, tenant_id, name) VALUES (${empty}, ${who.tenantId}, 'ZZ Empty')`;
    expect(await (await st()).startStocktake!({ locationId: shop, countType: 'category', categoryId: empty, accountingDate: DAY } as never)).toMatchObject({ ok: false, error: expect.stringMatching(/no products/i) });
  });

  const sch = () => actions('stocktake-schedules');
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());

  it('a campaign starts several places in one go, or none when one place is already being counted', async () => {
    asAdmin();
    const store = randomUUID();
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${store}, ${who.tenantId}, 'ZZ Store', 'shop')`;
    const gum = await product('CMP-1', '10.00');
    await stockIn(gum, 3, shop);
    await stockIn(gum, 4, store);
    const ok = await (await sch()).startStocktakeCampaign!({ name: 'Year end', locationIds: [shop, store], countType: 'selected', productIds: [gum], accountingDate: DAY } as never);
    expect(ok, JSON.stringify(ok)).toMatchObject({ ok: true, reference: expect.stringMatching(/^CMP-20260610-\d{2}$/) });
    const sessions = await sql`SELECT location_id, campaign_id FROM stocktake_sessions WHERE campaign_id = ${ok.campaignId}`;
    expect(sessions.length).toBe(2);
    // Both places are held now: a second campaign over them starts nothing and names the place.
    const before = Number((await sql`SELECT count(*)::int AS n FROM stocktake_sessions WHERE tenant_id = ${who.tenantId}`)[0]!.n);
    const third = randomUUID();
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${third}, ${who.tenantId}, 'ZZ Annex', 'shop')`;
    const busy = await (await sch()).startStocktakeCampaign!({ locationIds: [third, store], countType: 'selected', productIds: [gum], accountingDate: DAY } as never);
    expect(busy).toMatchObject({ ok: false, error: expect.stringMatching(/ZZ Store is already being counted/) });
    expect(Number((await sql`SELECT count(*)::int AS n FROM stocktake_sessions WHERE tenant_id = ${who.tenantId}`)[0]!.n)).toBe(before);
    for (const id of ok.sessionIds as string[]) {
      const d = await detail(id);
      expect((await (await st()).cancelStocktake!({ sessionId: id, expectedVersion: d.version, reason: 'test done' } as never)).ok).toBe(true);
    }
  });

  it('a schedule reminds when due, starts from what was saved, moves to the next round, and a stale screen is refused', async () => {
    asAdmin();
    const pin = await product('SCH-1', '10.00');
    await stockIn(pin, 2, shop);
    const saved = await (await sch()).saveStocktakeSchedule!({ name: 'Month end', locationIds: [shop], countType: 'full', repeatEvery: 'month', nextDue: today(), remindDays: 3 } as never);
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok: true });
    const [row] = ((await (await sch()).listStocktakeSchedules!()) as any[]).filter((s) => s.id === saved.id);
    expect(row).toMatchObject({ due: 'due', active: true, places: ['Shop'] });
    expect(await (await sch()).stocktakeReminders!()).toMatchObject({ due: 1 });
    // The screen asks for another place; the saved schedule wins.
    const started = await (await sch()).startStocktakeCampaign!({ scheduleId: row.id, scheduleVersion: row.version, locationIds: ['none'], countType: 'full', accountingDate: today() } as never);
    expect(started, JSON.stringify(started)).toMatchObject({ ok: true, campaignId: null });
    const [made] = await sql`SELECT location_id FROM stocktake_sessions WHERE id = ${started.sessionIds[0]}`;
    expect(made!.location_id).toBe(shop);
    const [after] = ((await (await sch()).listStocktakeSchedules!()) as any[]).filter((s) => s.id === saved.id);
    expect(after.nextDue > today()).toBe(true);
    expect(after.due).toBe('later');
    expect(after.lastStartedAt).toBeTruthy();
    const stale = await (await sch()).startStocktakeCampaign!({ scheduleId: row.id, scheduleVersion: row.version, locationIds: [shop], countType: 'full', accountingDate: today() } as never);
    expect(stale).toMatchObject({ ok: false, error: expect.stringMatching(/changed this schedule/) });
    const d = await detail(started.sessionIds[0]);
    expect((await (await st()).cancelStocktake!({ sessionId: d.id, expectedVersion: d.version, reason: 'test done' } as never)).ok).toBe(true);
    expect((await (await sch()).stopStocktakeSchedule!({ id: row.id, expectedVersion: after.version } as never)).ok).toBe(true);
    expect(await (await sch()).stocktakeReminders!()).toMatchObject({ due: 0, overdue: 0 });
    asAdmin();
    Object.assign(job, { denied: ['inventory.stocktakes.write'] });
    expect(await (await sch()).saveStocktakeSchedule!({ name: 'No', locationIds: [shop], countType: 'full', repeatEvery: 'once', nextDue: today(), remindDays: 0 } as never)).toMatchObject({ ok: false });
    Object.assign(job, { denied: [] });
  });

  it('assistant read tools: list, summary and exceptions for this company only', async () => {
    asAdmin();
    const { webStocktakePort } = await import('../../../apps/web/src/lib/stocktake-assistant');
    const port = webStocktakePort();
    const nut = await product('AB-1', '10.00');
    await stockIn(nut, 5, shop);
    const { id } = await counted(shop, { 'AB-1': ['3', '1'] }, [nut]);
    const list = (await port.list(who.tenantId, { state: 'awaiting_posting' })) as any;
    expect(list.items.some((i: { id: string }) => i.id === id)).toBe(true);
    const sum = (await port.summary(who.tenantId, id)) as any;
    expect(sum).toMatchObject({ ok: true, state: 'awaiting_posting', differences: 1, location: 'Shop' });
    const ex = (await port.exceptions(who.tenantId, id)) as any;
    expect(ex.items).toEqual([expect.objectContaining({ sku: 'AB-1', issue: 'difference', expected: '5', good: '3', damaged: '1', difference: '-1' })]);
    const other = seed.companies.beta.tenantId;
    expect(await port.summary(other, id)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(((await port.list(other, {})) as any).items.some((i: { id: string }) => i.id === id)).toBe(false);
    expect(((await port.list(who.tenantId, { state: 'scheduled' })) as any).ok).toBe(true);
  });
});

