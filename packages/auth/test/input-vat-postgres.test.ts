import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Input VAT apportionment against Postgres (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md, roadmap item 5): a shared-use cash purchase
 * claims only the provisional share and puts the rest on the cost line; an exempt-use bill claims nothing; a return of the bill
 * takes VAT back at the bill's own share; undoing the purchase marks its claim undone once; a stock item is refused with
 * nothing posted; the settings switch off cleanly. CoreGuard stays clean throughout.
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

describe.skipIf(!runPg)('input VAT apportionment', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  let commonCash: { id: string; transactionId: string } = { id: '', transactionId: '' };
  let exemptBill = '';

  const purchase = async (documentType: string, inputVatUse: string | undefined, amount: number, extra: Record<string, unknown> = {}) =>
    (await (await actions('commercial-docs')).createCommercialDocument!({
      documentType,
      partyName: 'ZZ-TEST Landlord',
      issueDate: today,
      supplierInvoiceNumber: `ZZ-${key().slice(0, 8)}`,
      invoiceKind: 'tax_invoice',
      idempotencyKey: key(),
      ...(inputVatUse ? { inputVatUse } : {}),
      lines: [{ description: 'ZZ-TEST shop rent', quantity: 1, unitPrice: amount, accountCode: '6100' }],
      ...extra,
    } as never)) as { ok: boolean; id?: string; error?: string };
  const entryOf = async (documentId: string) =>
    (
      await sql`SELECT a.code, l.side, l.amount::text FROM business_documents d JOIN journal_entries je ON je.transaction_id = d.transaction_id
        JOIN journal_lines l ON l.journal_entry_id = je.id JOIN accounts a ON a.id = l.account_id WHERE d.id = ${documentId} ORDER BY a.code, l.side`
    ).map((r) => `${r.code} ${r.side} ${Number(r.amount).toFixed(2)}`);
  const claimOf = async (documentId: string) =>
    (await sql`SELECT use, basis, ratio_num::text AS num, ratio_den::text AS den, vat_amount::text AS vat, claimable::text AS claimable,
      blocked::text AS blocked, reversed_transaction_id FROM input_vat_apportionments WHERE document_id = ${documentId}`)[0];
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
    await sql`INSERT INTO sales_settings (tenant_id, vat_registered, vat_rate_percent) VALUES (${who.tenantId}, '1', '18')`;
    await sql`INSERT INTO parties (tenant_id, name, kind, is_vendor) VALUES (${who.tenantId}, 'ZZ-TEST Landlord', 'vendor', '1')`;
    const saved = await (await actions('input-vat')).saveInputVatSettings!({
      enabled: true, ratioMethod: 'fixed', provisionalRatioPercent: 40, deMinimis: 0, blockedTo: 'cost', blockedAccountCode: null, adjustmentAccountCode: '6970',
    } as never);
    expect(saved).toMatchObject({ ok: true });
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 120_000);

  it('a shared-use cash purchase claims 40 % of its VAT and puts the rest on the rent', async () => {
    const r = await purchase('cash_purchase', 'common', 100_000, { paymentAccountCode: '1000' });
    expect(r).toMatchObject({ ok: true });
    const [doc] = await sql`SELECT input_vat_use, tax_total::text AS tax, total::text AS total, transaction_id FROM business_documents WHERE id = ${r.id!}`;
    expect(doc).toMatchObject({ input_vat_use: 'common' });
    expect(Number(doc!.tax)).toBe(18_000);
    commonCash = { id: r.id!, transactionId: String(doc!.transaction_id) };
    expect(await entryOf(r.id!)).toEqual(['1000 credit 118000.00', '2300 debit 7200.00', '6100 debit 110800.00']);
    expect(await claimOf(r.id!)).toMatchObject({ use: 'common', basis: 'fixed', num: '4000', den: '10000', reversed_transaction_id: null });
    expect(Number((await claimOf(r.id!))!.claimable)).toBe(7_200);
    expect(Number((await claimOf(r.id!))!.blocked)).toBe(10_800);
  });

  it('an exempt-use bill claims nothing: the supplier is owed the gross and the rent carries all the VAT', async () => {
    const r = await purchase('purchase', 'exempt', 0, { lines: [{ description: 'ZZ-TEST storage, exempt goods', quantity: 5, unitPrice: 10_000, accountCode: '6100' }] });
    expect(r).toMatchObject({ ok: true });
    exemptBill = r.id!;
    expect(await entryOf(r.id!)).toEqual(['2100 credit 59000.00', '6100 debit 59000.00']);
    expect(await claimOf(r.id!)).toMatchObject({ use: 'exempt', basis: 'none' });
  });

  it('a taxable-use purchase claims all its VAT and records no apportionment', async () => {
    const r = await purchase('cash_purchase', 'taxable', 10_000, { paymentAccountCode: '1000' });
    expect(r).toMatchObject({ ok: true });
    expect(await entryOf(r.id!)).toEqual(['1000 credit 11800.00', '2300 debit 1800.00', '6100 debit 10000.00']);
    expect(await claimOf(r.id!)).toBeUndefined();
  });

  it('a return of the exempt bill takes back no input VAT, only cost', async () => {
    const r = await purchase('purchase_return', undefined, 0, {
      sourceDocumentId: exemptBill,
      lines: [{ description: 'ZZ-TEST storage, exempt goods', quantity: 1, unitPrice: 10_000, accountCode: '6100' }],
    });
    expect(r).toMatchObject({ ok: true });
    const lines = await entryOf(r.id!);
    expect(lines.some((l) => l.startsWith('2300'))).toBe(false);
    expect(lines).toEqual(['2100 debit 11800.00', '6100 credit 11800.00']);
    // It follows its bill: exempt, so no ratio applies (a shared-use bill's return records basis source_document).
    expect(await claimOf(r.id!)).toMatchObject({ use: 'exempt', basis: 'none' });
  });

  it('refuses a shared-use bill with a stock item, posting nothing', async () => {
    const [p] = await sql`INSERT INTO inventory_products (tenant_id, sku, name, product_type, unit_cost, sell_price, tax_status)
      VALUES (${who.tenantId}, 'ZZ-IVAT-1', 'ZZ-TEST soap', 'physical', 0, 0, 'standard') RETURNING id`;
    const before = Number((await sql`SELECT count(*)::int AS n FROM business_documents WHERE tenant_id = ${who.tenantId}`)[0]!.n);
    const r = await purchase('purchase', 'common', 0, { lines: [{ productId: String(p!.id), description: 'ZZ-TEST soap', quantity: 10, unitPrice: 100 }] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/stock items is claimed in full/);
    expect(Number((await sql`SELECT count(*)::int AS n FROM business_documents WHERE tenant_id = ${who.tenantId}`)[0]!.n)).toBe(before);
  });

  it('undoing the shared-use purchase marks its claim undone, once', async () => {
    const form = new FormData();
    form.set('transactionId', commonCash.transactionId);
    form.set('idempotencyKey', key());
    const r = await (await actions('record-entry')).createReversingEntry!(form as never);
    expect(r).toMatchObject({ success: true });
    const claim = await claimOf(commonCash.id);
    expect(claim!.reversed_transaction_id).toBeTruthy();
    await expect(sql`UPDATE input_vat_apportionments SET reversed_transaction_id = NULL WHERE document_id = ${commonCash.id}`).rejects.toThrow(/G20|stays as it was posted/i);
  });

  it('the screen and the VAT summary read the same figures, and CoreGuard is clean', async () => {
    const overview = await (await actions('input-vat')).getInputVatOverview!();
    const live = (overview.documents as { reversed: boolean; blocked: number }[]).filter((d) => !d.reversed);
    // The exempt bill's 9,000 less the 1,800 its return took back; the undone purchase no longer counts.
    expect(live.reduce((t, d) => t + d.blocked, 0)).toBe(7_200);
    const { notClaimableBetween } = await import('../../../apps/web/src/lib/input-vat-db');
    const { withTenantContext } = await import('@bookone/db');
    expect(await withTenantContext(who.tenantId, () => notClaimableBetween(who.tenantId, today, today))).toBe(7_200);
    expect(await findings()).toEqual([]);
  }, 120_000);
});
