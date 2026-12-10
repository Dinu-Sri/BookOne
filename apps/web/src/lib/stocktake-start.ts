import 'server-only';
import { db, sql } from '@bookone/db';
import { countableLocation, stocktakeReference } from '@/lib/stocktake';

/**
 * Opening a count, shared by Start stocktake, a campaign (several places at once) and a schedule's "Start now"
 * (docs/STOCKTAKE_DESIGN.md sections 5, 12.2 and 13). Runs inside the caller's transaction: the session, the hold (G14:
 * waits for running stock writes at the place), then the expected quantities. Not a server action.
 */

type Row = Record<string, string | number | boolean | null>;

export type OpenCountInput = {
  locationId: string | null;
  countType: 'full' | 'selected' | 'spot' | 'category';
  /** Selected or spot: the products. */
  productIds: string[];
  categoryId?: string;
  accountingDate: string;
  note?: string;
  campaignId?: string | null;
};

async function rows<T = Row>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db().execute(query)) as unknown as T[];
}

function need(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export async function logStocktakeEvent(tenantId: string, sessionId: string, actor: string, action: string, detail: object = {}, lineId: string | null = null) {
  await db().execute(sql`
    INSERT INTO stocktake_events(tenant_id, session_id, line_id, actor, action, detail)
    VALUES (${tenantId}::uuid, ${sessionId}::uuid, ${lineId}::uuid, ${actor}::uuid, ${action}, ${JSON.stringify(detail)}::jsonb)`);
}

/** Expected quantity and an estimated unit cost per product at the location, read inside the hold. */
export async function baselineFor(tenantId: string, locationId: string | null, productIds: string[], costingMethod: string) {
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

/** The place's name for messages ("Default (no location)" for null). */
async function placeName(tenantId: string, locationId: string | null): Promise<string> {
  if (!locationId) return 'Default (no location)';
  const [l] = await rows<Row>(sql`SELECT name FROM locations WHERE id = ${locationId}::uuid AND tenant_id = ${tenantId}::uuid`);
  return l ? String(l.name) : 'This location';
}

/** Open one count. Returns the new session id. Call inside db().transaction under withTenantContext. */
export async function openCount(user: { id: string; tenantId: string }, costingMethod: string, input: OpenCountInput): Promise<string> {
  const { locationId } = input;
  const chosen = [...input.productIds];
  const where = await placeName(user.tenantId, locationId);
  if (locationId) {
    const [loc] = await rows<Row>(sql`SELECT id, location_type FROM locations WHERE id = ${locationId}::uuid AND tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL`);
    need(Boolean(loc), 'This location was not found.');
    need(countableLocation(String(loc?.location_type)), `${where}: rental fleet places (on rent, repair, wash) and damaged-stock places are not counted here.`);
  }
  const [open] = await rows<Row>(sql`
    SELECT s.reference FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
     WHERE h.tenant_id = ${user.tenantId}::uuid AND h.location_id IS NOT DISTINCT FROM ${locationId}::uuid AND h.released_at IS NULL`);
  need(!open, input.campaignId ? `${where} is already being counted (${open?.reference}).` : `This location is already being counted (${open?.reference}).`);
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
    INSERT INTO stocktake_sessions(tenant_id, reference, count_type, state, location_id, scope, accounting_date, costing_method, note, started_by, campaign_id)
    VALUES (${user.tenantId}::uuid, ${reference}, ${countType}, 'counting', ${locationId}::uuid, ${JSON.stringify(scope)}::jsonb,
            ${input.accountingDate}, ${costingMethod}, ${input.note?.trim().slice(0, 500) || null}, ${user.id}::uuid, ${input.campaignId ?? null}::uuid)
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
  need(
    products.length > 0,
    input.countType === 'full' ? (input.campaignId ? `${where} has no stock to count.` : 'This location has no stock to count.') : 'None of the chosen products can be counted.',
  );
  const base = await baselineFor(user.tenantId, locationId, products.map((p) => String(p.id)), costingMethod);
  for (const p of products) {
    const b = base.get(String(p.id))!;
    const [line] = await rows<Row>(sql`
      INSERT INTO stocktake_lines(tenant_id, session_id, product_id, source) VALUES (${user.tenantId}::uuid, ${sessionId}::uuid, ${String(p.id)}::uuid, 'expected')
      RETURNING id`);
    await db().execute(sql`
      INSERT INTO stocktake_baselines(tenant_id, line_id, revision, expected_qty, unit_cost_estimate, cost_basis)
      VALUES (${user.tenantId}::uuid, ${String(line!.id)}::uuid, 1, ${b.qty}::numeric, ${b.cost}::numeric, ${b.basis})`);
  }
  await logStocktakeEvent(user.tenantId, sessionId, user.id, 'started', {
    reference,
    lines: products.length,
    countType,
    ...(category ? { category: category.name } : {}),
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
  });
  return sessionId;
}

/** A campaign: several places counted together under one reference (CMP-YYYYMMDD-NN). Returns its id and reference. */
export async function openCampaign(user: { id: string; tenantId: string }, input: { name: string; accountingDate: string; scheduleId?: string | null }) {
  const { campaignReference } = await import('@/lib/stocktake-schedule');
  const [seq] = await rows<Row>(sql`
    SELECT count(*)::int + 1 AS n FROM stocktake_campaigns WHERE tenant_id = ${user.tenantId}::uuid AND accounting_date = ${input.accountingDate}`);
  const reference = campaignReference(input.accountingDate, Number(seq?.n ?? 1));
  const [made] = await rows<Row>(sql`
    INSERT INTO stocktake_campaigns(tenant_id, reference, name, schedule_id, accounting_date, started_by)
    VALUES (${user.tenantId}::uuid, ${reference}, ${input.name.trim().slice(0, 120) || reference}, ${input.scheduleId ?? null}::uuid, ${input.accountingDate}, ${user.id}::uuid)
    RETURNING id`);
  return { id: String(made!.id), reference };
}
