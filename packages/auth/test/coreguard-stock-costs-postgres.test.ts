import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Stock lots and the inventory account agree after bills, receipts and returns. GC-001 E05 to E09 and E24 have the amounts of the answer key (draft, B1). */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
const job = vi.hoisted(() => ({ slug: 'sales', denied: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async (key: string) => {
    if (job.denied.includes(key)) throw new Error('You do not have permission to do that.');
  },
  requireWriteOrRedirect: async () => undefined,
  writeDeniedMessage: async () => null,
  getMyAccess: async () => ({ jobSlug: job.slug, allows: (key: string) => !job.denied.includes(key) }),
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
vi.mock('@/app/actions/purchase-settings', () => ({
  getPurchaseSettings: async () => (await import('../../../apps/web/src/lib/tenant-settings')).loadPurchaseSettings(who.tenantId),
}));
vi.mock('@/app/actions/parties', () => ({
  ensureParty: async (input: { name: string }) => {
    const sql = postgres((process.env.COREGUARD_ADMIN_DATABASE_URL ?? process.env.DATABASE_URL)!, { max: 1 });
    try {
      await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
      return (await sql`SELECT id, name FROM parties WHERE tenant_id = ${who.tenantId} AND name = ${input.name}`)[0];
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
const DAY = '2026-06-10';
const key = () => randomUUID();

describe.skipIf(!runPg)('what stock costs is the same in the lots and in the ledger', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const shop = randomUUID();

  const document = async (documentType: string, input: Record<string, unknown>) => {
    const r = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType, partyName: /sale|invoice/.test(documentType) ? 'Customer' : 'Supplier', issueDate: DAY, locationId: shop, idempotencyKey: key(), invoiceKind: 'tax_invoice', ...input,
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return String(r.id);
  };
  const product = async (sku: string, openingQty = '0', unitCost = '250.00') => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ idempotencyKey: key(), sku, name: sku, productType: 'physical', unitCost, sellPrice: '400.00', openingQty, openingLocationId: shop, sellable: 'on' })) data.set(k, v);
    await (await actions('inventory')).createProductFromForm!(data as never).catch((e) => {
      if (!String(e.digest).startsWith('NEXT_REDIRECT')) throw e;
    });
    const id = String((await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = ${sku}`)[0]!.id);
    // Opening stock is dated today; the events are in June.
    await sql`UPDATE inventory_cost_layers SET received_on = '2026-04-01' WHERE product_id = ${id}`;
    return id;
  };
  const line = (productId: string, quantity: number, unitPrice: number) => ({ productId, description: 'Goods', quantity, unitPrice });
  const entry = async (documentId: string) =>
    (await sql`
      SELECT a.code, l.side, SUM(l.amount)::numeric(14,2)::text AS amount FROM business_documents d JOIN journal_entries e ON e.transaction_id = d.transaction_id
        JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id
       WHERE d.id = ${documentId} GROUP BY a.code, l.side ORDER BY l.side DESC, a.code`).map((l) => `${l.side} ${l.code} ${l.amount}`);
  const lots = async (productId: string) =>
    (await sql`SELECT SUM(qty_remaining)::float AS q, unit_cost::float AS c FROM inventory_cost_layers WHERE product_id = ${productId} AND qty_remaining > 0 AND voided_at IS NULL
                GROUP BY unit_cost, received_on ORDER BY received_on, unit_cost`).map((l) => `${l.q} x ${l.c}`);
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
    await sql`INSERT INTO inventory_settings (tenant_id, costing_method, negative_stock_policy) VALUES (${who.tenantId}, 'fifo', 'block')`;
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${who.tenantId}, '1', '18')`;
    await sql`INSERT INTO purchase_settings (tenant_id, post_grni_on_receipt) VALUES (${who.tenantId}, '1')`;
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${shop}, ${who.tenantId}, 'Shop', 'shop')`;
    await sql`INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor) VALUES (${who.tenantId}, 'Customer', 'customer', '1', '0'), (${who.tenantId}, 'Supplier', 'vendor', '0', '1')`;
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

  it('E05, E06: a bill above the receipt price clears the whole receipt and raises the stock', async () => {
    const fan = await product('FAN-56');
    const grn = await document('goods_receipt', { lines: [line(fan, 50, 1000)] });
    expect(await entry(grn)).toEqual(['debit 5100 50000.00', 'credit 2150 50000.00']);
    const bill = await document('purchase', { sourceDocumentId: grn, lines: [line(fan, 50, 1020)] });
    expect(await entry(bill)).toEqual(['debit 2150 50000.00', 'debit 2300 9180.00', 'debit 5100 1000.00', 'credit 2100 60180.00']);
    expect(await lots(fan)).toEqual(['50 x 1020']);
    expect(await findings()).toEqual([]);
  });

  it('a bill below the receipt price: what is still in stock gets cheaper, the rest lowers cost of sales', async () => {
    const p = await product('CHEAPER');
    const grn = await document('goods_receipt', { lines: [line(p, 10, 100)] });
    await document('sales_invoice', { lines: [line(p, 4, 400)] });
    const bill = await document('purchase', { sourceDocumentId: grn, lines: [line(p, 10, 90)] });
    expect(await entry(bill)).toEqual(['debit 2150 1000.00', 'debit 2300 162.00', 'credit 2100 1062.00', 'credit 5000 40.00', 'credit 5100 60.00']);
    expect(await lots(p)).toEqual(['6 x 90']);
    expect(await findings()).toEqual([]);
  });

  it('a receipt billed in two parts: each bill reprices only its own goods', async () => {
    const p = await product('TWO-BILLS');
    const grn = await document('goods_receipt', { lines: [line(p, 10, 100)] });
    const first = await document('purchase', { sourceDocumentId: grn, lines: [line(p, 4, 110)] });
    expect(await entry(first)).toEqual(['debit 2150 400.00', 'debit 2300 79.20', 'debit 5100 40.00', 'credit 2100 519.20']);
    expect(await lots(p)).toEqual(['6 x 100', '4 x 110']);
    expect(await findings()).toEqual([]);
    const second = await document('purchase', { sourceDocumentId: grn, lines: [line(p, 6, 100)] });
    expect(await entry(second)).toEqual(['debit 2150 600.00', 'debit 2300 108.00', 'credit 2100 708.00']);
    expect(await findings()).toEqual([]);
  });

  it('E07, E09, E24: a sales return comes back at the cost it left at, a purchase return leaves from its own bill', async () => {
    const led = await product('LED-9W', '100');
    const bill = await document('purchase', { lines: [line(led, 200, 260)] });
    const sale = await document('sales_invoice', { lines: [line(led, 150, 400)] });
    expect((await entry(sale)).filter((l) => /5000|5100/.test(l))).toEqual(['debit 5000 38000.00', 'credit 5100 38000.00']);
    const back = await document('sales_return', { sourceDocumentId: sale, lines: [line(led, 10, 400)] });
    expect(await entry(back)).toEqual(['debit 2200 720.00', 'debit 4100 4000.00', 'debit 5100 2600.00', 'credit 1300 4720.00', 'credit 5000 2600.00']);
    expect(await lots(led)).toEqual(['160 x 260']);
    const out = await document('purchase_return', { sourceDocumentId: bill, lines: [line(led, 20, 260)] });
    expect(await entry(out)).toEqual(['debit 2100 6136.00', 'credit 2300 936.00', 'credit 5100 5200.00']);
    // 41 more come back: 40 left at 260.00 (the last ones out first), then 1 at 250.00.
    const more = await document('sales_return', { sourceDocumentId: sale, lines: [line(led, 41, 400)] });
    expect((await entry(more)).filter((l) => /5000|5100/.test(l))).toEqual(['debit 5100 10650.00', 'credit 5000 10650.00']);
    expect(await lots(led)).toEqual(['1 x 250', '180 x 260']);
    expect(await findings()).toEqual([]);
  });

  it('a purchase return takes the lots of its bill first, and a cost difference goes to cost of sales', async () => {
    const p = await product('OWN-LOT', '10');
    const bill = await document('purchase', { lines: [line(p, 5, 300)] });
    const one = await document('purchase_return', { sourceDocumentId: bill, lines: [line(p, 1, 300)] });
    expect(await entry(one)).toEqual(['debit 2100 354.00', 'credit 2300 54.00', 'credit 5100 300.00']);
    expect(await lots(p)).toEqual(['10 x 250', '4 x 300']);
    await document('sales_invoice', { lines: [line(p, 12, 400)] });
    await document('purchase', { issueDate: '2026-06-11', lines: [line(p, 10, 310)] });
    // 2 of the bill's own lot are left, the third comes from the next lot.
    const three = await document('purchase_return', { issueDate: '2026-06-12', sourceDocumentId: bill, lines: [line(p, 3, 300)] });
    expect(await entry(three)).toEqual(['debit 2100 1062.00', 'debit 5000 10.00', 'credit 2300 162.00', 'credit 5100 910.00']);
    expect(await lots(p)).toEqual(['9 x 310']);
    expect(await findings()).toEqual([]);
  });

  it('discount and freight: only the goods carry them, as in the ledger', async () => {
    const p = await product('MIXED');
    // 5 x 260 + service 100 = 1,400; discount 140 (10 %); freight 25 on the goods: 1,170 + 25 = 1,195 = 5 x 239.
    const bill = await document('purchase', { headerDiscount: 140, freightAmount: 25, lines: [line(p, 5, 260), { description: 'Delivery', quantity: 1, unitPrice: 100, accountCode: '6800' }] });
    expect((await entry(bill)).filter((l) => /5100|6800/.test(l))).toEqual(['debit 5100 1195.00', 'debit 6800 90.00']);
    expect(await lots(p)).toEqual(['5 x 239']);
    expect(await findings()).toEqual([]);
  });

  it('an approved bill keeps its freight in the ledger and in the lots', async () => {
    const p = await product('APPROVED');
    await sql`UPDATE purchase_settings SET require_bill_approval = '1' WHERE tenant_id = ${who.tenantId}`;
    const bill = await document('purchase', { freightAmount: 20, lines: [line(p, 4, 250)] });
    await sql`UPDATE purchase_settings SET require_bill_approval = '0' WHERE tenant_id = ${who.tenantId}`;
    const r = await (await actions('commercial-docs')).approvePurchaseDocument!(bill as never, key() as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await entry(bill)).filter((l) => /5100/.test(l))).toEqual(['debit 5100 1020.00']);
    expect(await lots(p)).toEqual(['4 x 255']);
    expect(await findings()).toEqual([]);
  });

  it('a transfer keeps the age and the source of the lots', async () => {
    const store = randomUUID();
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${store}, ${who.tenantId}, 'Store', 'warehouse')`;
    const p = await product('MOVED');
    const bill = await document('purchase', { issueDate: '2026-06-01', lines: [line(p, 3, 100)] });
    const moved = await (await actions('inventory')).createStockTransfer!({ fromLocationId: shop, toLocationId: store, lines: [{ productId: p, quantity: 2 }], operationKey: key() } as never);
    expect(moved.ok ?? moved.success, JSON.stringify(moved)).toBe(true);
    const rows = await sql`SELECT qty_remaining::float AS q, received_on, source_id FROM inventory_cost_layers WHERE product_id = ${p} AND location_id = ${store}`;
    expect(rows.map((r) => ({ ...r }))).toEqual([{ q: 2, received_on: '2026-06-01', source_id: bill }]);
    expect(await findings()).toEqual([]);
  });

  describe('opening stock with its own date', () => {
    const open = async (sku: string, openingDate: string) => {
      const data = new FormData();
      for (const [k, v] of Object.entries({ idempotencyKey: key(), sku, name: sku, productType: 'physical', unitCost: '250.00', sellPrice: '400.00', openingQty: '10', openingLocationId: shop, openingDate, sellable: 'on' })) data.set(k, v);
      try {
        return (await (await actions('inventory')).createProductFromForm!(data as never)) as { ok: false; error: string };
      } catch (e) {
        if (!String((e as { digest?: string }).digest).startsWith('NEXT_REDIRECT')) throw e;
        return { ok: true as const };
      }
    };
    const saved = async (sku: string) => (await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = ${sku}`).map((r) => String(r.id));

    it('the journal, the movement and the lot take the date, and later sales use the opening goods first', async () => {
      expect(await open('OPENED-APRIL', '2026-04-01')).toEqual({ ok: true });
      const [p] = await saved('OPENED-APRIL');
      const dates = await sql`
        SELECT (SELECT entry_date::text FROM journal_entries e WHERE e.transaction_id = m.transaction_id) AS journal, m.movement_date::text AS movement,
               (SELECT received_on::text FROM inventory_cost_layers WHERE product_id = ${p!}) AS lot
          FROM inventory_movements m WHERE m.product_id = ${p!}`;
      expect(dates.map((r) => ({ ...r }))).toEqual([{ journal: '2026-04-01', movement: '2026-04-01', lot: '2026-04-01' }]);
      // An older month is entered after it: May goods at 300, then a June sale of 12 = 10 x 250 + 2 x 300 = 3,100.
      await document('purchase', { issueDate: '2026-05-10', lines: [line(p!, 5, 300)] });
      const sale = await document('sales_invoice', { lines: [line(p!, 12, 400)] });
      expect(await entry(sale)).toEqual(expect.arrayContaining(['debit 5000 3100.00', 'credit 5100 3100.00']));
      expect(await lots(p!)).toEqual(['3 x 300']);
      expect(await findings()).toEqual([]);
    });

    it('a future date or a closed month is refused and nothing is saved', async () => {
      expect(await open('OPENED-LATER', '2999-01-01')).toEqual({ ok: false, error: 'Opening stock date cannot be in the future.' });
      expect(await saved('OPENED-LATER')).toEqual([]);
      // The month is closed inside a transaction that is rolled back, so the company can be removed afterwards.
      const { db, withTenantContext } = await import('@bookone/db');
      const undo = new Error('undo');
      let closed: { ok: boolean; error?: string } | undefined;
      await withTenantContext(who.tenantId, () => db().transaction(async () => {
        expect(await (await actions('period-close')).closeMonth!('2026-03' as never)).toMatchObject({ ok: true });
        closed = await open('OPENED-CLOSED', '2026-03-31');
        throw undo;
      })).catch((e) => { if (e !== undo) throw e; });
      expect(closed?.ok, JSON.stringify(closed)).toBe(false);
      expect(await saved('OPENED-CLOSED')).toEqual([]);
      expect(await findings()).toEqual([]);
    });
  });

  describe('products from a file', () => {
    const form = (csv: string, extra: Record<string, string> = {}) => {
      const data = new FormData();
      data.set('file', new File([csv], 'items.csv'));
      for (const [k, v] of Object.entries({ idempotencyKey: key(), openingDate: '2026-04-01', openingLocationId: shop, ...extra })) data.set(k, v);
      return data;
    };
    const run = async (name: string, data: FormData) => (await actions('inventory'))[name]!(data as never);
    const skus = async (like: string) => (await sql`SELECT sku FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku LIKE ${like} ORDER BY sku`).map((r) => r.sku);
    const checked = async (csv: string, extra = {}) => {
      const preview = await run('previewProductImport', form(csv, extra));
      expect(preview.ok, JSON.stringify(preview)).toBe(true);
      return { preview: preview.data, data: form(csv, { expected: JSON.stringify(preview.data.summary), ...extra }) };
    };

    it('adds the products with stock, journal and lots on the opening date; the same form twice adds them once', async () => {
      const csv = 'Item code,Name,Category,Cost,Selling price,Opening qty\nIMP-1,Brush,Brushes,250,400,10\nIMP-2,Paper,Papers,33.33,60,3\nIMP-3,Easel,Brushes,900,1500,\n';
      const { preview, data } = await checked(csv);
      // 10 x 250 + 3 x 33.33 = 2,500.00 + 99.99
      expect(preview.summary).toEqual({ create: 3, skip: 0, problems: 0, withStock: 2, noCost: 0, stockValue: 2599.99 });
      expect(preview.newCategories).toEqual(['Brushes', 'Papers']);
      expect(await skus('IMP-%')).toEqual([]);
      expect(await run('importProducts', data)).toEqual({ ok: true, created: 3, skipped: 0, stockValue: 2599.99 });
      expect(await run('importProducts', data)).toEqual({ ok: true, created: 3, skipped: 0, stockValue: 2599.99 });
      const posted = await sql`
        SELECT p.sku, e.entry_date::text AS day, a.code, l.side, l.amount::text AS amount FROM inventory_products p
          JOIN inventory_movements m ON m.product_id = p.id JOIN journal_entries e ON e.transaction_id = m.transaction_id
          JOIN journal_lines l ON l.journal_entry_id = e.id JOIN accounts a ON a.id = l.account_id
         WHERE p.tenant_id = ${who.tenantId} AND p.sku LIKE 'IMP-%' ORDER BY p.sku, a.code DESC`;
      expect(posted.map((r) => `${r.sku} ${r.day} ${r.side} ${r.code} ${r.amount}`)).toEqual([
        'IMP-1 2026-04-01 debit 5100 2500.00', 'IMP-1 2026-04-01 credit 3000 2500.00',
        'IMP-2 2026-04-01 debit 5100 99.99', 'IMP-2 2026-04-01 credit 3000 99.99',
      ]);
      expect((await sql`SELECT count(*)::int AS n FROM inventory_product_categories WHERE tenant_id = ${who.tenantId} AND name IN ('Brushes', 'Papers')`)[0]!.n).toBe(2);
      // An imported item is a normal item: it can be sold at once.
      const [p] = await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = 'IMP-1'`;
      const sale = await document('sales_invoice', { lines: [line(String(p!.id), 2, 400)] });
      expect(await entry(sale)).toEqual(expect.arrayContaining(['debit 5000 500.00', 'credit 5100 500.00']));
      expect(await findings()).toEqual([]);
    });

    it('items already in BookOne are left alone; the rest are added', async () => {
      const { preview, data } = await checked('sku,name,cost,qty\nimp-1,Other name,1,99\nIMP-4,Ink,20,5\n');
      expect(preview.summary).toMatchObject({ create: 1, skip: 1, stockValue: 100 });
      expect(await run('importProducts', data)).toMatchObject({ ok: true, created: 1, skipped: 1 });
      expect((await sql`SELECT name FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = 'IMP-1'`)[0]!.name).toBe('Brush');
      expect(await findings()).toEqual([]);
    });

    it('one refused item leaves nothing behind', async () => {
      const csv = 'sku,name,category,cost,qty\nBAD-1,Good,Fresh,10,1\nBAD-2,Also good,,10,1\n';
      for (const [extra, error] of [
        [{ openingDate: '' }, /Choose the opening stock date/], [{ openingDate: '2999-01-01' }, /future/], [{ openingLocationId: '' }, /location/i],
        [{ openingLocationId: randomUUID() }, /location was not found/], [{ expected: '{}' }, /changed since the check/],
      ] as const) {
        const { data } = await checked(csv, extra);
        const r = await run('importProducts', data);
        expect(r.ok, JSON.stringify(extra)).toBe(false);
        expect(r.error).toMatch(error);
      }
      const broken = await checked('sku,name,brand\nBAD-1,Good,\nBAD-3,Unknown brand,Nobody\n');
      expect(broken.preview.summary).toMatchObject({ create: 1, problems: 1 });
      expect((await run('importProducts', broken.data)).ok).toBe(false);
      expect(await skus('BAD-%')).toEqual([]);
      expect((await sql`SELECT count(*)::int AS n FROM inventory_product_categories WHERE tenant_id = ${who.tenantId} AND name = 'Fresh'`)[0]!.n).toBe(0);
      expect(await findings()).toEqual([]);
    });
  });

  describe('past invoices first written on paper', () => {
    const paper = async (originalNumber: string, extra: Record<string, unknown> = {}) =>
      (await actions('commercial-docs')).createCommercialDocument!({
        documentType: 'sales_invoice', partyName: 'Customer', issueDate: '2026-04-20', locationId: shop, idempotencyKey: key(), invoiceKind: 'commercial', originalNumber,
        lines: [{ description: 'Class', quantity: 1, unitPrice: 100 }], ...extra,
      } as never);
    const kept = async (id: string) => (await sql`SELECT original_number, issue_date, status FROM business_documents WHERE id = ${id}`)[0];

    it('keeps the paper number beside its own, once in the company', async () => {
      const first = await paper(' A-1045 ');
      expect(first.ok, JSON.stringify(first)).toBe(true);
      expect(await kept(first.id)).toMatchObject({ original_number: 'A-1045', issue_date: '2026-04-20' });
      const again = await paper('a-1045');
      expect(again.ok).toBe(false);
      expect(again.error).toMatch(/Paper invoice a-1045 is already entered: .+, dated 2026-04-20/);
      expect((await paper('A-1046')).ok).toBe(true);
      expect(await findings()).toEqual([]);
    });

    it('a draft keeps it when it is posted; no number stays no number', async () => {
      const draft = await paper('B-7', { intent: 'draft' });
      expect(draft.ok, JSON.stringify(draft)).toBe(true);
      expect((await paper('B-7')).error).toMatch(/\(draft\)/);
      const posted = await paper('B-7', { existingDraftId: draft.id });
      expect(posted.ok, JSON.stringify(posted)).toBe(true);
      expect(await kept(draft.id)).toMatchObject({ original_number: 'B-7', status: 'open' });
      for (let i = 0; i < 2; i += 1) {
        const none = await paper('  ');
        expect(none.ok, JSON.stringify(none)).toBe(true);
        expect(await kept(none.id)).toMatchObject({ original_number: null });
      }
      expect(await findings()).toEqual([]);
    });
  });
});
