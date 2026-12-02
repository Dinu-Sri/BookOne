/**
 * Stock and settlement rows that are not part of one journal entry: transfers, lots and allocations written next to a
 * document. They run inside the caller's transaction, so they commit with the rest of the action or not at all.
 */
import {
  db, inventoryCostLayerConsumptions, inventoryCostLayers, inventoryMovements, settlementAllocations,
} from '@bookone/db';
import { ValidationError, toLedgerError } from './errors';
import { toCents, toQuantity } from './money';

const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw toLedgerError(error);
  }
};

export async function recordMovements(rows: Array<typeof inventoryMovements.$inferInsert>): Promise<void> {
  if (rows.some((r) => toQuantity(r.quantity) === 0n)) throw new ValidationError('A stock movement needs a quantity.');
  for (const r of rows) if (r.unitCost) toCents(r.unitCost);
  if (rows.length) await guarded(() => db().insert(inventoryMovements).values(rows));
}

export async function recordCostLayer(row: typeof inventoryCostLayers.$inferInsert): Promise<string> {
  const [layer] = await guarded(() => db().insert(inventoryCostLayers).values(row).returning({ id: inventoryCostLayers.id }));
  return layer!.id;
}

export async function recordCostConsumption(row: typeof inventoryCostLayerConsumptions.$inferInsert): Promise<void> {
  await guarded(() => db().insert(inventoryCostLayerConsumptions).values(row));
}

export async function recordAllocation(row: typeof settlementAllocations.$inferInsert): Promise<void> {
  if (toCents(row.allocatedAmount) <= 0n) throw new ValidationError('An allocation needs an amount.');
  await guarded(() => db().insert(settlementAllocations).values(row));
}
