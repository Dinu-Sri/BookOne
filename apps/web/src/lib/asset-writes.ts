import 'server-only';
import { accounts, and, db, eq, isNull, sql } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { brandMoveProblem, brandTransferLines, moveScope, type BrandId } from '@/lib/asset-tracking';
import { addMonths, disposalLines, disposalSplit, monthsToRun } from '@/lib/assets';
import { assetCategories, assetRows, rows, type AssetRow } from '@/lib/assets-db';
import { assertEligiblePaymentTender } from '@/lib/payment-tender';

/**
 * Fixed asset writes shared by the screens and by an approved verification round (docs/ASSETS_MODULE_DESIGN.md section 13):
 * disposal (phase A) and move (phase B). Each runs inside the caller's tenant transaction and form key; it takes the per-company
 * asset lock (re-entrant), so a round can post several in one transaction. Not a server action file: nothing here is callable
 * from the browser.
 */

type Writer = { id: string; tenantId: string };
const round2 = (x: number) => Math.round(x * 100) / 100;

export async function accountByCode(tenantId: string, code: string) {
  const [a] = await db()
    .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (!a) throw new Error(`Account ${code} not found.`);
  return a;
}

export async function categoryOf(tenantId: string, id: string) {
  const c = (await assetCategories(tenantId)).find((x) => x.id === id);
  if (!c) throw new Error('Choose a category.');
  return c;
}

export type AssetPlaces = {
  brands: { id: string; name: string }[];
  locations: { id: string; name: string; brandId: string | null; brand: string | null }[];
  areas: { id: string; locationId: string; name: string; assets: number }[];
  departments: { id: string; name: string; assets: number }[];
  staff: { id: string; name: string }[];
};

export async function placesOf(tenantId: string): Promise<AssetPlaces> {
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

export async function assetFor(tenantId: string, assetId: string): Promise<AssetRow> {
  const [a] = await assetRows(tenantId, { id: assetId });
  if (!a) throw new Error('Asset not found.');
  if (a.status !== 'active') throw new Error(`Asset ${a.tag} was disposed on ${a.disposedOn}; it stays where it was.`);
  return a;
}

/** Moves, assignments and returns are kept in date order: a new one is not dated before the last one. Signing is dated when it happens. */
export async function assertAfterHistory(assetId: string, on: string) {
  const [last] = await rows(sql`SELECT max(happened_on) AS d FROM asset_events WHERE asset_id = ${assetId}::uuid AND kind IN ('moved', 'assigned', 'returned')`);
  if (last?.d && on < String(last.d)) throw new Error(`The asset's last event is dated ${String(last.d)}; date this on or after it.`);
}

export type DisposeRequest = {
  assetId: string;
  kind: 'sale' | 'scrap' | 'loss' | 'donation' | 'write_off';
  units: number;
  date: string;
  proceeds: number;
  proceedsAccountCode?: string;
  reason?: string;
  operationKey: string;
};

/** Sale, scrap, loss, donation or write-off of some or all units; posts the gain or loss (design section 6). */
export async function disposeAssetNow(user: Writer, d: DisposeRequest): Promise<{ transactionId: string; gain: number }> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-run:${user.tenantId}`}))`);
  const [a] = await assetRows(user.tenantId, { id: d.assetId });
  if (!a) throw new Error('Asset not found.');
  if (a.status !== 'active') throw new Error(`Asset ${a.tag} was already disposed on ${a.disposedOn}.`);
  if (d.date < a.acquiredOn) throw new Error(`Asset ${a.tag} was acquired on ${a.acquiredOn}; it leaves on or after that day.`);
  const disposalMonth = d.date.slice(0, 7);
  const later = a.postedMonths.find((m) => m > disposalMonth);
  if (later) throw new Error(`Depreciation for ${later} is already posted for ${a.tag}; it leaves in ${later} or later.`);
  const missing = monthsToRun(a.state, new Set(a.postedMonths), addMonths(disposalMonth, -1));
  if (missing.length) throw new Error(`Run depreciation for ${missing[0]} first, so the asset leaves at its book value.`);
  const category = await categoryOf(user.tenantId, a.categoryId);
  const split = disposalSplit(a.state, d.units);
  const proceedsAccount = d.kind === 'sale' ? await accountByCode(user.tenantId, d.proceedsAccountCode ?? '') : null;
  if (proceedsAccount) assertEligiblePaymentTender(proceedsAccount);
  const lines = disposalLines(
    { cost: split.cost, accumulated: split.accumulated, proceeds: round2(d.proceeds) },
    { cost: category.cost.id, accumulated: category.accumulated?.id ?? null, disposal: category.disposal.id, proceeds: proceedsAccount?.id ?? null },
  );
  const gain = round2(d.proceeds - (split.cost - split.accumulated));
  const words = { sale: 'Sold', scrap: 'Scrapped', loss: 'Lost', donation: 'Given away', write_off: 'Written off' }[d.kind];
  const memo = `${words}: ${a.tag} ${a.name}${d.units < a.now.units ? ` (${d.units} of ${a.now.units})` : ''}`.slice(0, 200);
  const posted = await postOperation({
    tenantId: user.tenantId,
    userId: user.id,
    operationKey: childKey(d.operationKey, 'entry'),
    kind: 'asset_disposal',
    date: d.date,
    transaction: {
      accountingType: 'adjustment',
      direction: proceedsAccount ? 'money_in' : 'move_money',
      party: 'Fixed assets',
      description: memo,
      paymentMethod: proceedsAccount ? (proceedsAccount.code === '1000' ? 'Cash' : 'Bank') : 'Other',
      paymentAccountId: proceedsAccount?.id ?? category.cost.id,
      categoryCode: category.cost.code,
      categoryName: category.cost.name,
      categorySource: 'assets',
      notes: d.reason,
    },
    memo,
    // The whole entry is in the brand the asset is in (phase B), where its cost and depreciation now sit.
    lines: lines.map((l) => ({ accountId: l.account, side: l.side, amount: l.amount.toFixed(2), memo, brandId: a.brandId ?? undefined })),
    audit: { action: 'CREATE', tableName: 'asset_disposals', newValues: { asset: a.tag, kind: d.kind, units: d.units, gain }, notes: memo },
  });
  await db().execute(sql`
    INSERT INTO asset_disposals(tenant_id, asset_id, disposed_on, kind, units, cost_removed, accumulated_removed, proceeds, proceeds_account_id, gain,
                                transaction_id, reason, created_by)
    VALUES (${user.tenantId}::uuid, ${a.id}::uuid, ${d.date}, ${d.kind}, ${d.units}, ${split.cost.toFixed(2)}, ${split.accumulated.toFixed(2)},
            ${round2(d.proceeds).toFixed(2)}, ${proceedsAccount?.id ?? null}::uuid, ${gain.toFixed(2)}, ${posted.transactionId}::uuid,
            ${d.reason || null}, ${user.id}::uuid)`);
  if (d.units === a.now.units) {
    await db().execute(sql`UPDATE assets SET status = 'disposed', disposed_on = ${d.date}, updated_at = now() WHERE id = ${a.id}::uuid`);
  }
  return { transactionId: posted.transactionId, gain };
}

export type MoveRequest = {
  assetId: string;
  date: string;
  locationId: string | null;
  areaId?: string | null;
  brandId?: string | null;
  note?: string;
  operationKey: string;
};

/**
 * Move an asset to another area, location or brand. A location with a brand gives the asset that brand. Between brands, the brand
 * transfer entry moves its cost and depreciation to date at book value, dated the move date; inside a brand nothing is posted.
 */
export async function moveAssetNow(user: Writer, m: MoveRequest): Promise<{ transactionId: string | null; scope: string }> {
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
  return { transactionId, scope };
}
