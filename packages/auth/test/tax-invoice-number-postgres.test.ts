import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Tax invoice numbers and the date of supply against Postgres (gazette 2481/22, roadmap item 16, guard G29, check CG-T06): the form, the
 * serial that continues from the month before, invoices posted at the same moment, and a department code saved before the rule.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({
  requireTenantContext: async () => ({ ...who }),
  inDimensionScope: () => true,
  // Invoices posted at the same moment load the real access modules: the owner, with every permission.
  getRequestAccess: async () => ({ allows: () => true, locationIds: null, brandIds: null, accessState: 'active', jobSlug: 'owner' }),
  isReadOnlyJob: () => false,
}));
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

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const prefix = `${today.slice(2, 4)}${MONTHS[Number(today.slice(5, 7)) - 1]}`;

describe.skipIf(!runPg)('tax invoice numbers', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;

  const invoice = async (extra: Record<string, unknown> = {}) => {
    const made = (await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'sales_invoice',
      partyName: 'ZZ-TEST Buyer',
      issueDate: today,
      invoiceKind: 'tax_invoice',
      idempotencyKey: key(),
      lines: [{ description: 'ZZ-TEST repair', quantity: 1, unitPrice: 1000 }],
      ...extra,
    } as never)) as { ok: boolean; id?: string; error?: string };
    expect(made.error ?? '').toBe('');
    const [doc] = await sql`SELECT tax_invoice_number AS number, delivery_date AS supplied FROM business_documents WHERE id = ${made.id!}`;
    return doc as unknown as { number: string | null; supplied: string | null };
  };
  const set = (code: string, reset: string) =>
    sql`UPDATE sales_settings SET tax_invoice_dept_code = ${code}, tax_invoice_serial_reset = ${reset} WHERE tenant_id = ${who.tenantId}`;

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
    // The month before ended at 41.
    await sql`INSERT INTO tax_invoice_sequences (tenant_id, year_yy, month_mmm, dept_code, last_serial) VALUES (${who.tenantId}, '25', 'JAN', '01', 41)`;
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

  it('continues from the month before, in the form of the gazette, with a date of supply', async () => {
    expect(await invoice()).toEqual({ number: `${prefix}_01_42`, supplied: today });
  });

  it('keeps the date of supply that was entered, and gives a commercial invoice neither', async () => {
    const earlier = `${today.slice(0, 8)}01`;
    expect(await invoice({ deliveryDate: earlier })).toEqual({ number: `${prefix}_01_43`, supplied: earlier });
    expect(await invoice({ invoiceKind: 'commercial' })).toEqual({ number: null, supplied: null });
  });

  it('gives invoices posted at the same moment their own numbers, without a gap', async () => {
    const made = await Promise.all([invoice(), invoice(), invoice()]);
    expect(made.map((d) => d.number).sort()).toEqual([44, 45, 46].map((n) => `${prefix}_01_${n}`));
  }, 60_000);

  it('goes on within the month when the company chooses to restart each month', async () => {
    await set('01', 'monthly');
    expect((await invoice()).number).toBe(`${prefix}_01_47`);
  });

  it('starts a series for another code, and makes an old code fit the rule', async () => {
    await set('Head-Office', 'never');
    expect((await invoice()).number).toBe(`${prefix}_HEADOFFICE01_1`);
  });

  it('refuses exempt goods on a tax invoice, and says what to do; a draft and a commercial invoice may have them', async () => {
    const [rice] = await sql`INSERT INTO inventory_products (tenant_id, sku, name, product_type, tax_status) VALUES (${who.tenantId}, 'ZZ-RICE', 'ZZ-TEST rice', 'service', 'exempt') RETURNING id`;
    const lines = [
      { description: 'ZZ-TEST repair', quantity: 1, unitPrice: 1000 },
      { productId: rice!.id, description: 'ZZ-TEST rice', quantity: 2, unitPrice: 250 },
    ];
    const before = await sql`SELECT count(*)::int AS n FROM business_documents WHERE tenant_id = ${who.tenantId}`;
    const refused = (await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'sales_invoice', partyName: 'ZZ-TEST Buyer', issueDate: today, invoiceKind: 'tax_invoice', idempotencyKey: key(), lines,
    } as never)) as { ok: boolean; error?: string };
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/Exempt from VAT here: ZZ-TEST rice\. Put the exempt items on a separate commercial invoice/) });
    expect(await sql`SELECT count(*)::int AS n FROM business_documents WHERE tenant_id = ${who.tenantId}`).toEqual(before);
    expect((await invoice({ lines, intent: 'draft' })).number).toBeNull();
    expect((await invoice({ lines, invoiceKind: 'commercial' })).number).toBeNull();

    // The till: one bill, VAT on the repair only, no tax invoice number; the next tax invoice follows without a gap.
    const sold = (await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'pos_sale', partyName: 'Walk-in', issueDate: today, invoiceKind: 'tax_invoice', paymentAccountCode: '1000', idempotencyKey: key(), lines,
    } as never)) as { ok: boolean; id?: string; error?: string };
    expect(sold.error ?? '').toBe('');
    const [bill] = await sql`SELECT tax_invoice_number AS number, tax_total::text AS vat, total::text AS total FROM business_documents WHERE id = ${sold.id!}`;
    expect(bill).toEqual({ number: null, vat: '180.00', total: '1680.00' });
    expect((await invoice()).number).toBe(`${prefix}_HEADOFFICE01_2`);

    // Goods returned: no VAT comes back on the rice, because none was charged; the last return takes exactly what is left.
    const { createCommercialDocument } = await actions('commercial-docs');
    const giveBack = async (line: object) => {
      const back = (await createCommercialDocument!({
        documentType: 'sales_return', partyName: 'Walk-in', issueDate: today, paymentAccountCode: '1000', sourceDocumentId: sold.id, idempotencyKey: key(), lines: [line],
      } as never)) as { ok: boolean; id?: string; error?: string };
      expect(back.error ?? '').toBe('');
      const [doc] = await sql`
        SELECT d.tax_total::text AS vat, d.total::text AS total,
               (SELECT coalesce(sum(l.amount), 0)::numeric(18,2)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.journal_entry_id JOIN accounts a ON a.id = l.account_id
                 WHERE e.transaction_id = d.transaction_id AND a.code = '2200' AND l.side = 'debit') AS posted
          FROM business_documents d WHERE d.id = ${back.id!}`;
      return { ...doc };
    };
    expect(await giveBack({ ...lines[1], quantity: 1 })).toEqual({ vat: '0.00', total: '250.00', posted: '0.00' });
    expect(await giveBack(lines[0]!)).toEqual({ vat: '180.00', total: '1180.00', posted: '180.00' });
    expect(await giveBack({ ...lines[1], quantity: 1 })).toEqual({ vat: '0.00', total: '250.00', posted: '0.00' });
  }, 60_000);

  it('a shop order with both posts VAT on the taxed goods, without a tax invoice number (roadmap 17)', async () => {
    const [rice] = await sql`SELECT id FROM inventory_products WHERE tenant_id = ${who.tenantId} AND sku = 'ZZ-RICE'`;
    const { createCommercialDocumentWithUser } = (await actions('commercial-docs')) as unknown as { createCommercialDocumentWithUser: (...a: unknown[]) => Promise<{ ok: boolean; id?: string; error?: string }> };
    const made = await createCommercialDocumentWithUser(
      { ...who },
      {
        documentType: 'sales_invoice', partyName: 'ZZ-TEST Buyer', issueDate: today, invoiceKind: 'tax_invoice', idempotencyKey: key(), saleChannel: 'local',
        lines: [{ description: 'ZZ-TEST repair', quantity: 1, unitPrice: 1000 }, { productId: rice!.id, description: 'ZZ-TEST rice', quantity: 2, unitPrice: 250 }],
      },
      { alreadyAuthorized: true, mixedVat: true },
    );
    expect(made.error ?? '').toBe('');
    const [doc] = await sql`SELECT tax_invoice_number AS number, tax_total::text AS vat, total::text AS total FROM business_documents WHERE id = ${made.id!}`;
    expect(doc).toEqual({ number: null, vat: '180.00', total: '1680.00' });
    // The order it belongs to: CG-T06 accepts a mixed invoice only for one.
    const [shop] = await sql`INSERT INTO commerce_connections (tenant_id, created_by_user_id, kind, name, environment) VALUES (${who.tenantId}, ${who.id}, 'custom_api', 'ZZ-TEST shop', 'test') RETURNING id`;
    await sql`INSERT INTO commerce_orders (tenant_id, connection_id, external_id, status, total, payload_hash, snapshot_json, placed_at, document_id) VALUES (${who.tenantId}, ${shop!.id}, 'ZZ-1', 'posted', '1680.00', 'zz', '{}', now(), ${made.id!})`;
  }, 60_000);

  it('leaves CoreGuard clean', async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    expect(runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))))).toEqual([]);
  }, 60_000);
});
