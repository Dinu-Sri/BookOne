import { and, db, eq, inventoryProducts, inventoryStockLevels, pgClient, sql } from '@bookone/db';

/**
 * Stock on hand and the row locks of stock writers, shared by stock documents (actions/inventory.ts) and stocktake
 * posting (lib/stocktake-posting.ts). Moved out of the server-action file unchanged in v2.51.0 so they are not callable actions.
 */

export async function applyQtyDelta(
  tenantId: string,
  productId: string,
  delta: number,
  locationId: string | null,
  opts?: { blockNegative?: boolean },
) {
  const [level] = await db()
    .select()
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.tenantId, tenantId),
        eq(inventoryStockLevels.productId, productId),
        locationId
          ? eq(inventoryStockLevels.locationId, locationId)
          : sql`${inventoryStockLevels.locationId} is null`,
      ),
    )
    .limit(1);

  const current = Number(level?.qtyOnHand ?? 0);
  const next = current + delta;
  if (opts?.blockNegative && delta < 0 && next < -0.00005) {
    const [prod] = await db()
      .select({ sku: inventoryProducts.sku, name: inventoryProducts.name })
      .from(inventoryProducts)
      .where(eq(inventoryProducts.id, productId))
      .limit(1);
    const label = prod ? `${prod.sku} ${prod.name}` : productId;
    throw new Error(
      `Insufficient stock for ${label}: on hand ${current.toFixed(4)}, need ${Math.abs(delta).toFixed(4)}. Allow negative stock in Inventory Settings or adjust levels.`,
    );
  }

  if (level) {
    await db()
      .update(inventoryStockLevels)
      .set({
        qtyOnHand: next.toFixed(4),
        updatedAt: new Date(),
      })
      .where(eq(inventoryStockLevels.id, level.id));
  } else {
    await db().insert(inventoryStockLevels).values({
      tenantId,
      productId,
      locationId,
      qtyOnHand: next.toFixed(4),
    });
  }
}

export async function lockLocationsForUpdate(tenantId: string, locationIds: string[]): Promise<void> {
  for (const id of [...new Set(locationIds.filter(Boolean))].sort()) {
    const rows = await pgClient()`
      select id from locations
      where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and voided_at is null
      for update
    `;
    if (!rows.length) throw new Error('Location not found.');
  }
}

export async function lockTransferStock(tenantId: string, productIds: string[], locationIds: string[]): Promise<void> {
  for (const productId of [...new Set(productIds)].sort()) {
    await pgClient()`
      select id from inventory_products
      where id = ${productId}::uuid and tenant_id = ${tenantId}::uuid
      for update
    `;
  }
  const locIds = [...new Set(locationIds.filter(Boolean))].sort();
  for (const productId of [...new Set(productIds)].sort()) {
    for (const locationId of locIds) {
      await pgClient()`
        select id from inventory_stock_levels
        where tenant_id = ${tenantId}::uuid
          and product_id = ${productId}::uuid
          and location_id = ${locationId}::uuid
        for update
      `;
      await pgClient()`
        select id from inventory_cost_layers
        where tenant_id = ${tenantId}::uuid
          and product_id = ${productId}::uuid
          and location_id = ${locationId}::uuid
          and voided_at is null
        order by id
        for update
      `;
    }
  }
}
