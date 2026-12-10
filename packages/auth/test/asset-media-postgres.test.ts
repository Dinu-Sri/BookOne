import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Fixed assets phase B part 2 against Postgres: photos and files, the QR code behind /a/<code>, a new label (old code still
 * resolves), scanning a tag or a QR link, and the label data for printing. Every CoreGuard check stays clean.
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
  MAX_ASSET_FILE_BYTES: 1000,
  PHOTO_TYPES: new Set(['image/jpeg', 'image/png']),
  DOCUMENT_TYPES: new Set(['application/pdf', 'image/jpeg', 'image/png']),
  storeAssetBytes: async (q: { tenantId: string; folder: string; ext: string }) => {
    const key = `tenants/${q.tenantId}/assets/${q.folder}/${randomUUID()}.${q.ext}`;
    stored.push(key);
    return key;
  },
  photoBytes: async (file: File) => Buffer.from(await file.arrayBuffer()),
  signatureFromDataUrl: async () => Buffer.from('png'),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error(`redirect ${url}`), { digest: `NEXT_REDIRECT;${url}` });
  },
}));

const actions = (name: string) => import(`../../../apps/web/src/app/actions/${name}.ts`) as Promise<Record<string, (...args: never[]) => Promise<any>>>;
const key = () => randomUUID();
const upload = (assetId: string, kind: string, file: File, note = '') => {
  const f = new FormData();
  f.set('assetId', assetId);
  f.set('kind', kind);
  f.set('note', note);
  f.set('operationKey', key());
  f.append('files', file);
  return f;
};

describe.skipIf(!runPg)('asset photos, files, codes and labels', () => {
  let sql: postgres.Sql;
  let databaseUrl: string;
  let seed: Awaited<ReturnType<typeof import('../../../scripts/coreguard/seed').seedPilotCompanies>>;
  const ids = { asset: '', second: '', tag: '', code: '', photo: '' };

  const findings = async () => {
    const { runSentinel } = await import('../../../scripts/coreguard/sentinel-cli');
    const { runs } = await runSentinel({ db: databaseUrl, tenant: who.tenantId, json: false });
    return runs.flatMap((run) => run.results.flatMap((r) => (r.outcome === 'error' ? [`${r.checkId}: error`] : r.findings.map((f) => `${r.checkId}: ${f.message}`))));
  };
  const media = () => actions('asset-media');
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
    const set = await (await assets()).setUpStandardCategories!();
    expect(set.ok, JSON.stringify(set)).toBe(true);
    const [cat] = await sql`SELECT id FROM asset_categories WHERE tenant_id = ${who.tenantId} AND name = 'Computers and IT equipment'`;
    const r = await (await assets()).addOpeningAsset!({
      categoryId: String(cat!.id), name: 'ZZ-TEST Laptop', acquiredOn: '2026-03-15', cost: 900, lifeMonths: 12, alreadyInBooks: false,
      entryDate: '2026-03-31', copies: 2, operationKey: key(),
    } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const made = await sql`SELECT a.id, a.tag, c.code FROM assets a JOIN asset_codes c ON c.asset_id = a.id AND c.retired_at IS NULL
                            WHERE a.tenant_id = ${who.tenantId} AND a.name = 'ZZ-TEST Laptop' ORDER BY a.tag`;
    expect(made).toHaveLength(2);
    Object.assign(ids, { asset: String(made[0]!.id), tag: String(made[0]!.tag), code: String(made[0]!.code), second: String(made[1]!.id) });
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

  it('a QR code opens its asset; a scan finds it by its link, its code or its tag', async () => {
    const m = await media();
    expect(await m.resolveAssetCode!(ids.code)).toMatchObject({ assetId: ids.asset, retired: false });
    expect(await m.resolveAssetCode!('000000000000aaaa')).toBeNull();
    expect(await m.findAssetByScan!(`https://bookone.example/a/${ids.code}`)).toMatchObject({ assetId: ids.asset });
    expect(await m.findAssetByScan!(ids.code)).toMatchObject({ assetId: ids.asset });
    expect(await m.findAssetByScan!(` ${ids.tag.toLowerCase()} `)).toMatchObject({ assetId: ids.asset });
    expect(await m.findAssetByScan!('AST-999999')).toBeNull();
  });

  it('a new label gives a new code; the old one still opens the asset, marked as replaced', async () => {
    const m = await media();
    const r = await m.retagAsset!({ assetId: ids.asset, reason: 'Label damaged', operationKey: key() } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.code).not.toBe(ids.code);
    expect(await m.resolveAssetCode!(ids.code)).toMatchObject({ assetId: ids.asset, retired: true });
    expect(await m.resolveAssetCode!(r.code)).toMatchObject({ assetId: ids.asset, retired: false });
    const [ev] = await sql`SELECT kind, note FROM asset_events WHERE asset_id = ${ids.asset} AND kind = 'retagged'`;
    expect(ev).toMatchObject({ kind: 'retagged', note: 'Label damaged' });
    const [tag] = await sql`SELECT tag FROM assets WHERE id = ${ids.asset}`;
    expect(tag!.tag).toBe(ids.tag);
    ids.code = r.code;
  });

  it('photos and files are kept with the asset and its history; wrong or large files are refused', async () => {
    const m = await media();
    const photo = await m.addAssetFiles!(upload(ids.asset, 'photo', new File([new Uint8Array(200)], 'front.jpg', { type: 'image/jpeg' }), 'Front'));
    expect(photo.ok, JSON.stringify(photo)).toBe(true);
    const doc = await m.addAssetFiles!(upload(ids.asset, 'document', new File([new Uint8Array(300)], 'warranty.pdf', { type: 'application/pdf' })));
    expect(doc.ok, JSON.stringify(doc)).toBe(true);
    const wrong = await m.addAssetFiles!(upload(ids.asset, 'photo', new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' })));
    expect(wrong).toMatchObject({ ok: false });
    const big = await m.addAssetFiles!(upload(ids.asset, 'document', new File([new Uint8Array(2000)], 'big.pdf', { type: 'application/pdf' })));
    expect(big).toMatchObject({ ok: false });
    const files = await m.listAssetFiles!(ids.asset);
    expect(files.map((f: { kind: string; fileName: string }) => `${f.kind}:${f.fileName}`)).toEqual(['photo:front.jpg', 'document:warranty.pdf']);
    expect(files[0].url).toBe(`/api/assets/files/${files[0].id}`);
    ids.photo = files[0].id;
    const kinds = await sql`SELECT kind FROM asset_events WHERE asset_id = ${ids.asset} AND kind IN ('photo', 'file') ORDER BY created_at`;
    expect(kinds.map((k) => k.kind)).toEqual(['photo', 'file']);
    expect(stored.every((k) => k.startsWith(`tenants/${who.tenantId}/assets/`))).toBe(true);
  });

  it('a removed file leaves the list but stays recorded', async () => {
    const m = await media();
    const r = await m.removeAssetFile!({ fileId: ids.photo } as never);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await m.listAssetFiles!(ids.asset)).map((f: { fileName: string }) => f.fileName)).toEqual(['warranty.pdf']);
    const [row] = await sql`SELECT removed_at FROM asset_files WHERE id = ${ids.photo}`;
    expect(row!.removed_at).not.toBeNull();
    expect(await m.assetFileForDownload!(ids.photo)).toBeNull();
  });

  it('labels carry the tag, name, live code and its link, in the order asked', async () => {
    const m = await media();
    const labels = await m.getLabelAssets!([ids.second, ids.asset]);
    expect(labels.map((l: { id: string }) => l.id)).toEqual([ids.second, ids.asset]);
    expect(labels[1]).toMatchObject({ tag: ids.tag, name: 'ZZ-TEST Laptop', code: ids.code });
    expect(labels[1].path).toBe(`/a/${ids.code}`);
    expect(await findings()).toEqual([]);
  });
});
