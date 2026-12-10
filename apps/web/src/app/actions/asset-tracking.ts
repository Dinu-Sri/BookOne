'use server';

/**
 * Fixed assets, phase B (docs/ASSETS_MODULE_DESIGN.md sections 3, 5, 8, 9 and 12): areas and departments, moves (a move between
 * brands posts the zero-net brand transfer entry through ledger-core; owner decision 2026-12-10), assign and return with the
 * custodian's signature on their phone, and the asset's history. Guard G18 and checks CG-F08 / CG-F09 keep these right.
 */
import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { signatureFromDataUrl, storeAssetBytes } from '@/lib/asset-files';
import { brandMoveProblem, brandTransferLines, moveScope, type BrandId } from '@/lib/asset-tracking';
import { assetCategories, assetRows, rows, type AssetRow } from '@/lib/assets-db';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: unknown): { ok: false; error: string } => ({
  ok: false,
  error: error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Check the form.') : userMessageForError(error, 'Could not save.'),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const key = z.string().min(16).max(80);
const uuid = z.string().uuid();
const SIGNING_DAYS = 7;
const today = () => new Date().toISOString().slice(0, 10);

async function writer() {
  await assertPermission('assets.register.write', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}

async function reader() {
  await assertPermission('assets.register.read', 'read');
  return requireTenantContext();
}

function refresh(assetId?: string) {
  revalidatePath('/assets');
  if (assetId) revalidatePath(`/assets/${assetId}`);
}

// ── Places ──

export type AssetPlaces = {
  brands: { id: string; name: string }[];
  locations: { id: string; name: string; brandId: string | null; brand: string | null }[];
  areas: { id: string; locationId: string; name: string; assets: number }[];
  departments: { id: string; name: string; assets: number }[];
  staff: { id: string; name: string }[];
};

async function placesOf(tenantId: string): Promise<AssetPlaces> {
  const [brands, locations, areas, departments, staff] = await Promise.all([
    rows(sql`SELECT id, name FROM brands WHERE tenant_id = ${tenantId}::uuid AND voided_at IS NULL ORDER BY name`),
    rows(sql`
      SELECT l.id, l.name, l.brand_id, b.name AS brand FROM locations l LEFT JOIN brands b ON b.id = l.brand_id
       WHERE l.tenant_id = ${tenantId}::uuid AND l.voided_at IS NULL AND COALESCE(l.location_type, 'branch') NOT IN ('quarantine', 'on_rent', 'repair', 'wash') ORDER BY l.name`),
    rows(sql`
      SELECT r.id, r.location_id, r.name, (SELECT count(*) FROM assets a WHERE a.area_id = r.id AND a.status = 'active')::int AS assets
        FROM asset_areas r JOIN locations l ON l.id = r.location_id
       WHERE r.tenant_id = ${tenantId}::uuid AND r.archived_at IS NULL
         AND COALESCE(l.location_type, 'branch') NOT IN ('quarantine', 'on_rent', 'repair', 'wash') ORDER BY r.name`),
    rows(sql`
      SELECT d.id, d.name, (SELECT count(*) FROM assets a WHERE a.custodian_department_id = d.id AND a.status = 'active')::int AS assets
        FROM asset_departments d WHERE d.tenant_id = ${tenantId}::uuid AND d.archived_at IS NULL ORDER BY d.name`),
    rows(sql`
      SELECT id, COALESCE(NULLIF(display_name, ''), name) AS name FROM parties
       WHERE tenant_id = ${tenantId}::uuid AND kind = 'staff' AND voided_at IS NULL AND merged_into_id IS NULL ORDER BY 2`),
  ]);
  return {
    brands: brands.map((b) => ({ id: String(b.id), name: String(b.name) })),
    locations: locations.map((l) => ({ id: String(l.id), name: String(l.name), brandId: l.brand_id ? String(l.brand_id) : null, brand: l.brand ? String(l.brand) : null })),
    areas: areas.map((a) => ({ id: String(a.id), locationId: String(a.location_id), name: String(a.name), assets: Number(a.assets) })),
    departments: departments.map((d) => ({ id: String(d.id), name: String(d.name), assets: Number(d.assets) })),
    staff: staff.map((p) => ({ id: String(p.id), name: String(p.name) })),
  };
}

/** Brands, locations, areas, departments and staff members to choose from. Rental bays (on rent, repair, wash) and quarantine places hold stock, not assets, so they are left out. */
export async function getAssetPlaces(): Promise<AssetPlaces> {
  const user = await reader();
  return withTenantContext(user.tenantId, () => placesOf(user.tenantId));
}

const areaSchema = z.object({ id: uuid.optional(), locationId: uuid, name: z.string().trim().min(1, 'Enter the name of the area.').max(80) });

/** An area inside a location: a floor, a room, a vehicle bay. Names are unique per location. */
export async function saveAssetArea(input: z.input<typeof areaSchema>): Promise<Result<{ id: string }>> {
  try {
    const user = await writer();
    const a = areaSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const [loc] = await rows(sql`SELECT id FROM locations WHERE id = ${a.locationId}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL
         AND COALESCE(location_type, 'branch') NOT IN ('quarantine', 'on_rent', 'repair', 'wash')`);
      if (!loc) throw new Error('Choose a location.');
      if (a.id) {
        await db().execute(sql`UPDATE asset_areas SET name = ${a.name} WHERE id = ${a.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        refresh();
        return { ok: true as const, id: a.id };
      }
      const [made] = await rows(sql`
        INSERT INTO asset_areas(tenant_id, location_id, name) VALUES (${user.tenantId}::uuid, ${a.locationId}::uuid, ${a.name}) RETURNING id`);
      refresh();
      return { ok: true as const, id: String(made!.id) };
    });
  } catch (e) {
    if (String((e as Error)?.message ?? '').includes('asset_areas_name_uq')) return { ok: false, error: 'This location already has an area with that name.' };
    return fail(e);
  }
}

const departmentSchema = z.object({ id: uuid.optional(), name: z.string().trim().min(1, 'Enter the name of the department.').max(80) });

/** A department that can hold assets as their custodian. */
export async function saveAssetDepartment(input: z.input<typeof departmentSchema>): Promise<Result<{ id: string }>> {
  try {
    const user = await writer();
    const d = departmentSchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      if (d.id) {
        await db().execute(sql`UPDATE asset_departments SET name = ${d.name} WHERE id = ${d.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        refresh();
        return { ok: true as const, id: d.id };
      }
      const [made] = await rows(sql`INSERT INTO asset_departments(tenant_id, name) VALUES (${user.tenantId}::uuid, ${d.name}) RETURNING id`);
      refresh();
      return { ok: true as const, id: String(made!.id) };
    });
  } catch (e) {
    if (String((e as Error)?.message ?? '').includes('asset_departments_name_uq')) return { ok: false, error: 'A department with this name already exists.' };
    return fail(e);
  }
}

// ── Moves ──

async function assetFor(tenantId: string, assetId: string): Promise<AssetRow> {
  const [a] = await assetRows(tenantId, { id: assetId });
  if (!a) throw new Error('Asset not found.');
  if (a.status !== 'active') throw new Error(`Asset ${a.tag} was disposed on ${a.disposedOn}; it stays where it was.`);
  return a;
}

/** Moves, assignments and returns are kept in date order: a new one is not dated before the last one. Signing is dated when it happens. */
async function assertAfterHistory(assetId: string, on: string) {
  const [last] = await rows(sql`SELECT max(happened_on) AS d FROM asset_events WHERE asset_id = ${assetId}::uuid AND kind IN ('moved', 'assigned', 'returned')`);
  if (last?.d && on < String(last.d)) throw new Error(`The asset's last event is dated ${String(last.d)}; date this on or after it.`);
}

const moveSchema = z.object({
  assetId: uuid,
  date,
  locationId: uuid.nullable(),
  areaId: uuid.nullable().optional(),
  /** Only for a location without a brand (or no location): the brand the asset belongs to. Omitted keeps its brand. */
  brandId: uuid.nullable().optional(),
  note: z.string().trim().max(500).optional(),
  operationKey: key,
});

/**
 * Move an asset to another area, location or brand. A location with a brand gives the asset that brand. Between brands, the brand
 * transfer entry moves its cost and depreciation to date at book value, dated the move date; inside a brand nothing is posted.
 */
export async function moveAsset(input: z.input<typeof moveSchema>): Promise<Result<{ transactionId: string | null; scope: string }>> {
  try {
    const user = await writer();
    const m = moveSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: m.operationKey, kind: 'asset_move', request: { ...m, operationKey: undefined } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-run:${user.tenantId}`}))`);
        const a = await assetFor(user.tenantId, m.assetId);
        const places = await placesOf(user.tenantId);
        const location = m.locationId ? places.locations.find((l) => l.id === m.locationId) : null;
        if (m.locationId && !location) throw new Error('Choose a location.');
        const areaId = m.areaId ?? null;
        if (areaId && !places.areas.some((x) => x.id === areaId && x.locationId === m.locationId)) throw new Error('Choose an area of that location.');
        let brandId: BrandId;
        if (location?.brandId) {
          if (m.brandId !== undefined && m.brandId !== location.brandId) throw new Error(`${location.name} belongs to ${location.brand}; an asset there belongs to it too.`);
          brandId = location.brandId;
        } else {
          brandId = m.brandId !== undefined ? m.brandId : a.brandId;
          if (brandId && !places.brands.some((b) => b.id === brandId)) throw new Error('Choose a brand.');
        }
        const from = { brandId: a.brandId, locationId: a.locationId, areaId: a.areaId };
        const to = { brandId, locationId: m.locationId, areaId };
        const scope = moveScope(from, to);
        if (scope === 'none') throw new Error(`Asset ${a.tag} is already there.`);
        if (scope === 'brand') {
          const problem = brandMoveProblem(a.state, a.postedMonths, m.date, a.acquiredOn);
          if (problem) throw new Error(problem);
        } else if (m.date < a.acquiredOn) throw new Error(`This asset was acquired on ${a.acquiredOn}; it moves on or after that day.`);
        await assertAfterHistory(a.id, m.date);
        let transactionId: string | null = null;
        let moved: { cost: number; accumulated: number } | null = null;
        if (scope === 'brand') {
          const category = (await assetCategories(user.tenantId)).find((c) => c.id === a.categoryId);
          if (!category) throw new Error('The asset category was not found.');
          moved = { cost: a.now.cost, accumulated: a.now.accumulated };
          const name = (id: BrandId) => (id ? (places.brands.find((b) => b.id === id)?.name ?? 'another brand') : 'no brand');
          const memo = `Brand transfer: ${a.tag} ${a.name}, ${name(a.brandId)} to ${name(brandId)}`.slice(0, 200);
          const lines = brandTransferLines(moved, { cost: category.cost.id, accumulated: category.accumulated?.id ?? null }, a.brandId, brandId);
          const posted = await postOperation({
            tenantId: user.tenantId,
            userId: user.id,
            operationKey: childKey(m.operationKey, 'entry'),
            kind: 'asset_brand_transfer',
            date: m.date,
            transaction: {
              accountingType: 'adjustment',
              direction: 'move_money',
              party: 'Fixed assets',
              description: memo,
              paymentMethod: 'Other',
              paymentAccountId: category.cost.id,
              categoryCode: category.cost.code,
              categoryName: category.cost.name,
              categorySource: 'assets',
              notes: m.note,
              amount: moved.cost.toFixed(2),
            },
            memo,
            lines: lines.map((l) => ({ accountId: l.account, side: l.side, amount: l.amount.toFixed(2), memo, brandId: l.brandId ?? undefined })),
            audit: { action: 'CREATE', tableName: 'asset_events', newValues: { asset: a.tag, from: a.brandId, to: brandId, ...moved }, notes: memo },
          });
          transactionId = posted.transactionId;
        }
        await db().execute(sql`
          UPDATE assets SET brand_id = ${brandId}::uuid, location_id = ${m.locationId}::uuid, area_id = ${areaId}::uuid, updated_at = now()
           WHERE id = ${a.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        await db().execute(sql`
          INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, from_brand_id, to_brand_id, from_location_id, to_location_id, from_area_id, to_area_id,
                                   transaction_id, cost_moved, accumulated_moved, note, created_by)
          VALUES (${user.tenantId}::uuid, ${a.id}::uuid, 'moved', ${m.date}, ${a.brandId}::uuid, ${brandId}::uuid, ${a.locationId}::uuid, ${m.locationId}::uuid,
                  ${a.areaId}::uuid, ${areaId}::uuid, ${transactionId}::uuid, ${moved ? moved.cost.toFixed(2) : null}, ${moved ? moved.accumulated.toFixed(2) : null},
                  ${m.note || null}, ${user.id}::uuid)`);
        refresh(a.id);
        return { ok: true as const, transactionId, scope };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

// ── Assign, return and signing ──

const assignSchema = z
  .object({
    assetId: uuid,
    date,
    partyId: uuid.optional(),
    departmentId: uuid.optional(),
    /** Ask the custodian to accept the item with a signature on their phone. */
    askSignature: z.boolean().default(false),
    note: z.string().trim().max(500).optional(),
    operationKey: key,
  })
  .refine((a) => Boolean(a.partyId) !== Boolean(a.departmentId), { message: 'Choose a staff member or a department.' });

/** Give an asset to a staff member or a department. With a signature asked, returns the link the custodian opens on their phone. */
export async function assignAsset(input: z.input<typeof assignSchema>): Promise<Result<{ token: string | null }>> {
  try {
    const user = await writer();
    const g = assignSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: g.operationKey, kind: 'asset_assign', request: { ...g, operationKey: undefined } }, async () => {
        const a = await assetFor(user.tenantId, g.assetId);
        const places = await placesOf(user.tenantId);
        if (g.partyId && !places.staff.some((p) => p.id === g.partyId)) throw new Error('Choose a staff member (a contact marked as staff).');
        if (g.departmentId && !places.departments.some((d) => d.id === g.departmentId)) throw new Error('Choose a department.');
        if ((g.partyId ?? null) === a.custodianPartyId && (g.departmentId ?? null) === a.custodianDepartmentId) throw new Error(`Asset ${a.tag} is already with ${a.custodian}.`);
        if (g.date < a.acquiredOn) throw new Error(`This asset was acquired on ${a.acquiredOn}; assign it on or after that day.`);
        await assertAfterHistory(a.id, g.date);
        let token: string | null = null;
        let acceptanceId: string | null = null;
        if (g.askSignature) {
          token = randomBytes(20).toString('hex');
          const [acc] = await rows(sql`
            INSERT INTO asset_acceptances(tenant_id, token, party_id, department_id, requested_by, expires_at)
            VALUES (${user.tenantId}::uuid, ${token}, ${g.partyId ?? null}::uuid, ${g.departmentId ?? null}::uuid, ${user.id}::uuid, now() + make_interval(days => ${SIGNING_DAYS}))
            RETURNING id`);
          acceptanceId = String(acc!.id);
        }
        await db().execute(sql`
          UPDATE assets SET custodian_party_id = ${g.partyId ?? null}::uuid, custodian_department_id = ${g.departmentId ?? null}::uuid, assigned_on = ${g.date}, updated_at = now()
           WHERE id = ${a.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        await db().execute(sql`
          INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, from_party_id, to_party_id, from_department_id, to_department_id, acceptance_id, note, created_by)
          VALUES (${user.tenantId}::uuid, ${a.id}::uuid, 'assigned', ${g.date}, ${a.custodianPartyId}::uuid, ${g.partyId ?? null}::uuid,
                  ${a.custodianDepartmentId}::uuid, ${g.departmentId ?? null}::uuid, ${acceptanceId}::uuid, ${g.note || null}, ${user.id}::uuid)`);
        refresh(a.id);
        return { ok: true as const, token };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

const returnSchema = z.object({ assetId: uuid, date, note: z.string().trim().max(500).optional(), operationKey: key });

/** The custodian gives the asset back; it has no custodian until it is assigned again. */
export async function returnAsset(input: z.input<typeof returnSchema>): Promise<Result<object>> {
  try {
    const user = await writer();
    const r = returnSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: r.operationKey, kind: 'asset_return', request: { ...r, operationKey: undefined } }, async () => {
        const a = await assetFor(user.tenantId, r.assetId);
        if (!a.custodianPartyId && !a.custodianDepartmentId) throw new Error(`Asset ${a.tag} is not assigned to anyone.`);
        await assertAfterHistory(a.id, r.date);
        await db().execute(sql`
          UPDATE assets SET custodian_party_id = NULL, custodian_department_id = NULL, assigned_on = NULL, updated_at = now()
           WHERE id = ${a.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        await db().execute(sql`
          INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, from_party_id, from_department_id, note, created_by)
          VALUES (${user.tenantId}::uuid, ${a.id}::uuid, 'returned', ${r.date}, ${a.custodianPartyId}::uuid, ${a.custodianDepartmentId}::uuid, ${r.note || null}, ${user.id}::uuid)`);
        refresh(a.id);
        return { ok: true as const };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

/** The signing link of the asset's current assignment, open for another week if it ran out. Null when nothing waits for a signature. */
export async function signingLink(assetId: string): Promise<Result<{ token: string; expiresAt: string }>> {
  try {
    const user = await writer();
    const id = uuid.parse(assetId);
    return await withTenantContext(user.tenantId, async () => {
      const [acc] = await rows(sql`
        SELECT acc.id, acc.token, acc.accepted_at FROM asset_events e JOIN asset_acceptances acc ON acc.id = e.acceptance_id
         WHERE e.asset_id = ${id}::uuid AND e.kind = 'assigned' ORDER BY e.created_at DESC LIMIT 1`);
      if (!acc || acc.accepted_at) throw new Error('Nothing on this asset is waiting for a signature.');
      const [renewed] = await rows(sql`
        UPDATE asset_acceptances SET expires_at = GREATEST(expires_at, now() + make_interval(days => ${SIGNING_DAYS}))
         WHERE id = ${String(acc.id)}::uuid AND accepted_at IS NULL RETURNING expires_at`);
      return { ok: true as const, token: String(acc.token), expiresAt: new Date(String(renewed!.expires_at)).toISOString() };
    });
  } catch (e) {
    return fail(e);
  }
}

const TOKEN = /^[0-9a-f]{40}$/;

export type AcceptanceView = {
  state: 'open' | 'expired' | 'accepted';
  company: string;
  custodian: string;
  items: { tag: string; name: string; serialNumber: string | null; assignedOn: string }[];
  acceptedAt: string | null;
  signerName: string | null;
};

/**
 * The custodian's signing page, without signing in: the 40-character random token in the link is the key. Shows only what was
 * assigned to them in this request.
 */
export async function getAcceptance(tenantId: string, token: string): Promise<AcceptanceView | null> {
  if (!uuid.safeParse(tenantId).success || !TOKEN.test(token)) return null;
  return withTenantContext(tenantId, async () => {
    const [acc] = await rows(sql`
      SELECT acc.id, acc.expires_at, acc.accepted_at, acc.signer_name, COALESCE(NULLIF(p.display_name, ''), p.name, d.name) AS custodian, t.name AS company
        FROM asset_acceptances acc
        JOIN tenants t ON t.id = acc.tenant_id
        LEFT JOIN parties p ON p.id = acc.party_id
        LEFT JOIN asset_departments d ON d.id = acc.department_id
       WHERE acc.tenant_id = ${tenantId}::uuid AND acc.token = ${token}`);
    if (!acc) return null;
    const items = await rows(sql`
      SELECT a.tag, a.name, a.serial_number, e.happened_on FROM asset_events e JOIN assets a ON a.id = e.asset_id
       WHERE e.acceptance_id = ${String(acc.id)}::uuid AND e.kind = 'assigned' ORDER BY a.tag`);
    const accepted = acc.accepted_at ? new Date(String(acc.accepted_at)).toISOString() : null;
    return {
      state: accepted ? 'accepted' : new Date(String(acc.expires_at)).getTime() < Date.now() ? 'expired' : 'open',
      company: String(acc.company ?? ''),
      custodian: String(acc.custodian ?? ''),
      items: items.map((i) => ({ tag: String(i.tag), name: String(i.name), serialNumber: i.serial_number ? String(i.serial_number) : null, assignedOn: String(i.happened_on) })),
      acceptedAt: accepted,
      signerName: acc.signer_name ? String(acc.signer_name) : null,
    };
  });
}

const acceptSchema = z.object({
  tenantId: uuid,
  token: z.string().regex(TOKEN),
  signerName: z.string().trim().min(2, 'Type your name.').max(120),
  signature: z.string().max(600_000),
});

/** The custodian accepts the items with their name and signature. Once only; the acceptance is kept in each asset's history. */
export async function acceptAssets(input: z.input<typeof acceptSchema>): Promise<Result<object>> {
  try {
    const q = acceptSchema.parse(input);
    const view = await getAcceptance(q.tenantId, q.token);
    if (!view) throw new Error('This link is not valid.');
    if (view.state === 'accepted') throw new Error('These items were already signed for.');
    if (view.state === 'expired') throw new Error('This link has run out. Ask for a new one.');
    const png = await signatureFromDataUrl(q.signature);
    const signatureKey = await storeAssetBytes({ tenantId: q.tenantId, folder: 'signatures', ext: 'png', bytes: png, contentType: 'image/png' });
    return await withTenantContext(q.tenantId, async () => {
      const [acc] = await rows(sql`
        UPDATE asset_acceptances SET accepted_at = now(), signer_name = ${q.signerName}, signature_key = ${signatureKey}
         WHERE tenant_id = ${q.tenantId}::uuid AND token = ${q.token} AND accepted_at IS NULL AND expires_at > now()
         RETURNING id, party_id, department_id`);
      if (!acc) throw new Error('These items were already signed for, or the link has run out.');
      await db().execute(sql`
        INSERT INTO asset_events(tenant_id, asset_id, kind, happened_on, to_party_id, to_department_id, acceptance_id, note)
        SELECT tenant_id, asset_id, 'accepted', ${today()}, ${acc.party_id ? String(acc.party_id) : null}::uuid, ${acc.department_id ? String(acc.department_id) : null}::uuid,
               ${String(acc.id)}::uuid, ${`Signed by ${q.signerName}`.slice(0, 500)}
          FROM asset_events WHERE acceptance_id = ${String(acc.id)}::uuid AND kind = 'assigned'`);
      refresh();
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── History ──

export type AssetEvent = {
  id: string;
  kind: string;
  date: string;
  at: string;
  from: string | null;
  to: string | null;
  note: string | null;
  by: string | null;
  transactionId: string | null;
  costMoved: number | null;
  accumulatedMoved: number | null;
  acceptanceId: string | null;
  signed: { name: string; at: string } | null;
  fileId: string | null;
};

const placeWords = (brand: unknown, location: unknown, area: unknown) => [location, area].filter(Boolean).join(' · ') + (brand ? ` (${String(brand)})` : '') || null;

/** Every event of the asset, newest first. */
export async function getAssetHistory(assetId: string): Promise<AssetEvent[]> {
  const user = await reader();
  if (!uuid.safeParse(assetId).success) return [];
  return withTenantContext(user.tenantId, async () => {
    const found = await rows(sql`
      SELECT e.*, fb.name AS fb, tb.name AS tb, fl.name AS fl, tl.name AS tl, fa.name AS fa, ta.name AS ta,
             COALESCE(NULLIF(fp.display_name, ''), fp.name, fd.name) AS fc, COALESCE(NULLIF(tp.display_name, ''), tp.name, td.name) AS tc,
             u.name AS by_name, acc.accepted_at, acc.signer_name
        FROM asset_events e
        LEFT JOIN brands fb ON fb.id = e.from_brand_id LEFT JOIN brands tb ON tb.id = e.to_brand_id
        LEFT JOIN locations fl ON fl.id = e.from_location_id LEFT JOIN locations tl ON tl.id = e.to_location_id
        LEFT JOIN asset_areas fa ON fa.id = e.from_area_id LEFT JOIN asset_areas ta ON ta.id = e.to_area_id
        LEFT JOIN parties fp ON fp.id = e.from_party_id LEFT JOIN parties tp ON tp.id = e.to_party_id
        LEFT JOIN asset_departments fd ON fd.id = e.from_department_id LEFT JOIN asset_departments td ON td.id = e.to_department_id
        LEFT JOIN users u ON u.id = e.created_by
        LEFT JOIN asset_acceptances acc ON acc.id = e.acceptance_id
       WHERE e.tenant_id = ${user.tenantId}::uuid AND e.asset_id = ${assetId}::uuid
       ORDER BY e.happened_on DESC, e.created_at DESC`);
    return found.map((r) => {
      const moved = r.kind === 'moved';
      return {
        id: String(r.id),
        kind: String(r.kind),
        date: String(r.happened_on),
        at: new Date(String(r.created_at)).toISOString(),
        from: moved ? placeWords(r.fb, r.fl, r.fa) : r.fc ? String(r.fc) : null,
        to: moved ? placeWords(r.tb, r.tl, r.ta) : r.tc ? String(r.tc) : null,
        note: r.note ? String(r.note) : null,
        by: r.by_name ? String(r.by_name) : null,
        transactionId: r.transaction_id ? String(r.transaction_id) : null,
        costMoved: r.cost_moved == null ? null : Number(r.cost_moved),
        accumulatedMoved: r.accumulated_moved == null ? null : Number(r.accumulated_moved),
        acceptanceId: r.acceptance_id ? String(r.acceptance_id) : null,
        signed: r.accepted_at && r.kind === 'assigned' ? { name: String(r.signer_name), at: new Date(String(r.accepted_at)).toISOString() } : null,
        fileId: r.file_id ? String(r.file_id) : null,
      };
    });
  });
}
