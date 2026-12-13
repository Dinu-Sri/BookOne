import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Several separate assets in one save, from a purchase or owned before BookOne: costs split to the cent, one tag each, and the register still agrees with the books (CG-F01, CG-F05). */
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
const key = () => randomUUID();

describe.skipIf(!runPg)('adding several assets at once', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };
  const category = async (name: string) => String((await sql`SELECT id FROM asset_categories WHERE tenant_id = ${who.tenantId} AND name = ${name}`)[0]!.id);
  const registered = async (name: string) =>
    (await sql`SELECT tag, cost::text, opening_accumulated::text AS acc, source_transaction_id AS tx FROM assets WHERE tenant_id = ${who.tenantId} AND name = ${name} ORDER BY tag`).map((r) => ({ ...r }));

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    await sql`INSERT INTO parties (tenant_id, name, kind, is_customer, is_vendor) VALUES (${who.tenantId}, 'Supplier', 'vendor', '0', '1')`;
    const set = await (await actions('assets')).setUpStandardCategories!();
    expect(set.ok, JSON.stringify(set)).toBe(true);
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

  it('three laptops owned before BookOne: one opening entry, three tags, cost and depreciation split to the cent', async () => {
    const r = await (await actions('assets')).addOpeningAsset!({
      categoryId: await category('Computers and IT equipment'), name: 'Old laptop', copies: 3, acquiredOn: '2026-01-15',
      cost: 100, accumulated: 10, depreciatedThrough: '2026-03', residual: 0, alreadyInBooks: false, entryDate: '2026-05-01', operationKey: key(),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const made = await registered('Old laptop');
    expect(made.map((a) => [a.cost, a.acc])).toEqual([['33.34', '3.34'], ['33.33', '3.33'], ['33.33', '3.33']]);
    expect(new Set(made.map((a) => a.tx)).size).toBe(1);
    expect(new Set(made.map((a) => a.tag)).size).toBe(3);
    expect(await findings()).toEqual([]);
  });

  it('ten chairs from one cash purchase: ten assets of 15,000, then nothing left to add', async () => {
    const doc = await (await actions('commercial-docs')).createCommercialDocument!({
      documentType: 'cash_purchase', partyName: 'Supplier', issueDate: '2026-05-05', idempotencyKey: key(), paymentAccountCode: '1000',
      lines: [{ description: 'Office chairs', quantity: 10, unitPrice: 15000, accountCode: '1500' }],
    } as never);
    expect(doc.ok, JSON.stringify(doc)).toBe(true);
    const tx = String((await sql`SELECT transaction_id FROM business_documents WHERE id = ${doc.id}`)[0]!.transaction_id);
    const assets = await actions('assets');
    const r = await assets.addAssetFromPurchase!({ transactionId: tx, categoryId: await category('Furniture and equipment'), name: 'Office chair', copies: 10, cost: 150000, operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const made = await registered('Office chair');
    expect(made.map((a) => a.cost)).toEqual(Array(10).fill('15000.00'));
    const again = await assets.addAssetFromPurchase!({ transactionId: tx, categoryId: await category('Furniture and equipment'), name: 'Extra chair', cost: 1, operationKey: key() } as never);
    expect(again.ok).toBe(false);
    expect(await findings()).toEqual([]);
  });

  it('refuses "already in the opening balances" when the books do not hold it, and registers nothing', async () => {
    // The laptops above posted 100 to the cost account and registered 100, so nothing is left for another asset.
    const r = await (await actions('assets')).addOpeningAsset!({
      categoryId: await category('Computers and IT equipment'), name: 'Not in books', acquiredOn: '2026-01-15', cost: 50, alreadyInBooks: true, operationKey: key(),
    } as never);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toContain('LKR 0.00');
    expect(JSON.stringify(r)).toContain('No: post it against equity');
    expect(await registered('Not in books')).toEqual([]);
    expect(await findings()).toEqual([]);
  });

  it('refuses more copies than the cost can share', async () => {
    const r = await (await actions('assets')).addOpeningAsset!({
      categoryId: await category('Computers and IT equipment'), name: 'Cheap thing', copies: 5, acquiredOn: '2026-01-15', cost: 0.03, alreadyInBooks: true, operationKey: key(),
    } as never);
    expect(r.ok).toBe(false);
  });
});
