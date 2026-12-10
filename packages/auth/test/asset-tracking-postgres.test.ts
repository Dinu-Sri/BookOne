import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Fixed assets phase B against Postgres: places, custodians, moves with the brand transfer entry (owner decision 2026-12-10),
 * depreciation charged by brand, signed acceptance, return and disposal. Every CoreGuard check stays clean after each step.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin' }));
const stored = vi.hoisted(() => [] as string[]);
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async () => undefined,
  requireWriteOrRedirect: async () => undefined,
  getMyAccess: async () => ({ jobSlug: 'owner', allows: () => true }),
}));
vi.mock('@/lib/module-access', () => ({ assertModuleWrite: async () => undefined, requireModuleWriteOrRedirect: async () => undefined }));
vi.mock('@/lib/asset-files', () => ({
  storeAssetBytes: async (q: { tenantId: string; folder: string; ext: string }) => {
    const key = `tenants/${q.tenantId}/assets/${q.folder}/${randomUUID()}.${q.ext}`;
    stored.push(key);
    return key;
  },
  signatureFromDataUrl: async (dataUrl: string) => {
    if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('Sign in the box first.');
    return Buffer.from('png');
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
const SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';

describe.skipIf(!runPg)('where assets are and who has them', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const ids = { brandA: '', brandB: '', locA: '', locB: '', locFree: '', staff: '', asset: '', category: '' };
  const code = { cost: '', acc: '', exp: '' };

  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };
  /** Balance by brand of one account code: debit less credit, on live lines. */
  const byBrand = async (code: string) => {
    const found = await sql`
      SELECT COALESCE(b.name, 'none') AS brand, SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END)::text AS net
        FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id LEFT JOIN brands b ON b.id = jl.brand_id
       WHERE jl.tenant_id = ${who.tenantId} AND a.code = ${code} AND jl.voided_at IS NULL
       GROUP BY 1 HAVING SUM(CASE WHEN jl.side = 'debit' THEN jl.amount ELSE -jl.amount END) <> 0 ORDER BY 1`;
    return Object.fromEntries(found.map((r) => [r.brand, r.net]));
  };
  const tracking = () => actions('asset-tracking');
  const assets = () => actions('assets');

  beforeAll(async () => {
    const { assertPilotTargets } = await import('../../../scripts/coreguard/allowlist');
    const { seedPilotCompanies } = await import('../../../scripts/coreguard/seed');
    databaseUrl = assertPilotTargets().databaseUrl;
    seed = await seedPilotCompanies(databaseUrl);
    who.id = seed.companies.alpha.owner.id;
    who.tenantId = seed.companies.alpha.tenantId;
    sql = postgres(databaseUrl, { max: 1 });
    await sql`SELECT set_config('app.current_tenant_id', ${who.tenantId}, false)`;
    [ids.brandA, ids.brandB] = [randomUUID(), randomUUID()];
    [ids.locA, ids.locB, ids.locFree, ids.staff] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await sql`INSERT INTO brands (id, tenant_id, name) VALUES (${ids.brandA}, ${who.tenantId}, 'ZZ-TEST Transport'), (${ids.brandB}, ${who.tenantId}, 'ZZ-TEST Office')`;
    await sql`INSERT INTO locations (id, tenant_id, name, brand_id) VALUES (${ids.locA}, ${who.tenantId}, 'ZZ-TEST Depot', ${ids.brandA}),
      (${ids.locB}, ${who.tenantId}, 'ZZ-TEST Office', ${ids.brandB}), (${ids.locFree}, ${who.tenantId}, 'ZZ-TEST Store', NULL)`;
    await sql`INSERT INTO parties (id, tenant_id, name, kind, party_type) VALUES (${ids.staff}, ${who.tenantId}, 'ZZ-TEST Nimal Perera', 'staff', 'individual')`;
    const set = await (await assets()).setUpStandardCategories!();
    expect(set.ok, JSON.stringify(set)).toBe(true);
    const [cat] = await sql`
      SELECT c.id, ca.code AS cost, aa.code AS acc, ea.code AS exp FROM asset_categories c JOIN accounts ca ON ca.id = c.cost_account_id
        JOIN accounts aa ON aa.id = c.accumulated_account_id JOIN accounts ea ON ea.id = c.expense_account_id
       WHERE c.tenant_id = ${who.tenantId} AND c.name = 'Computers and IT equipment'`;
    ids.category = String(cat!.id);
    Object.assign(code, { cost: String(cat!.cost), acc: String(cat!.acc), exp: String(cat!.exp) });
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

  it('an opening asset under no brand, depreciated for April', async () => {
    const r = await (await assets()).addOpeningAsset!({
      categoryId: ids.category, name: 'ZZ-TEST Server', acquiredOn: '2026-03-15', cost: 12000, lifeMonths: 12, alreadyInBooks: false, entryDate: '2026-03-31', operationKey: key(),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    ids.asset = r.id;
    const run = await (await assets()).runDepreciation!({ month: '2026-04', operationKey: key() } as never);
    expect(run.ok, JSON.stringify(run)).toBe(true);
    expect(await findings()).toEqual([]);
  });

  it('areas and departments are named once per place; rental bays are not asset places', async () => {
    const t = await tracking();
    const area = await t.saveAssetArea!({ locationId: ids.locA, name: 'Server room' } as never);
    expect(area.ok, JSON.stringify(area)).toBe(true);
    expect((await t.saveAssetArea!({ locationId: ids.locA, name: 'server room' } as never)).ok).toBe(false);
    const dept = await t.saveAssetDepartment!({ name: 'ZZ-TEST Workshop' } as never);
    expect(dept.ok, JSON.stringify(dept)).toBe(true);
    const bay = randomUUID();
    await sql`INSERT INTO locations (id, tenant_id, name, location_type) VALUES (${bay}, ${who.tenantId}, 'ZZ-TEST On rent', 'on_rent')`;
    expect((await t.saveAssetArea!({ locationId: bay, name: 'Shelf' } as never)).ok).toBe(false);
    const places = await t.getAssetPlaces!();
    expect(places.locations.map((l: { id: string }) => l.id)).not.toContain(bay);
    await sql`INSERT INTO asset_areas (tenant_id, location_id, name) VALUES (${who.tenantId}, ${bay}, 'ZZ-TEST Bay shelf')`;
    expect((await t.getAssetPlaces!()).areas.map((a: { name: string }) => a.name)).not.toContain('ZZ-TEST Bay shelf');
    expect(places.locations.find((l: { id: string }) => l.id === ids.locA)).toMatchObject({ brandId: ids.brandA });
    expect(places.areas.map((a: { name: string }) => a.name)).toContain('Server room');
    expect(places.staff.map((s: { id: string }) => s.id)).toContain(ids.staff);
  });

  it('moving into a location of a brand posts the brand transfer entry at book value; the company total does not change', async () => {
    const t = await tracking();
    const area = String((await sql`SELECT id FROM asset_areas WHERE tenant_id = ${who.tenantId} AND name = 'Server room'`)[0]!.id);
    const r = await t.moveAsset!({ assetId: ids.asset, date: '2026-05-10', locationId: ids.locA, areaId: area, note: 'To the depot', operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.transactionId).toBeTruthy();
    expect(await byBrand(code.cost)).toEqual({ 'ZZ-TEST Transport': '12000.00' });
    expect(await byBrand(code.acc)).toEqual({ 'ZZ-TEST Transport': '-1000.00' });
    const [a] = await sql`SELECT brand_id, location_id, area_id FROM assets WHERE id = ${ids.asset}`;
    expect(a).toMatchObject({ brand_id: ids.brandA, location_id: ids.locA, area_id: area });
    expect(await findings()).toEqual([]);
  });

  it("May's depreciation is charged to the brand it started in and sits under the asset's new brand", async () => {
    const run = await (await assets()).runDepreciation!({ month: '2026-05', operationKey: key() } as never);
    expect(run.ok, JSON.stringify(run)).toBe(true);
    expect(await byBrand(code.exp)).toEqual({ none: '2000.00' });
    expect(await byBrand(code.acc)).toEqual({ 'ZZ-TEST Transport': '-2000.00' });
    expect(await findings()).toEqual([]);
  });

  it('a move inside the brand posts nothing; a move dated before posted depreciation is refused', async () => {
    const t = await tracking();
    const inside = await t.moveAsset!({ assetId: ids.asset, date: '2026-06-02', locationId: ids.locA, areaId: null, operationKey: key() } as never);
    expect(inside.ok, JSON.stringify(inside)).toBe(true);
    expect(inside.transactionId ?? null).toBeNull();
    const late = await t.moveAsset!({ assetId: ids.asset, date: '2026-04-20', locationId: ids.locB, operationKey: key() } as never);
    expect(late.ok).toBe(false);
    expect(late.error).toMatch(/2026-05 is already posted/);
    const wrongBrand = await t.moveAsset!({ assetId: ids.asset, date: '2026-06-03', locationId: ids.locB, brandId: ids.brandA, operationKey: key() } as never);
    expect(wrongBrand.ok).toBe(false);
  });

  it('moving to the other brand moves cost and all depreciation so far', async () => {
    const r = await (await tracking()).moveAsset!({ assetId: ids.asset, date: '2026-06-15', locationId: ids.locB, operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await byBrand(code.cost)).toEqual({ 'ZZ-TEST Office': '12000.00' });
    expect(await byBrand(code.acc)).toEqual({ 'ZZ-TEST Office': '-2000.00' });
    expect(await findings()).toEqual([]);
  });

  it('assigning to a staff member asks for a signature, which is given once on the phone', async () => {
    const t = await tracking();
    const r = await t.assignAsset!({ assetId: ids.asset, date: '2026-06-16', partyId: ids.staff, askSignature: true, operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.token).toMatch(/^[0-9a-f]{40}$/);
    const open = await t.getAcceptance!(who.tenantId, r.token);
    expect(open).toMatchObject({ state: 'open', custodian: 'ZZ-TEST Nimal Perera' });
    expect(open.items.map((i: { name: string }) => i.name)).toEqual(['ZZ-TEST Server']);
    expect((await t.acceptAssets!({ tenantId: who.tenantId, token: r.token, signerName: '', signature: SIGNATURE } as never)).ok).toBe(false);
    const signed = await t.acceptAssets!({ tenantId: who.tenantId, token: r.token, signerName: 'Nimal Perera', signature: SIGNATURE } as never);
    expect(signed.ok, JSON.stringify(signed)).toBe(true);
    expect(stored.at(-1)).toMatch(new RegExp(`^tenants/${who.tenantId}/assets/signatures/`));
    expect((await t.acceptAssets!({ tenantId: who.tenantId, token: r.token, signerName: 'Nimal Perera', signature: SIGNATURE } as never)).ok).toBe(false);
    expect((await t.getAcceptance!(who.tenantId, r.token)).state).toBe('accepted');
    expect(await t.getAcceptance!(who.tenantId, 'f'.repeat(40))).toBeNull();
    const history = await t.getAssetHistory!(ids.asset);
    expect(history.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['moved', 'assigned', 'accepted']));
  });

  it('returning clears the custodian; a disposal comes off the brand the asset is in', async () => {
    const t = await tracking();
    const back = await t.returnAsset!({ assetId: ids.asset, date: '2026-06-20', note: 'Back to IT', operationKey: key() } as never);
    expect(back.ok, JSON.stringify(back)).toBe(true);
    const [a] = await sql`SELECT custodian_party_id FROM assets WHERE id = ${ids.asset}`;
    expect(a!.custodian_party_id).toBeNull();
    const d = await (await assets()).disposeAsset!({ assetId: ids.asset, kind: 'write_off', units: 1, date: '2026-06-25', operationKey: key() } as never);
    expect(d.ok, JSON.stringify(d)).toBe(true);
    expect(await byBrand(code.cost)).toEqual({});
    expect(await byBrand(code.acc)).toEqual({});
    expect((await t.moveAsset!({ assetId: ids.asset, date: '2026-06-26', locationId: ids.locA, operationKey: key() } as never)).ok).toBe(false);
    expect(await findings()).toEqual([]);
  });
});
