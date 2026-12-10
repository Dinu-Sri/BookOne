'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { db, sql, withTenantContext } from '@bookone/db';
import { assertPermission, getMyAccess } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import {
  blindLine,
  closeBlockers,
  countableLocation,
  handOverBlockers,
  lineOutcome,
  parseCountQty,
  stocktakeReference,
  summarise,
  type BlindLine,
  type LineOutcome,
  type StocktakeLineInput,
  type StocktakeSummary,
  DEFAULT_PLACE,
  locationIdOf,
  NO_LOCATION,
  postingBlockers,
  postingPlan,
} from '@/lib/stocktake';

/**
 * Inventory → Stocktakes, Release A: count and review (docs/STOCKTAKE_DESIGN.md). Nothing here changes stock or the
 * books. Guard G14 holds the location's stock while it is counted; G15 keeps the count evidence.
 * inventory.stocktakes.write starts, reviews, closes and cancels; inventory.stocktakes.count only enters counts, blind.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type Row = Record<string, string | number | boolean | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}

async function reader() {
  await assertPermission('inventory.stocktakes.read', 'read');
  return requireTenantContext();
}

async function manager() {
  await assertModuleWrite('inventory');
  await assertPermission('inventory.stocktakes.write', 'write');
  return requireTenantContext();
}

/** May see expected quantities and values (review). A count-only person counts blind. */
async function canManage(): Promise<boolean> {
  const access = await getMyAccess();
  return Boolean(access?.allows('inventory.stocktakes.write', 'write'));
}

async function counter() {
  await assertModuleWrite('inventory');
  const access = await getMyAccess();
  if (!access?.allows('inventory.stocktakes.write', 'write') && !access?.allows('inventory.stocktakes.count', 'write')) {
    throw new Error('You do not have permission to do that.');
  }
  return requireTenantContext();
}

function refresh(id?: string) {
  revalidatePath('/inventory/stocktakes');
  if (id) revalidatePath(`/inventory/stocktakes/${id}`);
}

function need(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export type StocktakeListRow = {
  id: string;
  reference: string;
  countType: string;
  state: string;
  locationName: string;
  accountingDate: string;
  startedAt: string;
  lines: number;
};

export async function listStocktakes(filter: { state?: string } = {}): Promise<StocktakeListRow[]> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const state = filter.state && /^[a-z_]+$/.test(filter.state) ? filter.state : null;
    const list = await rows<Row>(sql`
      SELECT s.id, s.reference, s.count_type, s.state, coalesce(l.name, ${DEFAULT_PLACE}) AS location_name, s.accounting_date, s.created_at::text AS started_at,
             (SELECT count(*) FROM stocktake_lines x WHERE x.session_id = s.id)::int AS lines
        FROM stocktake_sessions s LEFT JOIN locations l ON l.id = s.location_id
       WHERE s.tenant_id = ${user.tenantId}::uuid AND (${state}::text IS NULL OR s.state = ${state})
       ORDER BY s.created_at DESC LIMIT 200`);
    return list.map((r) => ({
      id: String(r.id),
      reference: String(r.reference),
      countType: String(r.count_type),
      state: String(r.state),
      locationName: String(r.location_name),
      accountingDate: String(r.accounting_date),
      startedAt: String(r.started_at),
      lines: Number(r.lines),
    }));
  });
}

export async function getStocktakeFormData(): Promise<{
  locations: { id: string; name: string; counting: string | null }[];
  products: { id: string; label: string }[];
  categories: { id: string; label: string }[];
  costingMethod: string;
}> {
  const user = await reader();
  return withTenantContext(user.tenantId, async () => {
    const locations = await rows<Row>(sql`
      SELECT l.id, l.name, l.location_type,
             (SELECT s.reference FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
               WHERE h.tenant_id = l.tenant_id AND h.location_id = l.id AND h.released_at IS NULL LIMIT 1) AS counting
        FROM locations l WHERE l.tenant_id = ${user.tenantId}::uuid AND l.voided_at IS NULL ORDER BY l.name`);
    const products = await rows<Row>(sql`
      SELECT id, sku, name FROM inventory_products
       WHERE tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL AND product_type IN ('physical', 'stocked') ORDER BY name, sku LIMIT 5000`);
    // Stock with no location (location_id null) is counted as "Default (no location)", listed first when it has stock.
    const [none] = await rows<Row>(sql`
      SELECT EXISTS (SELECT 1 FROM inventory_stock_levels WHERE tenant_id = ${user.tenantId}::uuid AND location_id IS NULL AND qty_on_hand <> 0) AS has_stock,
             (SELECT s.reference FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
               WHERE h.tenant_id = ${user.tenantId}::uuid AND h.location_id IS NULL AND h.released_at IS NULL LIMIT 1) AS counting`);
    const cats = await rows<Row>(sql`
      SELECT c.id, c.name, p.name AS parent FROM inventory_product_categories c LEFT JOIN inventory_product_categories p ON p.id = c.parent_id
       WHERE c.tenant_id = ${user.tenantId}::uuid AND c.voided_at IS NULL ORDER BY coalesce(p.name, c.name), p.name NULLS FIRST, c.name LIMIT 1000`);
    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    const cfg = await getInventorySettings();
    const places = locations.filter((l) => countableLocation(String(l.location_type))).map((l) => ({ id: String(l.id), name: String(l.name), counting: l.counting ? String(l.counting) : null }));
    return {
      locations: none?.has_stock || none?.counting || !places.length
        ? [{ id: NO_LOCATION, name: DEFAULT_PLACE, counting: none?.counting ? String(none.counting) : null }, ...places]
        : places,
      products: products.map((p) => ({ id: String(p.id), label: `${p.name || p.sku} (${p.sku})` })),
      categories: cats.map((c) => ({ id: String(c.id), label: c.parent ? `${String(c.parent)} › ${String(c.name)}` : String(c.name) })),
      costingMethod: cfg.costingMethod,
    };
  });
}

async function logEvent(tenantId: string, sessionId: string, actor: string, action: string, detail: object = {}, lineId: string | null = null) {
  await db().execute(sql`
    INSERT INTO stocktake_events(tenant_id, session_id, line_id, actor, action, detail)
    VALUES (${tenantId}::uuid, ${sessionId}::uuid, ${lineId}::uuid, ${actor}::uuid, ${action}, ${JSON.stringify(detail)}::jsonb)`);
}

/** Expected quantity and an estimated unit cost per product at the location, read inside the hold. */
async function baselineFor(tenantId: string, locationId: string | null, productIds: string[], costingMethod: string) {
  if (!productIds.length) return new Map<string, { qty: string; cost: string; basis: string }>();
  const ids = sql.join(productIds.map((id) => sql`${id}::uuid`), sql`, `);
  const found = await rows<Row>(sql`
    SELECT p.id,
           coalesce((SELECT sl.qty_on_hand FROM inventory_stock_levels sl
                      WHERE sl.tenant_id = p.tenant_id AND sl.product_id = p.id AND sl.location_id IS NOT DISTINCT FROM ${locationId}::uuid), 0)::text AS qty,
           p.unit_cost::text AS product_cost,
           (SELECT round(sum(c.qty_remaining * c.unit_cost) / nullif(sum(c.qty_remaining), 0), 2)::text
              FROM inventory_cost_layers c
             WHERE c.tenant_id = p.tenant_id AND c.product_id = p.id AND c.location_id IS NOT DISTINCT FROM ${locationId}::uuid
               AND c.voided_at IS NULL AND c.qty_remaining > 0) AS layer_cost
      FROM inventory_products p
     WHERE p.tenant_id = ${tenantId}::uuid AND p.id IN (${ids})`);
  return new Map(
    found.map((r) => {
      const fifo = costingMethod === 'fifo' && r.layer_cost != null;
      return [String(r.id), { qty: String(r.qty), cost: String(fifo ? r.layer_cost : (r.product_cost ?? '0')), basis: fifo ? 'fifo_layers' : 'product_cost' }];
    }),
  );
}

/**
 * Start a count. One transaction: the session, the hold (waits for running stock writes at the location), then
 * the expected quantities. From here until counting finishes, stock at the location cannot change (G14).
 */
export async function startStocktake(input: {
  locationId: string;
  /** Release C: 'category' counts every stocked product of a category and its sub-categories (kept as a selected count). */
  countType: 'full' | 'selected' | 'spot' | 'category';
  productIds?: string[];
  categoryId?: string;
  accountingDate: string;
  note?: string;
}): Promise<Result<{ id: string }>> {
  try {
    const user = await manager();
    const locationId = locationIdOf(input.locationId);
    need(['full', 'selected', 'spot', 'category'].includes(input.countType), 'Choose what to count.');
    if (input.countType === 'category') need(UUID.test(String(input.categoryId ?? '')), 'Choose the category to count.');
    need(DATE.test(input.accountingDate), 'Enter the count date.');
    const chosen = [...new Set((input.productIds ?? []).filter((id) => UUID.test(id)))];
    if (input.countType === 'selected' || input.countType === 'spot') need(chosen.length > 0, 'Choose at least one product to count.');
    if (input.countType === 'spot') need(chosen.length <= 20, 'A spot check counts at most 20 products. Use Selected products for more.');
    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    const cfg = await getInventorySettings();
    const id = await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        if (locationId) {
          const [loc] = await rows<Row>(sql`SELECT id, location_type FROM locations WHERE id = ${locationId}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL`);
          need(Boolean(loc), 'This location was not found.');
          need(countableLocation(String(loc?.location_type)), 'Rental fleet places (on rent, repair, wash) and damaged-stock places are not counted here.');
        }
        const [open] = await rows<Row>(sql`
          SELECT s.reference FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
           WHERE h.tenant_id = ${user.tenantId}::uuid AND h.location_id IS NOT DISTINCT FROM ${locationId}::uuid AND h.released_at IS NULL`);
        need(!open, `This location is already being counted (${open?.reference}).`);
        // A category becomes the list of its products now; later changes to the category do not change this count.
        let category: { id: string; name: string } | null = null;
        if (input.countType === 'category') {
          const [cat] = await rows<Row>(sql`
            SELECT id, name FROM inventory_product_categories WHERE id = ${input.categoryId!}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL`);
          need(Boolean(cat), 'This category was not found.');
          category = { id: String(cat!.id), name: String(cat!.name) };
          const inCategory = await rows<Row>(sql`
            WITH RECURSIVE tree AS (
              SELECT id FROM inventory_product_categories WHERE id = ${category.id}::uuid AND tenant_id = ${user.tenantId}::uuid
              UNION
              SELECT c.id FROM inventory_product_categories c JOIN tree t ON c.parent_id = t.id WHERE c.tenant_id = ${user.tenantId}::uuid AND c.voided_at IS NULL
            )
            SELECT p.id FROM inventory_products p
             WHERE p.tenant_id = ${user.tenantId}::uuid AND p.category_id IN (SELECT id FROM tree)
               AND p.voided_at IS NULL AND p.product_type IN ('physical', 'stocked')`);
          need(inCategory.length > 0, `${category.name} has no products to count.`);
          chosen.splice(0, chosen.length, ...inCategory.map((r) => String(r.id)));
        }
        const countType = input.countType === 'category' ? 'selected' : input.countType;
        const [seq] = await rows<Row>(sql`
          SELECT count(*)::int + 1 AS n FROM stocktake_sessions WHERE tenant_id = ${user.tenantId}::uuid AND accounting_date = ${input.accountingDate}`);
        const reference = stocktakeReference(input.accountingDate, Number(seq?.n ?? 1));
        const scope = input.countType === 'full' ? {} : category ? { productIds: chosen, categoryId: category.id, categoryName: category.name } : { productIds: chosen };
        const [made] = await rows<Row>(sql`
          INSERT INTO stocktake_sessions(tenant_id, reference, count_type, state, location_id, scope, accounting_date, costing_method, note, started_by)
          VALUES (${user.tenantId}::uuid, ${reference}, ${countType}, 'counting', ${locationId}::uuid, ${JSON.stringify(scope)}::jsonb,
                  ${input.accountingDate}, ${cfg.costingMethod}, ${input.note?.trim().slice(0, 500) || null}, ${user.id}::uuid)
          RETURNING id`);
        const sessionId = String(made!.id);
        await db().execute(sql`SELECT coreguard.take_stock_hold(${user.tenantId}::uuid, ${sessionId}::uuid, ${locationId}::uuid)`);
        // Physical products only: rental fleet and services are not counted here.
        const products =
          input.countType === 'full'
            ? await rows<Row>(sql`
                SELECT DISTINCT sl.product_id AS id FROM inventory_stock_levels sl JOIN inventory_products p ON p.id = sl.product_id
                 WHERE sl.tenant_id = ${user.tenantId}::uuid AND sl.location_id IS NOT DISTINCT FROM ${locationId}::uuid
                   AND p.voided_at IS NULL AND p.product_type IN ('physical', 'stocked')`)
            : await rows<Row>(sql`
                SELECT id FROM inventory_products WHERE tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL AND product_type IN ('physical', 'stocked')
                   AND id IN (${sql.join(chosen.map((p) => sql`${p}::uuid`), sql`, `)})`);
        need(products.length > 0, input.countType === 'full' ? 'This location has no stock to count.' : 'None of the chosen products can be counted.');
        const base = await baselineFor(user.tenantId, locationId, products.map((p) => String(p.id)), cfg.costingMethod);
        for (const p of products) {
          const b = base.get(String(p.id))!;
          const [line] = await rows<Row>(sql`
            INSERT INTO stocktake_lines(tenant_id, session_id, product_id, source) VALUES (${user.tenantId}::uuid, ${sessionId}::uuid, ${String(p.id)}::uuid, 'expected')
            RETURNING id`);
          await db().execute(sql`
            INSERT INTO stocktake_baselines(tenant_id, line_id, revision, expected_qty, unit_cost_estimate, cost_basis)
            VALUES (${user.tenantId}::uuid, ${String(line!.id)}::uuid, 1, ${b.qty}::numeric, ${b.cost}::numeric, ${b.basis})`);
        }
        await logEvent(user.tenantId, sessionId, user.id, 'started', { reference, lines: products.length, countType, ...(category ? { category: category.name } : {}) });
        return sessionId;
      }),
    );
    refresh(id);
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not start the stocktake.') };
  }
}

export type StocktakeLineView = {
  id: string;
  productName: string | null;
  sku: string | null;
  foundDescription: string | null;
  source: 'expected' | 'found';
  resolution: 'open' | 'excluded';
  excludeReason: string | null;
  currentBaseline: number;
  attempts: number;
  outcome: LineOutcome;
  blind: BlindLine;
};

export type StocktakePostingView = {
  canApprove: boolean;
  /** The viewer entered counts on this stocktake. */
  countedByMe: boolean;
  isOwner: boolean;
  currentCostingMethod: string;
  /** Why it cannot be posted yet, before any value per unit is typed. */
  blockers: string[];
  plan: { lineId: string; product: string; difference: string; damaged: string; unitCostEstimate: string }[];
  postedAt: string | null;
  /** Release C: when it was undone, and why. */
  reversedAt: string | null;
  reversalReason: string | null;
  documents: { number: string; purpose: string; docType: string }[];
  writeDowns: { product: string; qty: string; cost: string; value: string; amount: string }[];
};

export type StocktakeDetail = {
  id: string;
  reference: string;
  countType: string;
  /** Release C: the category a 'selected' count was started from. */
  categoryName: string | null;
  state: string;
  locationName: string;
  accountingDate: string;
  costingMethod: string;
  cutOffAt: string;
  note: string | null;
  version: number;
  finishedAt: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  /** False for a count-only person: lines carry no expected quantities, values or summary. */
  canManage: boolean;
  /** Release B: may approve and post (inventory.stocktakes.approve). */
  posting: StocktakePostingView | null;
  lines: StocktakeLineView[] | BlindLine[];
  summary: StocktakeSummary | null;
  /** Release C: every count saved, oldest first, with who counted (managers only). The accepted one per line is marked. */
  attemptLog: { lineId: string; item: string; recount: number; good: string; damaged: string; countedBy: string | null; at: string; accepted: boolean }[];
  events: { at: string; action: string; actor: string | null; detail: Record<string, unknown> }[];
};

function categoryOf(scope: unknown): string | null {
  const v = (typeof scope === 'string' ? JSON.parse(scope) : scope) as { categoryName?: unknown } | null;
  return v && typeof v.categoryName === 'string' ? v.categoryName : null;
}

function barcodesOf(main: unknown, extra: unknown): string[] {
  const list = typeof extra === 'string' ? (JSON.parse(extra) as unknown) : extra;
  return [main, ...(Array.isArray(list) ? list : [])].map((b) => String(b ?? '').trim()).filter(Boolean);
}

/** Each saved count in order; the accepted one is the latest for the line's current expected quantity (lib/stocktake acceptedAttempt). */
function attemptLog(inputs: StocktakeLineInput[], attempts: Row[]): StocktakeDetail['attemptLog'] {
  const byId = new Map(inputs.map((l) => [l.id, l]));
  const accepted = new Map<string, string>();
  for (const a of attempts) {
    const line = byId.get(String(a.line_id));
    if (line && Number(a.baseline_revision) === line.currentBaseline) accepted.set(line.id, String(a.id));
  }
  return attempts
    .filter((a) => byId.has(String(a.line_id)))
    .map((a) => {
      const l = byId.get(String(a.line_id))!;
      return {
        lineId: l.id,
        item: l.productName || l.foundDescription || l.sku || 'Item',
        recount: Number(a.baseline_revision) - 1,
        good: String(a.qty_good),
        damaged: String(a.qty_damaged),
        countedBy: a.counted_by_name ? String(a.counted_by_name) : null,
        at: String(a.observed_at),
        accepted: accepted.get(l.id) === String(a.id),
      };
    })
    .reverse();
}

export async function getStocktake(id: string): Promise<StocktakeDetail | null> {
  // Read opens the screen; without write the lines are blind (no expected quantity, value or summary).
  const user = await reader();
  const manage = await canManage();
  if (!UUID.test(id)) return null;
  return withTenantContext(user.tenantId, async () => {
    const [s] = await rows<Row>(sql`
      SELECT s.*, s.cut_off_at::text AS cut_off_text, s.finished_at::text AS finished_text, s.closed_at::text AS closed_text,
             s.posted_at::text AS posted_text, s.reversed_at::text AS reversed_text, coalesce(l.name, ${DEFAULT_PLACE}) AS location_name
        FROM stocktake_sessions s LEFT JOIN locations l ON l.id = s.location_id
       WHERE s.id = ${id}::uuid AND s.tenant_id = ${user.tenantId}::uuid`);
    if (!s) return null;
    const lines = await rows<Row>(sql`
      SELECT x.id, x.source, x.resolution, x.exclude_reason, x.current_baseline, x.found_description, p.name AS product_name, p.sku,
             p.barcode, p.extra_barcodes,
             b.expected_qty::text AS expected_qty, b.unit_cost_estimate::text AS unit_cost
        FROM stocktake_lines x
        LEFT JOIN inventory_products p ON p.id = x.product_id
        JOIN stocktake_baselines b ON b.line_id = x.id AND b.revision = x.current_baseline
       WHERE x.session_id = ${id}::uuid AND x.tenant_id = ${user.tenantId}::uuid
       ORDER BY x.source, coalesce(p.name, x.found_description), p.sku`);
    const attempts = await rows<Row>(sql`
      SELECT a.id, a.line_id, a.baseline_revision, a.qty_good::text AS qty_good, a.qty_damaged::text AS qty_damaged, a.observed_at::text AS observed_at,
             u.name AS counted_by_name
        FROM stocktake_count_attempts a JOIN stocktake_lines x ON x.id = a.line_id LEFT JOIN users u ON u.id = a.counted_by
       WHERE x.session_id = ${id}::uuid AND a.tenant_id = ${user.tenantId}::uuid
       ORDER BY a.observed_at, a.id`);
    const byLine = new Map<string, StocktakeLineInput['attempts']>();
    for (const a of attempts) {
      const list = byLine.get(String(a.line_id)) ?? [];
      list.push({ baselineRevision: Number(a.baseline_revision), qtyGood: String(a.qty_good), qtyDamaged: String(a.qty_damaged), observedAt: String(a.observed_at) });
      byLine.set(String(a.line_id), list);
    }
    const inputs: (StocktakeLineInput & { excludeReason: string | null })[] = lines.map((l) => ({
      id: String(l.id),
      productName: l.product_name ? String(l.product_name) : null,
      sku: l.sku ? String(l.sku) : null,
      foundDescription: l.found_description ? String(l.found_description) : null,
      source: l.source === 'found' ? 'found' : 'expected',
      resolution: l.resolution === 'excluded' ? 'excluded' : 'open',
      excludeReason: l.exclude_reason ? String(l.exclude_reason) : null,
      currentBaseline: Number(l.current_baseline),
      expectedQty: String(l.expected_qty),
      unitCostEstimate: String(l.unit_cost ?? '0'),
      attempts: byLine.get(String(l.id)) ?? [],
      barcodes: barcodesOf(l.barcode, l.extra_barcodes),
    }));
    let posting: StocktakePostingView | null = null;
    if (manage && ['awaiting_posting', 'posted', 'reversed'].includes(String(s.state))) {
      const access = await getMyAccess();
      const { getInventorySettings } = await import('@/app/actions/inventory-settings');
      const { isPrimaryCompanyOwner } = await import('@/lib/tenant-archive');
      const cfg = await getInventorySettings();
      const [mine] = await rows<Row>(sql`
        SELECT EXISTS (SELECT 1 FROM stocktake_count_attempts a JOIN stocktake_lines x ON x.id = a.line_id
                        WHERE x.session_id = ${id}::uuid AND a.counted_by = ${user.id}::uuid) AS mine`);
      const docs = await rows<Row>(sql`
        SELECT d.document_number, p.purpose, d.doc_type FROM stocktake_postings p JOIN inventory_stock_docs d ON d.id = p.stock_doc_id
         WHERE p.session_id = ${id}::uuid AND p.tenant_id = ${user.tenantId}::uuid ORDER BY p.created_at, d.document_number`);
      const wds = await rows<Row>(sql`
        SELECT coalesce(pr.name, pr.sku) AS product, w.qty::text AS qty, w.cost_total::text AS cost, w.nrv_total::text AS value, w.amount::text AS amount
          FROM stocktake_write_downs w JOIN inventory_products pr ON pr.id = w.product_id
         WHERE w.session_id = ${id}::uuid AND w.tenant_id = ${user.tenantId}::uuid ORDER BY 1`);
      const byId = new Map(inputs.map((l) => [l.id, l]));
      posting = {
        canApprove: Boolean(access?.allows('inventory.stocktakes.approve', 'write')),
        reversedAt: s.reversed_text ? String(s.reversed_text) : null,
        reversalReason: s.reversal_reason ? String(s.reversal_reason) : null,
        countedByMe: Boolean(mine?.mine),
        isOwner: isPrimaryCompanyOwner(user),
        currentCostingMethod: cfg.costingMethod,
        blockers: postingBlockers({ costingMethod: cfg.costingMethod, startedWith: String(s.costing_method), lines: inputs, writeDowns: {} }),
        plan: postingPlan(inputs).map((p) => {
          const l = byId.get(p.lineId)!;
          return { ...p, product: l.productName ?? l.sku ?? l.foundDescription ?? '', unitCostEstimate: l.unitCostEstimate };
        }),
        postedAt: s.posted_text ? String(s.posted_text) : null,
        documents: docs.map((d) => ({ number: String(d.document_number), purpose: String(d.purpose), docType: String(d.doc_type) })),
        writeDowns: wds.map((w) => ({ product: String(w.product), qty: String(w.qty), cost: String(w.cost), value: String(w.value), amount: String(w.amount) })),
      };
    }
    const events = manage
      ? await rows<Row>(sql`
          SELECT e.created_at::text AS at, e.action, e.detail, u.name AS actor
            FROM stocktake_events e LEFT JOIN users u ON u.id = e.actor
           WHERE e.session_id = ${id}::uuid AND e.tenant_id = ${user.tenantId}::uuid ORDER BY e.created_at`)
      : [];
    return {
      id: String(s.id),
      reference: String(s.reference),
      countType: String(s.count_type),
      categoryName: categoryOf(s.scope),
      state: String(s.state),
      locationName: String(s.location_name),
      accountingDate: String(s.accounting_date),
      costingMethod: String(s.costing_method),
      cutOffAt: String(s.cut_off_text),
      note: s.note ? String(s.note) : null,
      version: Number(s.version),
      finishedAt: s.finished_text ? String(s.finished_text) : null,
      closedAt: s.closed_text ? String(s.closed_text) : null,
      cancelReason: s.cancel_reason ? String(s.cancel_reason) : null,
      canManage: manage,
      posting,
      lines: manage
        ? inputs.map((l) => ({
            id: l.id,
            productName: l.productName,
            sku: l.sku,
            foundDescription: l.foundDescription,
            source: l.source,
            resolution: l.resolution,
            excludeReason: l.excludeReason,
            currentBaseline: l.currentBaseline,
            attempts: l.attempts.length,
            outcome: lineOutcome(l),
            blind: blindLine(l),
          }))
        : inputs.map(blindLine),
      summary: manage ? summarise(inputs) : null,
      attemptLog: manage ? attemptLog(inputs, attempts) : [],
      events: events.map((e) => ({
        at: String(e.at),
        action: String(e.action),
        actor: e.actor ? String(e.actor) : null,
        detail: (typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail ?? {})) as Record<string, unknown>,
      })),
    };
  });
}

/** Lock the session row and check the version the screen was opened with. */
async function lockSession(tenantId: string, id: string, expectedVersion?: number) {
  need(UUID.test(id), 'This stocktake was not found.');
  const [s] = await rows<Row>(sql`SELECT id, state, location_id, version FROM stocktake_sessions WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`);
  need(Boolean(s), 'This stocktake was not found.');
  if (expectedVersion !== undefined && Number(s!.version) !== expectedVersion) {
    throw new Error('This stocktake was changed by someone else. Reload the page and try again.');
  }
  return { state: String(s!.state), locationId: s!.location_id ? String(s!.location_id) : null, version: Number(s!.version) };
}

/** Save what a counter saw. Sending the same save twice (same clientOpId) records one attempt. */
export async function saveCount(input: {
  sessionId: string;
  lineId: string;
  qtyGood: string;
  qtyDamaged?: string;
  note?: string;
  clientOpId: string;
}): Promise<Result> {
  try {
    const user = await counter();
    const blind = !(await canManage());
    const good = parseCountQty(input.qtyGood);
    need(good !== null, 'Enter the good quantity (0 if there is none).');
    const damaged = parseCountQty(input.qtyDamaged ?? '') ?? '0';
    need(/^[A-Za-z0-9_-]{8,80}$/.test(input.clientOpId), 'This form is out of date. Reload the page and try again.');
    need(UUID.test(input.lineId), 'This line was not found.');
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId);
        need(s.state === 'counting', 'Counting has finished for this stocktake.');
        const [line] = await rows<Row>(sql`
          SELECT current_baseline, resolution FROM stocktake_lines WHERE id = ${input.lineId}::uuid AND session_id = ${input.sessionId}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        need(Boolean(line), 'This line was not found.');
        need(line!.resolution !== 'excluded', 'This line is excluded from the count.');
        await db().execute(sql`
          INSERT INTO stocktake_count_attempts(tenant_id, line_id, baseline_revision, counted_by, qty_good, qty_damaged, blind, note, client_op_id)
          VALUES (${user.tenantId}::uuid, ${input.lineId}::uuid, ${Number(line!.current_baseline)}, ${user.id}::uuid, ${good}::numeric, ${damaged}::numeric,
                  ${blind}, ${input.note?.trim().slice(0, 300) || null}, ${input.clientOpId})
          ON CONFLICT (tenant_id, client_op_id) DO NOTHING`);
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not save the count.') };
  }
}

/** Something on the shelf that is not on the list: a product of the company, or a description when it is unknown. */
export async function addFoundItem(input: { sessionId: string; productId?: string; description?: string }): Promise<Result> {
  try {
    const user = await counter();
    const productId = input.productId && UUID.test(input.productId) ? input.productId : null;
    const description = input.description?.trim().slice(0, 200) || null;
    need(Boolean(productId || description), 'Choose the product, or describe the item.');
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId);
        need(s.state === 'counting', 'Counting has finished for this stocktake.');
        if (productId) {
          const [p] = await rows<Row>(sql`
            SELECT id FROM inventory_products WHERE id = ${productId}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL AND product_type IN ('physical', 'stocked')`);
          need(Boolean(p), 'This product cannot be counted.');
          const [dup] = await rows<Row>(sql`SELECT id FROM stocktake_lines WHERE session_id = ${input.sessionId}::uuid AND product_id = ${productId}::uuid`);
          need(!dup, 'This product is already on the count list.');
        }
        const cfg = (await rows<Row>(sql`SELECT costing_method FROM stocktake_sessions WHERE id = ${input.sessionId}::uuid`))[0];
        const base = productId
          ? (await baselineFor(user.tenantId, s.locationId, [productId], String(cfg?.costing_method ?? 'average'))).get(productId)
          : undefined;
        const [line] = await rows<Row>(sql`
          INSERT INTO stocktake_lines(tenant_id, session_id, product_id, found_description, source)
          VALUES (${user.tenantId}::uuid, ${input.sessionId}::uuid, ${productId}::uuid, ${productId ? null : description}, 'found') RETURNING id`);
        await db().execute(sql`
          INSERT INTO stocktake_baselines(tenant_id, line_id, revision, expected_qty, unit_cost_estimate, cost_basis)
          VALUES (${user.tenantId}::uuid, ${String(line!.id)}::uuid, 1, ${base?.qty ?? '0'}::numeric, ${base?.cost ?? '0'}::numeric, ${base?.basis ?? 'none'})`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'found_item', { productId, description }, String(line!.id));
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not add the item.') };
  }
}

/** Counting is over: the hold is released, stock moves again, and the counts go to review. */
export async function finishCounting(input: { sessionId: string; expectedVersion: number }): Promise<Result> {
  try {
    const user = await manager();
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId, input.expectedVersion);
        need(s.state === 'counting', 'This stocktake is not counting.');
        await db().execute(sql`
          UPDATE stocktake_holds SET released_at = clock_timestamp(), released_by = ${user.id}::uuid, release_reason = 'Counting finished'
           WHERE session_id = ${input.sessionId}::uuid AND tenant_id = ${user.tenantId}::uuid AND released_at IS NULL`);
        await db().execute(sql`
          UPDATE stocktake_sessions SET state = 'in_review', finished_at = now(), version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'counting_finished');
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not finish counting.') };
  }
}

/**
 * Count some lines again. The location is held again and each line gets a new expected quantity (a new baseline),
 * read now; earlier counts stay on record but no longer count.
 */
export async function requestRecount(input: { sessionId: string; expectedVersion: number; lineIds: string[] }): Promise<Result> {
  try {
    const user = await manager();
    const ids = [...new Set(input.lineIds.filter((l) => UUID.test(l)))];
    need(ids.length > 0, 'Choose the lines to count again.');
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId, input.expectedVersion);
        need(s.state === 'in_review', 'Only a stocktake in review can be recounted.');
        await db().execute(sql`SELECT coreguard.take_stock_hold(${user.tenantId}::uuid, ${input.sessionId}::uuid, ${s.locationId}::uuid)`);
        const lines = await rows<Row>(sql`
          SELECT x.id, x.product_id, x.current_baseline, b.unit_cost_estimate::text AS cost, b.cost_basis
            FROM stocktake_lines x JOIN stocktake_baselines b ON b.line_id = x.id AND b.revision = x.current_baseline
           WHERE x.session_id = ${input.sessionId}::uuid AND x.tenant_id = ${user.tenantId}::uuid AND x.resolution = 'open'
             AND x.id IN (${sql.join(ids.map((l) => sql`${l}::uuid`), sql`, `)})`);
        need(lines.length > 0, 'None of the chosen lines can be counted again.');
        const productIds = lines.filter((l) => l.product_id).map((l) => String(l.product_id));
        const cfg = (await rows<Row>(sql`SELECT costing_method FROM stocktake_sessions WHERE id = ${input.sessionId}::uuid`))[0];
        const base = await baselineFor(user.tenantId, s.locationId, productIds, String(cfg?.costing_method ?? 'average'));
        for (const l of lines) {
          const next = Number(l.current_baseline) + 1;
          const b = l.product_id ? base.get(String(l.product_id)) : undefined;
          await db().execute(sql`
            INSERT INTO stocktake_baselines(tenant_id, line_id, revision, expected_qty, unit_cost_estimate, cost_basis)
            VALUES (${user.tenantId}::uuid, ${String(l.id)}::uuid, ${next}, ${b?.qty ?? '0'}::numeric, ${b?.cost ?? String(l.cost ?? '0')}::numeric,
                    ${b?.basis ?? String(l.cost_basis ?? 'none')})`);
          await db().execute(sql`UPDATE stocktake_lines SET current_baseline = ${next}, updated_at = now() WHERE id = ${String(l.id)}::uuid`);
        }
        await db().execute(sql`UPDATE stocktake_sessions SET state = 'counting', finished_at = NULL, version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'recount_requested', { lines: lines.length });
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not start the recount.') };
  }
}

/** Leave a line out of this count (for example stock that belongs to a customer). The reason stays on record. */
export async function excludeLine(input: { sessionId: string; lineId: string; reason: string }): Promise<Result> {
  try {
    const user = await manager();
    const reason = input.reason.trim().slice(0, 200);
    need(reason.length > 0, 'Give the reason for leaving this line out.');
    need(UUID.test(input.lineId), 'This line was not found.');
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId);
        need(['counting', 'in_review', 'awaiting_posting'].includes(s.state), 'This stocktake can no longer change.');
        const done = await rows<Row>(sql`
          UPDATE stocktake_lines SET resolution = 'excluded', exclude_reason = ${reason}, updated_at = now()
           WHERE id = ${input.lineId}::uuid AND session_id = ${input.sessionId}::uuid AND tenant_id = ${user.tenantId}::uuid AND resolution = 'open'
          RETURNING id`);
        need(done.length === 1, 'This line was not found or is already excluded.');
        // Awaiting posting: the plan changed, so a posting screen opened before this is refused as stale.
        if (s.state === 'awaiting_posting') await db().execute(sql`UPDATE stocktake_sessions SET version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'line_excluded', { reason }, input.lineId);
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not exclude the line.') };
  }
}

async function reviewSummary(tenantId: string, id: string): Promise<StocktakeSummary> {
  const detail = await getStocktake(id);
  need(Boolean(detail?.summary), 'This stocktake was not found.');
  void tenantId;
  return detail!.summary!;
}

/** Every line counted or excluded and none differs: the count is recorded, stock was right, nothing to post. */
export async function closeStocktake(input: { sessionId: string; expectedVersion: number }): Promise<Result> {
  try {
    const user = await manager();
    const summary = await reviewSummary(user.tenantId, input.sessionId);
    const blockers = closeBlockers(summary);
    need(blockers.length === 0, `This stocktake cannot close yet: ${blockers.join('; ')}.`);
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId, input.expectedVersion);
        need(s.state === 'in_review', 'Only a stocktake in review can be closed.');
        await db().execute(sql`
          UPDATE stocktake_sessions SET state = 'closed', closed_at = now(), closed_by = ${user.id}::uuid, version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'closed', { matched: summary.matched, excluded: summary.excluded });
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not close the stocktake.') };
  }
}

/** Differences were reviewed: they wait for posting, which comes with Release B after the owner's decisions. */
export async function handOverForPosting(input: { sessionId: string; expectedVersion: number }): Promise<Result> {
  try {
    const user = await manager();
    const summary = await reviewSummary(user.tenantId, input.sessionId);
    const blockers = handOverBlockers(summary);
    need(blockers.length === 0, `This stocktake cannot be handed over yet: ${blockers.join('; ')}.`);
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId, input.expectedVersion);
        need(s.state === 'in_review', 'Only a stocktake in review can be handed over.');
        await db().execute(sql`
          UPDATE stocktake_sessions SET state = 'awaiting_posting', handed_over_at = now(), version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'handed_over', {
          differences: summary.differences,
          differenceValue: summary.differenceValue,
        });
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not hand over the differences.') };
  }
}

/** Stop the stocktake. Its counts stay on record; the hold, if any, is released so stock moves again. */
export async function cancelStocktake(input: { sessionId: string; expectedVersion: number; reason: string }): Promise<Result> {
  try {
    const user = await manager();
    const reason = input.reason.trim().slice(0, 200);
    need(reason.length > 0, 'Give the reason for cancelling.');
    await withTenantContext(user.tenantId, () =>
      db().transaction(async () => {
        const s = await lockSession(user.tenantId, input.sessionId, input.expectedVersion);
        need(['counting', 'in_review', 'awaiting_posting'].includes(s.state), 'This stocktake is already final.');
        await db().execute(sql`
          UPDATE stocktake_holds SET released_at = clock_timestamp(), released_by = ${user.id}::uuid, release_reason = 'Cancelled'
           WHERE session_id = ${input.sessionId}::uuid AND tenant_id = ${user.tenantId}::uuid AND released_at IS NULL`);
        await db().execute(sql`
          UPDATE stocktake_sessions SET state = 'cancelled', cancelled_at = now(), cancel_reason = ${reason}, version = version + 1 WHERE id = ${input.sessionId}::uuid`);
        await logEvent(user.tenantId, input.sessionId, user.id, 'cancelled', { reason });
      }),
    );
    refresh(input.sessionId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not cancel the stocktake.') };
  }
}

/**
 * Release B: approve and post a handed-over count (docs/STOCKTAKE_DESIGN.md 11.2). Owner/Admin key
 * inventory.stocktakes.approve; someone who counted cannot post it, except the company owner (recorded as an event).
 */
export async function postStocktake(input: {
  sessionId: string;
  expectedVersion: number;
  accounts: { shortage: string; surplus: string; writeDown: string };
  writeDowns?: { lineId: string; nrvUnit: string }[];
  operationKey: string;
}): Promise<Result<{ adjustment: string | null; transfer: string | null; writeDown: string | null }>> {
  try {
    await assertModuleWrite('inventory');
    await assertPermission('inventory.stocktakes.approve', 'write');
    const user = await requireTenantContext();
    need(UUID.test(input.sessionId), 'This stocktake was not found.');
    const code = /^[0-9A-Za-z.-]{1,20}$/;
    const accounts = {
      shortage: String(input.accounts?.shortage ?? '').trim(),
      surplus: String(input.accounts?.surplus ?? '').trim(),
      writeDown: String(input.accounts?.writeDown ?? '').trim() || '6800',
    };
    need(code.test(accounts.shortage) && code.test(accounts.surplus) && code.test(accounts.writeDown), 'Choose the accounts for the differences.');
    const writeDowns = (input.writeDowns ?? []).filter((w) => UUID.test(w.lineId)).map((w) => ({ lineId: w.lineId, nrvUnit: String(w.nrvUnit ?? '') }));
    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    const cfg = await getInventorySettings();
    const { isPrimaryCompanyOwner } = await import('@/lib/tenant-archive');
    const { oncePerForm } = await import('@/lib/operation');
    const { postCountedStocktake } = await import('@/lib/stocktake-posting');
    const request = { sessionId: input.sessionId, expectedVersion: input.expectedVersion, accounts, writeDowns };
    const out = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'stocktake_posting', request }, async () => {
        const posted = await postCountedStocktake({
          tenantId: user.tenantId,
          user,
          isOwner: isPrimaryCompanyOwner(user),
          sessionId: input.sessionId,
          expectedVersion: input.expectedVersion,
          accounts,
          writeDowns,
          settings: { costingMethod: cfg.costingMethod, negativeStockPolicy: cfg.negativeStockPolicy },
        });
        return { ok: true as const, adjustment: posted.adjustment, transfer: posted.transfer, writeDown: posted.writeDown };
      }),
    );
    refresh(input.sessionId);
    revalidatePath('/inventory/adjustments');
    revalidatePath('/inventory/transfers');
    revalidatePath('/inventory/levels');
    revalidatePath('/journal');
    return out;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not post the stocktake.') };
  }
}

/** Release C (docs/STOCKTAKE_DESIGN.md section 12): undo a posted count, once, with a reason. Approvers only. */
export async function undoStocktake(input: {
  sessionId: string;
  expectedVersion: number;
  reason: string;
  operationKey: string;
}): Promise<Result<{ documents: string[] }>> {
  try {
    await assertModuleWrite('inventory');
    await assertPermission('inventory.stocktakes.approve', 'write');
    const user = await requireTenantContext();
    need(UUID.test(input.sessionId), 'This stocktake was not found.');
    const reason = String(input.reason ?? '').trim();
    need(reason.length >= 3, 'Give a reason for undoing the stocktake.');
    need(typeof input.operationKey === 'string' && input.operationKey.length >= 8, 'Reload the page and try again.');
    const { getInventorySettings } = await import('@/app/actions/inventory-settings');
    const cfg = await getInventorySettings();
    const { oncePerForm } = await import('@/lib/operation');
    const { undoPostedStocktake } = await import('@/lib/stocktake-posting');
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo' }).format(new Date());
    const request = { sessionId: input.sessionId, expectedVersion: input.expectedVersion, reason };
    const out = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'stocktake_undo', request }, async () => {
        const done = await undoPostedStocktake({
          tenantId: user.tenantId,
          user,
          sessionId: input.sessionId,
          expectedVersion: input.expectedVersion,
          reason,
          date,
          operationKey: `stocktake:${input.sessionId}:undo`,
          costingMethod: cfg.costingMethod,
        });
        return { ok: true as const, documents: done.documents };
      }),
    );
    refresh(input.sessionId);
    revalidatePath('/inventory/adjustments');
    revalidatePath('/inventory/transfers');
    revalidatePath('/inventory/levels');
    revalidatePath('/journal');
    return out;
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not undo the stocktake.') };
  }
}
