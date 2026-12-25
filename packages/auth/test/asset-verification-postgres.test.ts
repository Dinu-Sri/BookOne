import { sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Fixed assets phase C against Postgres (docs/ASSETS_MODULE_DESIGN.md section 13): a verification round freezes its list, is
 * counted, reviewed and approved; closing posts the write-off exactly as Disposals does and moves assets found elsewhere (a
 * brand transfer between brands); a counter does not approve; one refused write-off posts nothing. Sentinel stays clean.
 */
const runPg = process.env.COREGUARD_PILOT === '1';

const who = vi.hoisted(() => ({ id: '', tenantId: '', role: 'admin', jobSlug: 'admin' }));
vi.mock('server-only', () => ({}));
vi.mock('@bookone/auth', () => ({ requireTenantContext: async () => ({ ...who }), inDimensionScope: () => true }));
vi.mock('@/lib/access', () => ({
  assertPermission: async () => undefined,
  requireWriteOrRedirect: async () => undefined,
  getMyAccess: async () => ({ jobSlug: who.jobSlug, allows: () => true }),
}));
vi.mock('@/lib/module-access', () => ({ assertModuleWrite: async () => undefined, requireModuleWriteOrRedirect: async () => undefined }));
vi.mock('@/lib/asset-files', () => ({
  storeAssetBytes: async (q: { tenantId: string; folder: string; ext: string }) => `tenants/${q.tenantId}/assets/${q.folder}/${randomUUID()}.${q.ext}`,
  signatureFromDataUrl: async (dataUrl: string) => {
    if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('Sign in the box first.');
    return Buffer.from('png');
  },
  photoBytes: async () => Buffer.from('webp'),
  MAX_ASSET_FILE_BYTES: 12 * 1024 * 1024,
  PHOTO_TYPES: new Set(['image/jpeg', 'image/png', 'image/webp']),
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
const today = sriLankaToday();

describe.skipIf(!runPg)('asset verification rounds', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const ids = { brandA: '', brandB: '', locA: '', locA2: '', locB: '', category: '' };
  const asset: Record<'found' | 'moved' | 'transfer' | 'lost' | 'missing' | 'damaged' | 'outside', string> = {
    found: '', moved: '', transfer: '', lost: '', missing: '', damaged: '', outside: '',
  };
  let round = '';
  const items: Record<string, string> = {};

  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };
  const verification = () => actions('asset-verification');
  const assets = () => actions('assets');
  const addAsset = async (name: string, locationId: string | null) => {
    const r = await (await assets()).addOpeningAsset!({
      categoryId: ids.category, name, acquiredOn: today, cost: 12000, lifeMonths: 12, alreadyInBooks: false, entryDate: today, operationKey: key(),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (locationId) {
      const m = await (await actions('asset-tracking')).moveAsset!({ assetId: r.id, date: today, locationId, operationKey: key() } as never);
      expect(m.ok, JSON.stringify(m)).toBe(true);
    }
    return String(r.id);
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
    [ids.brandA, ids.brandB, ids.locA, ids.locA2, ids.locB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await sql`INSERT INTO brands (id, tenant_id, name) VALUES (${ids.brandA}, ${who.tenantId}, 'ZZ-TEST Transport'), (${ids.brandB}, ${who.tenantId}, 'ZZ-TEST Office')`;
    await sql`INSERT INTO locations (id, tenant_id, name, brand_id) VALUES (${ids.locA}, ${who.tenantId}, 'ZZ-TEST Depot', ${ids.brandA}),
      (${ids.locA2}, ${who.tenantId}, 'ZZ-TEST Yard', ${ids.brandA}), (${ids.locB}, ${who.tenantId}, 'ZZ-TEST Office', ${ids.brandB})`;
    const set = await (await assets()).setUpStandardCategories!();
    expect(set.ok, JSON.stringify(set)).toBe(true);
    const [cat] = await sql`SELECT id FROM asset_categories WHERE tenant_id = ${who.tenantId} AND name = 'Computers and IT equipment'`;
    ids.category = String(cat!.id);
    for (const k of ['found', 'moved', 'transfer', 'lost', 'missing', 'damaged'] as const) asset[k] = await addAsset(`ZZ-TEST ${k}`, ids.locA);
    asset.outside = await addAsset('ZZ-TEST outside', ids.locB);
  }, 120_000);

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
    const { pgClient } = await import('@bookone/db');
    await pgClient().end({ timeout: 5 });
    if (seed) {
      const { cleanupPilotSeed } = await import('../../../scripts/coreguard/seed');
      await cleanupPilotSeed(databaseUrl, seed);
    }
  }, 60_000);

  it('a round freezes the assets in its scope', async () => {
    const v = await verification();
    const preview = await v.previewVerificationScope!({ locationIds: [ids.locA], categoryIds: [] } as never);
    expect(preview).toEqual({ ok: true, assets: 6 });
    const r = await v.startVerificationRound!({ name: 'ZZ-TEST Year end', locationIds: [ids.locA], categoryIds: [], counterIds: [], operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.number).toMatch(/^AVR-\d{4}-0001$/);
    round = r.id;
    const view = await v.getVerificationRound!(round);
    expect(view.items).toHaveLength(6);
    for (const i of view.items as { id: string; assetId: string }[]) items[Object.entries(asset).find(([, id]) => id === i.assetId)![0]] = i.id;
    expect(items.outside).toBeUndefined();
    // A move after the start does not change the frozen list.
    const m = await (await actions('asset-tracking')).moveAsset!({ assetId: asset.outside, date: today, locationId: ids.locA, operationKey: key() } as never);
    expect(m.ok, JSON.stringify(m)).toBe(true);
    expect((await v.getVerificationRound!(round)).items).toHaveLength(6);
  });

  it('counting records results; a scanned tag not on the list is kept for review', async () => {
    const v = await verification();
    const set = async (k: string, result: string, extra: Record<string, unknown> = {}) => {
      const r = await v.recordVerificationResult!({ itemId: items[k], result, ...extra } as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    await set('found', 'found');
    await set('moved', 'elsewhere', { foundLocationId: ids.locA2 });
    await set('transfer', 'elsewhere', { foundLocationId: ids.locB });
    await set('damaged', 'damaged', { note: 'Screen cracked' });
    expect((await v.recordVerificationResult!({ itemId: items.lost, result: 'elsewhere' } as never)).ok).toBe(false); // needs the place found
    const tag = String((await sql`SELECT tag FROM assets WHERE id = ${asset.found}`)[0]!.tag);
    const scanned = await v.recordVerificationScan!({ roundId: round, text: tag } as never);
    expect(scanned).toMatchObject({ ok: true, itemId: items.found });
    const unknown = await v.recordVerificationScan!({ roundId: round, text: 'OLD-TAG-77' } as never);
    expect(unknown).toMatchObject({ ok: true, unknown: true });
    const early = await v.handOverRound!({ roundId: round } as never);
    expect(early).toEqual({ ok: false, error: '2 assets are not counted yet. Count them or mark the rest not found.' });
    const rest = await v.markRestNotFound!({ roundId: round } as never);
    expect(rest).toMatchObject({ ok: true, marked: 2 });
    expect((await v.handOverRound!({ roundId: round } as never)).ok).toBe(true);
    expect((await v.recordVerificationResult!({ itemId: items.found, result: 'damaged' } as never)).ok).toBe(false); // review: no more counting
  });

  it('review takes one decision per difference; the round closes only when all are decided', async () => {
    const v = await verification();
    const decide = async (k: string, decision: string) => {
      const r = await v.decideVerificationItem!({ itemId: items[k], decision } as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    expect((await v.decideVerificationItem!({ itemId: items.lost, decision: 'update_location' } as never)).ok).toBe(false);
    await decide('moved', 'update_location');
    await decide('transfer', 'update_location');
    await decide('lost', 'write_off');
    await decide('missing', 'keep_looking');
    const early = await v.closeVerificationRound!({ roundId: round, approverName: 'ZZ-TEST Kamal', signature: SIGNATURE, operationKey: key() } as never);
    expect(early.ok).toBe(false);
    expect(early.error).toMatch(/2 differences have no decision yet/);
    await decide('damaged', 'under_repair');
    const view = await v.getVerificationRound!(round);
    const unknown = (view.items as { id: string; assetId: string | null }[]).find((i) => i.assetId === null)!;
    expect((await v.decideVerificationItem!({ itemId: unknown.id, decision: 'noted' } as never)).ok).toBe(true);
  });

  it('someone who counted does not approve, unless they own the company', async () => {
    const v = await verification();
    const r = await v.closeVerificationRound!({ roundId: round, approverName: 'ZZ-TEST Kamal', signature: SIGNATURE, operationKey: key() } as never);
    expect(r).toEqual({ ok: false, error: 'You counted in this round, so someone else approves it. The company owner may approve their own count.' });
  });

  it('closing posts the write-off as Disposals does, moves the assets found elsewhere, and marks what was seen as verified', async () => {
    const v = await verification();
    who.jobSlug = 'owner';
    who.role = 'owner';
    const before = await sql`SELECT count(*)::int AS n FROM asset_disposals WHERE tenant_id = ${who.tenantId}`;
    const r = await v.closeVerificationRound!({ roundId: round, approverName: 'ZZ-TEST Kamal', signature: SIGNATURE, operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r).toMatchObject({ writeOffs: 1, moves: 2, verified: 4 });
    const [d] = await sql`SELECT kind, units, cost_removed::text AS cost, gain::text AS gain, disposed_on FROM asset_disposals WHERE asset_id = ${asset.lost}`;
    expect(d).toEqual({ kind: 'write_off', units: 1, cost: '12000.00', gain: '-12000.00', disposed_on: today });
    expect((await sql`SELECT count(*)::int AS n FROM asset_disposals WHERE tenant_id = ${who.tenantId}`)[0]!.n).toBe(before[0]!.n + 1);
    const state = async (id: string) => (await sql`SELECT status, location_id, brand_id, condition, last_verified_on FROM assets WHERE id = ${id}`)[0]!;
    expect(await state(asset.lost)).toMatchObject({ status: 'disposed', last_verified_on: null });
    expect(await state(asset.moved)).toMatchObject({ location_id: ids.locA2, brand_id: ids.brandA, last_verified_on: today });
    expect(await state(asset.transfer)).toMatchObject({ location_id: ids.locB, brand_id: ids.brandB, last_verified_on: today });
    expect(await state(asset.damaged)).toMatchObject({ condition: 'under_repair', last_verified_on: today });
    expect(await state(asset.found)).toMatchObject({ last_verified_on: today });
    expect(await state(asset.missing)).toMatchObject({ status: 'active', last_verified_on: null });
    const [moveItem] = await sql`SELECT transaction_id FROM asset_verification_items WHERE id = ${items.transfer}`;
    expect(moveItem!.transaction_id).toBeTruthy(); // the brand transfer entry
    const [roundRow] = await sql`SELECT status, owner_override, approver_name FROM asset_verification_rounds WHERE id = ${round}`;
    expect(roundRow).toEqual({ status: 'closed', owner_override: true, approver_name: 'ZZ-TEST Kamal' });
    const events = await sql`SELECT kind FROM asset_events WHERE asset_id = ${asset.damaged} ORDER BY created_at`;
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(['verified', 'condition']));
    expect(await findings()).toEqual([]);
  });

  it('a closed round never changes', async () => {
    const v = await verification();
    expect((await v.cancelVerificationRound!({ roundId: round, reason: 'x' } as never)).ok).toBe(false);
    expect((await v.decideVerificationItem!({ itemId: items.missing, decision: 'write_off' } as never)).ok).toBe(false);
  });

  it('when one write-off is refused, nothing in the round posts', async () => {
    const v = await verification();
    const r = await v.startVerificationRound!({ name: 'ZZ-TEST Second', locationIds: [ids.locB], categoryIds: [], counterIds: [], operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const view = await v.getVerificationRound!(r.id);
    const list = view.items as { id: string; assetId: string }[];
    expect(list.map((i) => i.assetId)).toEqual([asset.transfer]);
    await v.recordVerificationResult!({ itemId: list[0]!.id, result: 'not_found' } as never);
    expect((await v.handOverRound!({ roundId: r.id } as never)).ok).toBe(true);
    expect((await v.decideVerificationItem!({ itemId: list[0]!.id, decision: 'write_off' } as never)).ok).toBe(true);
    // The asset is disposed outside the round meanwhile: the write-off cannot post, so the round does not close.
    const d = await (await assets()).disposeAsset!({ assetId: asset.transfer, kind: 'scrap', units: 1, date: today, operationKey: key() } as never);
    expect(d.ok, JSON.stringify(d)).toBe(true);
    const before = await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${who.tenantId}`;
    const c = await v.closeVerificationRound!({ roundId: r.id, approverName: 'ZZ-TEST Kamal', signature: SIGNATURE, operationKey: key() } as never);
    expect(c.ok).toBe(false);
    expect(c.error).toMatch(/already disposed/);
    expect((await sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${who.tenantId}`)[0]!.n).toBe(before[0]!.n);
    expect((await sql`SELECT status FROM asset_verification_rounds WHERE id = ${r.id}`)[0]!.status).toBe('review');
    const cancel = await v.cancelVerificationRound!({ roundId: r.id, reason: 'ZZ-TEST asset scrapped before approval' } as never);
    expect(cancel.ok, JSON.stringify(cancel)).toBe(true);
    expect(await findings()).toEqual([]);
  });

  it('lists rounds and the assets due, with the next due date from the company setting', async () => {
    const v = await verification();
    const o = await v.getVerificationOverview!();
    expect(o.rounds.map((x: { status: string }) => x.status).sort()).toEqual(['cancelled', 'closed']);
    expect(o.everyMonths).toBe(12);
    const missing = (o.assets as { id: string; nextDue: string | null }[]).find((a) => a.id === asset.missing)!;
    expect(missing.nextDue).toBe(`${Number(today.slice(0, 4)) + 1}${today.slice(4)}`.replace(/-02-29$/, '-02-28'));
  });
});
