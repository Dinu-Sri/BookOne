/**
 * Value of one Stock Levels row (one product at one place).
 *
 * FIFO: the place's own open lots (a written-down quarantine lot keeps its lower cost);
 * any quantity without a lot there falls back to the product cost.
 * Weighted average and last cost: quantity × product cost.
 */
export function stockLevelValue(input: {
  method: 'last' | 'average' | 'fifo';
  qty: number;
  masterCost: number;
  lotQty: number;
  lotValue: number;
}): { unitCost: number; value: number } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const { method, qty, masterCost } = input;
  if (method !== 'fifo' || qty <= 0) {
    return { unitCost: masterCost, value: qty > 0 ? round2(qty * masterCost) : 0 };
  }
  const lotQty = Math.min(Math.max(input.lotQty, 0), qty);
  const lotValue = input.lotQty > 0 ? (input.lotValue * lotQty) / input.lotQty : 0;
  const value = round2(lotValue + (qty - lotQty) * masterCost);
  return { unitCost: round2(value / qty), value };
}
