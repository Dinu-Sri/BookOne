import { recordCostConsumption, recordCostLayer } from '@bookone/ledger-core';
import {
  and,
  db,
  eq,
  inventoryCostLayers,
  inventoryProducts,
  inventoryStockLevels,
  isNull,
  sql,
} from '@bookone/db';

export type CostingMethod = 'last' | 'average' | 'fifo';

export function parseCostingMethod(raw: string | null | undefined): CostingMethod {
  if (raw === 'average') return 'average';
  if (raw === 'fifo') return 'fifo';
  return 'last';
}

export function productUsesLots(productType: string | null | undefined): boolean {
  const t = String(productType ?? '');
  return t === 'physical' || t === 'stocked' || t === 'rental';
}

export type LotSlice = { layerId: string | null; qty: number; unitCost: number; receivedOn?: string; sourceId?: string | null };

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

function locationWhere(locationId: string | null) {
  return locationId
    ? eq(inventoryCostLayers.locationId, locationId)
    : sql`${inventoryCostLayers.locationId} is null`;
}

async function openLayers(tenantId: string, productId: string, locationId: string | null) {
  return db()
    .select()
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.tenantId, tenantId),
        eq(inventoryCostLayers.productId, productId),
        locationWhere(locationId),
        isNull(inventoryCostLayers.voidedAt),
        sql`${inventoryCostLayers.qtyRemaining}::numeric > 0`,
      ),
    )
    .orderBy(inventoryCostLayers.receivedOn, inventoryCostLayers.createdAt, inventoryCostLayers.id);
}

/** If this SKU has stock but no open lots (legacy rows), seed one lot per location at current master cost. */
export async function seedLotsFromOnHand(tenantId: string, productId: string, date: string): Promise<void> {
  const [open] = await db()
    .select({ qty: sql<string>`coalesce(sum(${inventoryCostLayers.qtyRemaining}::numeric), 0)` })
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.tenantId, tenantId),
        eq(inventoryCostLayers.productId, productId),
        isNull(inventoryCostLayers.voidedAt),
      ),
    );
  if (Number(open?.qty ?? 0) > 0.0001) return;

  const [prod] = await db()
    .select({ unitCost: inventoryProducts.unitCost })
    .from(inventoryProducts)
    .where(eq(inventoryProducts.id, productId))
    .limit(1);
  const unitCost = round2(Number(prod?.unitCost ?? 0));

  const levels = await db()
    .select({
      locationId: inventoryStockLevels.locationId,
      qty: inventoryStockLevels.qtyOnHand,
    })
    .from(inventoryStockLevels)
    .where(and(eq(inventoryStockLevels.tenantId, tenantId), eq(inventoryStockLevels.productId, productId)));

  for (const row of levels) {
    const qty = round4(Number(row.qty ?? 0));
    if (qty <= 0.0001) continue;
    await recordCostLayer({
      tenantId,
      productId,
      locationId: row.locationId ?? null,
      qtyReceived: qty.toFixed(4),
      qtyRemaining: qty.toFixed(4),
      unitCost: unitCost.toFixed(2),
      receivedOn: date,
      sourceType: 'opening_seed',
      sourceId: null,
    });
  }
}

export async function receiveCostLayer(opts: {
  tenantId: string;
  productId: string;
  locationId: string | null;
  qty: number;
  unitCost: number;
  date: string;
  sourceType: string;
  sourceId: string | null;
}): Promise<void> {
  const qty = round4(opts.qty);
  if (qty <= 0.0001) return;
  await recordCostLayer({
    tenantId: opts.tenantId,
    productId: opts.productId,
    locationId: opts.locationId,
    qtyReceived: qty.toFixed(4),
    qtyRemaining: qty.toFixed(4),
    unitCost: round2(Math.max(0, opts.unitCost)).toFixed(2),
    receivedOn: opts.date,
    sourceType: opts.sourceType,
    sourceId: opts.sourceId,
  });
}

/**
 * Serialise stock changes for one product until the posting transaction ends
 * (QA-1126-16). Concurrent orders for the last unit wait here, then read the
 * committed quantity, so "block negative" holds under load.
 */
export async function lockProductStock(tenantId: string, productId: string): Promise<void> {
  await db().execute(sql`select pg_advisory_xact_lock(hashtextextended(${`stock:${tenantId}:${productId}`}, 0))`);
}

export async function consumeCostLayers(opts: {
  tenantId: string;
  productId: string;
  locationId: string | null;
  qty: number;
  date: string;
  sourceType: string;
  sourceId: string | null;
  fallbackUnitCost: number;
  blockNegative?: boolean;
  /** Documents whose lots leave first: a purchase return takes the goods of its own bill. */
  preferSourceIds?: string[];
}): Promise<{ unitCost: number; totalCost: number; slices: LotSlice[] }> {
  const need = round4(opts.qty);
  if (need <= 0.0001) return { unitCost: 0, totalCost: 0, slices: [] };
  await lockProductStock(opts.tenantId, opts.productId);

  await seedLotsFromOnHand(opts.tenantId, opts.productId, opts.date);

  const slices: LotSlice[] = [];
  let left = need;
  const queues = [opts.locationId];
  if (opts.locationId) queues.push(null);

  for (const loc of queues) {
    if (left <= 0.0001) break;
    const open = await openLayers(opts.tenantId, opts.productId, loc);
    const own = (layer: (typeof open)[number]) => Boolean(layer.sourceId && opts.preferSourceIds?.includes(layer.sourceId));
    const layers = opts.preferSourceIds?.length ? [...open.filter(own), ...open.filter((layer) => !own(layer))] : open;
    for (const layer of layers) {
      if (left <= 0.0001) break;
      const avail = round4(Number(layer.qtyRemaining));
      if (avail <= 0.0001) continue;
      const take = round4(Math.min(avail, left));
      const cost = round2(Number(layer.unitCost));
      await db()
        .update(inventoryCostLayers)
        .set({ qtyRemaining: (avail - take).toFixed(4), updatedAt: new Date() })
        .where(eq(inventoryCostLayers.id, layer.id));
      await recordCostConsumption({
        tenantId: opts.tenantId,
        layerId: layer.id,
        productId: opts.productId,
        qty: take.toFixed(4),
        unitCost: cost.toFixed(2),
        sourceType: opts.sourceType,
        sourceId: opts.sourceId,
      });
      slices.push({ layerId: layer.id, qty: take, unitCost: cost, receivedOn: layer.receivedOn, sourceId: layer.sourceId });
      left = round4(left - take);
    }
  }

  if (left > 0.0001) {
    if (opts.blockNegative) {
      throw new Error(
        `Insufficient stock lots for this product (need ${need}, short ${left}). Receive the goods first or allow negative stock.`,
      );
    }
    slices.push({
      layerId: null,
      qty: left,
      unitCost: round2(Math.max(0, opts.fallbackUnitCost)),
    });
  }

  const totalCost = round2(slices.reduce((s, x) => s + x.qty * x.unitCost, 0));
  const unitCost = need > 0 ? round2(totalCost / need) : 0;
  return { unitCost, totalCost, slices };
}

export async function transferCostLayers(opts: {
  tenantId: string;
  productId: string;
  fromLocationId: string | null;
  toLocationId: string | null;
  qty: number;
  date: string;
  sourceId: string | null;
  fallbackUnitCost: number;
  blockNegative?: boolean;
}): Promise<{ unitCost: number }> {
  const consumed = await consumeCostLayers({
    tenantId: opts.tenantId,
    productId: opts.productId,
    locationId: opts.fromLocationId,
    qty: opts.qty,
    date: opts.date,
    sourceType: 'transfer_out',
    sourceId: opts.sourceId,
    fallbackUnitCost: opts.fallbackUnitCost,
    blockNegative: opts.blockNegative,
  });
  for (const slice of consumed.slices) {
    await receiveCostLayer({
      tenantId: opts.tenantId,
      productId: opts.productId,
      locationId: opts.toLocationId,
      qty: slice.qty,
      unitCost: slice.unitCost,
      // The goods keep their age and the document they came from.
      date: slice.receivedOn ?? opts.date,
      sourceType: 'transfer_in',
      sourceId: slice.sourceId ?? opts.sourceId,
    });
  }
  return { unitCost: consumed.unitCost };
}

/**
 * FIFO: goods of a linked sales return come back at the cost they left at, the last lot used first. Returns null when the sale
 * did not keep its lots (sales before this version); the caller then uses the cost on the sale.
 */
export async function restoreSaleLots(opts: {
  tenantId: string;
  productId: string;
  locationId: string | null;
  qty: number;
  saleId: string;
  returnId: string;
}): Promise<{ unitCost: number; totalCost: number } | null> {
  const need = round4(opts.qty);
  await lockProductStock(opts.tenantId, opts.productId);
  const used = (await db().execute(sql`
    SELECT c.layer_id, c.unit_cost::text AS unit_cost, SUM(c.qty)::text AS qty, l.location_id, l.qty_remaining::text AS remaining, l.received_on, l.source_id
      FROM inventory_cost_layer_consumptions c JOIN inventory_cost_layers l ON l.id = c.layer_id
     WHERE c.tenant_id = ${opts.tenantId}::uuid AND c.product_id = ${opts.productId}::uuid AND c.source_id = ${opts.saleId}::uuid AND l.voided_at IS NULL
     GROUP BY c.layer_id, c.unit_cost, l.id HAVING SUM(c.qty) > 0
     ORDER BY l.received_on DESC, l.created_at DESC, l.id DESC`)) as unknown as Array<Record<string, string | null>>;
  if (round4(used.reduce((s, u) => s + Number(u.qty), 0)) < need - 0.0001) return null;
  let left = need;
  let cents = 0;
  const remaining = new Map<string, number>();
  for (const u of used) {
    if (left <= 0.0001) break;
    const layerId = u.layer_id!;
    const take = round4(Math.min(Number(u.qty), left));
    const unitCost = Number(u.unit_cost);
    const same = (u.location_id ?? null) === opts.locationId;
    await recordCostConsumption({
      tenantId: opts.tenantId,
      layerId,
      productId: opts.productId,
      qty: (-take).toFixed(4),
      unitCost: unitCost.toFixed(2),
      sourceType: 'sales_return',
      sourceId: opts.saleId,
    });
    if (same) {
      const now = round4((remaining.get(layerId) ?? Number(u.remaining)) + take);
      remaining.set(layerId, now);
      await db().update(inventoryCostLayers).set({ qtyRemaining: now.toFixed(4), updatedAt: new Date() }).where(eq(inventoryCostLayers.id, layerId));
    } else {
      // Back at another place: out of the old lot again and into a lot there.
      await recordCostConsumption({
        tenantId: opts.tenantId, layerId, productId: opts.productId, qty: take.toFixed(4), unitCost: unitCost.toFixed(2), sourceType: 'transfer_out', sourceId: opts.returnId,
      });
      await receiveCostLayer({
        tenantId: opts.tenantId, productId: opts.productId, locationId: opts.locationId, qty: take, unitCost, date: u.received_on!, sourceType: 'sales_return', sourceId: u.source_id ?? opts.returnId,
      });
    }
    cents += Math.round(take * unitCost * 100);
    left = round4(left - take);
  }
  const totalCost = cents / 100;
  return { unitCost: round2(totalCost / need), totalCost };
}

/**
 * A bill for goods that a goods receipt already put in stock. `clear` is what the receipt posted to 2150 for these goods.
 * FIFO: the lots that are still in stock get the billed price; the difference on goods already sold is `toCogs`.
 * Receipts without a ledger entry clear nothing, but their lots are repriced the same way. `matched`: per line, the quantity that
 * is already in stock.
 */
export async function settleReceivedGoods(opts: {
  tenantId: string;
  sourceDocumentId: string | null | undefined;
  billId: string;
  billType: string;
  fifo: boolean;
  lines: Array<{ productId?: string | null; quantity: number; value: number; unitCost: number }>;
}): Promise<{ clear: number; toCogs: number; matched: number[]; settled: number[] }> {
  const matchedQty = opts.lines.map(() => 0);
  /** Per line: how much of its value is on the goods-received and cost-of-sales lines, not on an inventory account. */
  const settled = opts.lines.map(() => 0);
  const none = { clear: 0, toCogs: 0, matched: matchedQty, settled };
  if (!opts.sourceDocumentId) return none;
  const receipts = (await db().execute(sql`
    SELECT g.id, COALESCE(g.source_document_id, g.id) AS root, t.id IS NOT NULL AS has_entry
      FROM business_documents g LEFT JOIN transactions t ON t.id = g.transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
     WHERE g.tenant_id = ${opts.tenantId}::uuid AND g.document_type = 'goods_receipt' AND g.voided_at IS NULL AND lower(g.status) NOT IN ('draft', 'void', 'rejected')
       AND (g.id = ${opts.sourceDocumentId}::uuid OR g.source_document_id = ${opts.sourceDocumentId}::uuid)`)) as unknown as Array<{ id: string; root: string; has_entry: boolean }>;
  if (!receipts.length) return none;
  const receiptIds = receipts.map((r) => r.id);
  const idList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const sources = [...new Set([...receiptIds, ...receipts.map((r) => r.root)])];
  const open = new Map<string, { received: number; value: number; withEntry: number; unbilled: number }>();
  let clear = 0;
  let toCogs = 0;
  for (const [index, line] of opts.lines.entries()) {
    if (!line.productId || line.quantity <= 0) continue;
    await lockProductStock(opts.tenantId, line.productId);
    let state = open.get(line.productId);
    if (!state) {
      const rows = (await db().execute(sql`
        SELECT l.document_id, SUM(l.quantity)::text AS qty, SUM(round(l.quantity * l.unit_cost, 2))::text AS value FROM business_document_lines l
         WHERE l.document_id IN (${idList(receiptIds)}) AND l.product_id = ${line.productId}::uuid AND l.voided_at IS NULL GROUP BY l.document_id`)) as unknown as Array<{ document_id: string; qty: string; value: string }>;
      // Bills of the order can cover any of its receipts, so a receipt has no more left than the whole order has.
      const [other] = (await db().execute(sql`
        WITH billed AS (
          SELECT b.source_document_id AS source, SUM(l.quantity) AS qty FROM business_documents b
            JOIN transactions t ON t.id = b.transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
            JOIN business_document_lines l ON l.document_id = b.id AND l.voided_at IS NULL AND l.product_id = ${line.productId}::uuid
           WHERE b.tenant_id = ${opts.tenantId}::uuid AND b.id <> ${opts.billId}::uuid AND b.voided_at IS NULL
             AND b.document_type IN ('purchase', 'import_purchase', 'vendor_bill', 'cash_purchase') GROUP BY 1
        ), family AS (
          SELECT g.id FROM business_documents g
           WHERE g.tenant_id = ${opts.tenantId}::uuid AND g.document_type = 'goods_receipt' AND g.voided_at IS NULL AND lower(g.status) NOT IN ('draft', 'void', 'rejected')
             AND (g.id IN (${idList(sources)}) OR g.source_document_id IN (${idList(sources)}))
        )
        SELECT (SELECT COALESCE(SUM(qty), 0) FROM billed WHERE source IN (${idList(receiptIds)}))::text AS direct,
               (SELECT COALESCE(SUM(l.quantity), 0) FROM family f JOIN business_document_lines l ON l.document_id = f.id AND l.voided_at IS NULL AND l.product_id = ${line.productId}::uuid)::text AS family_received,
               (SELECT COALESCE(SUM(qty), 0) FROM billed WHERE source IN (${idList(sources)}) OR source IN (SELECT id FROM family))::text AS family_billed`)) as unknown as Array<Record<string, string>>;
      const received = round4(rows.reduce((s, r) => s + Number(r.qty), 0));
      const value = round2(rows.reduce((s, r) => s + Number(r.value), 0));
      const posted = new Set(receipts.filter((r) => r.has_entry).map((r) => r.id));
      state = {
        received,
        value,
        withEntry: value > 0 ? rows.filter((r) => posted.has(r.document_id)).reduce((s, r) => s + Number(r.value), 0) / value : 0,
        unbilled: Math.max(0, round4(Math.min(received - Number(other!.direct), Number(other!.family_received) - Number(other!.family_billed)))),
      };
      open.set(line.productId, state);
    }
    const matched = round4(Math.min(line.quantity, state.unbilled));
    if (matched <= 0.0001) continue;
    matchedQty[index] = matched;
    const valueOf = (qty: number) => round2((state.value * qty) / state.received);
    const receivedValue = round2(valueOf(state.unbilled) - valueOf(round4(state.unbilled - matched)));
    state.unbilled = round4(state.unbilled - matched);
    const clearedBefore = clear;
    clear = round2(clear + receivedValue * state.withEntry);
    settled[index] = round2(clear - clearedBefore);
    if (!opts.fifo) continue;

    const billedValue = matched === line.quantity ? round2(line.value) : round2(matched * line.unitCost);
    let toStock = 0;
    let left = matched;
    const layers = await db()
      .select()
      .from(inventoryCostLayers)
      .where(
        and(
          eq(inventoryCostLayers.tenantId, opts.tenantId),
          eq(inventoryCostLayers.productId, line.productId),
          isNull(inventoryCostLayers.voidedAt),
          sql`${inventoryCostLayers.sourceId} IN (${idList(receiptIds)})`,
          sql`${inventoryCostLayers.qtyRemaining} > 0`,
        ),
      )
      .orderBy(inventoryCostLayers.receivedOn, inventoryCostLayers.createdAt, inventoryCostLayers.id);
    for (const layer of layers) {
      if (left <= 0.0001) break;
      const rest = round4(Number(layer.qtyRemaining));
      const take = round4(Math.min(rest, left));
      toStock = round2(toStock + round2(take * line.unitCost) - round2(take * Number(layer.unitCost)));
      const billedLot = { unitCost: line.unitCost.toFixed(2), sourceType: opts.billType, sourceId: opts.billId };
      if (take === round4(Number(layer.qtyReceived))) {
        await db().update(inventoryCostLayers).set({ ...billedLot, updatedAt: new Date() }).where(eq(inventoryCostLayers.id, layer.id));
      } else {
        await db()
          .update(inventoryCostLayers)
          .set({ qtyReceived: (Number(layer.qtyReceived) - take).toFixed(4), qtyRemaining: (rest - take).toFixed(4), updatedAt: new Date() })
          .where(eq(inventoryCostLayers.id, layer.id));
        await recordCostLayer({
          tenantId: opts.tenantId, productId: line.productId, locationId: layer.locationId, qtyReceived: take.toFixed(4), qtyRemaining: take.toFixed(4), receivedOn: layer.receivedOn, ...billedLot,
        });
      }
      left = round4(left - take);
    }
    const lineToCogs = round2(billedValue - receivedValue - toStock);
    toCogs = round2(toCogs + lineToCogs);
    settled[index] = round2(settled[index]! + lineToCogs);
    await syncFifoMasterCost(opts.tenantId, line.productId);
  }
  return { clear, toCogs, matched: matchedQty, settled };
}

export async function syncFifoMasterCost(tenantId: string, productId: string): Promise<void> {
  try {
    const [row] = await db()
      .select({
        qty: sql<string>`coalesce(sum(${inventoryCostLayers.qtyRemaining}::numeric), 0)`,
        value: sql<string>`coalesce(sum(${inventoryCostLayers.qtyRemaining}::numeric * ${inventoryCostLayers.unitCost}::numeric), 0)`,
      })
      .from(inventoryCostLayers)
      .where(
        and(
          eq(inventoryCostLayers.tenantId, tenantId),
          eq(inventoryCostLayers.productId, productId),
          isNull(inventoryCostLayers.voidedAt),
          sql`${inventoryCostLayers.qtyRemaining}::numeric > 0`,
        ),
      );
    const qty = Number(row?.qty ?? 0);
    const value = Number(row?.value ?? 0);
    if (qty <= 0.0001) return;
    await db()
      .update(inventoryProducts)
      .set({ unitCost: round2(value / qty).toFixed(2), updatedAt: new Date() })
      .where(and(eq(inventoryProducts.id, productId), eq(inventoryProducts.tenantId, tenantId)));
  } catch {
    /* ignore */
  }
}

export async function seedAllProductLots(tenantId: string, date: string): Promise<void> {
  const products = await db()
    .select({ id: inventoryProducts.id, productType: inventoryProducts.productType })
    .from(inventoryProducts)
    .where(and(eq(inventoryProducts.tenantId, tenantId), isNull(inventoryProducts.voidedAt)));
  for (const p of products) {
    if (!productUsesLots(p.productType)) continue;
    await seedLotsFromOnHand(tenantId, p.id, date);
  }
}

export async function listOpenLots(tenantId: string, productId: string): Promise<
  { id: string; locationId: string | null; qtyRemaining: number; unitCost: number; receivedOn: string }[]
> {
  try {
    const rows = await db()
      .select({
        id: inventoryCostLayers.id,
        locationId: inventoryCostLayers.locationId,
        qtyRemaining: inventoryCostLayers.qtyRemaining,
        unitCost: inventoryCostLayers.unitCost,
        receivedOn: inventoryCostLayers.receivedOn,
      })
      .from(inventoryCostLayers)
      .where(
        and(
          eq(inventoryCostLayers.tenantId, tenantId),
          eq(inventoryCostLayers.productId, productId),
          isNull(inventoryCostLayers.voidedAt),
          sql`${inventoryCostLayers.qtyRemaining}::numeric > 0`,
        ),
      )
      .orderBy(inventoryCostLayers.receivedOn, inventoryCostLayers.createdAt);
    return rows.map((r) => ({
      id: r.id,
      locationId: r.locationId ?? null,
      qtyRemaining: Number(r.qtyRemaining),
      unitCost: Number(r.unitCost),
      receivedOn: r.receivedOn,
    }));
  } catch {
    return [];
  }
}
