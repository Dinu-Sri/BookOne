/**
 * Inventory stocktake, Release A (docs/STOCKTAKE_DESIGN.md): what a count means. Pure module, unit-tested in
 * packages/auth/test/stocktake.test.ts. Quantities are text with up to 4 decimals, as in the database; arithmetic is in
 * whole ten-thousandths, so nothing is lost to floating point. Values are estimates for review; Release A posts nothing.
 */

export type StocktakeAttempt = {
  baselineRevision: number;
  qtyGood: string;
  qtyDamaged: string;
  observedAt: string | Date;
};

export type StocktakeLineInput = {
  id: string;
  productName: string | null;
  sku: string | null;
  foundDescription: string | null;
  source: 'expected' | 'found';
  resolution: 'open' | 'excluded';
  currentBaseline: number;
  /** Expected at the current baseline; never shown to a blind counter. */
  expectedQty: string;
  unitCostEstimate: string;
  attempts: StocktakeAttempt[];
  /** Release C: the product's barcodes, so a scan finds the line on the count sheet. */
  barcodes?: string[];
};

export type LineStatus = 'to_count' | 'matched' | 'difference' | 'excluded';

export type LineOutcome = {
  status: LineStatus;
  expected: string;
  /** Good + damaged: what the company owns on the shelf. */
  owned: string | null;
  saleable: string | null;
  damaged: string | null;
  /** Owned − expected; negative is a shortage. */
  difference: string | null;
  /** Estimated value of the difference at the baseline unit cost (2 decimals). */
  differenceValue: string | null;
  zeroCount: boolean;
};

const SCALE = 10_000n;

function toUnits(text: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!m) throw new Error(`Not a quantity: ${text}`);
  const units = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').padEnd(4, '0') || '0');
  return m[1] ? -units : units;
}

function fromUnits(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(4, '0').replace(/0+$/, '');
  return `${neg && abs !== 0n ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** Quantity (ten-thousandths) × cost (text, ≤ 2 decimals) → money text with 2 decimals, half away from zero. */
function valueOf(units: bigint, cost: string): string {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(cost.trim());
  if (!m) return '0.00';
  const cents = (BigInt(m[2]!) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0')) * (m[1] ? -1n : 1n);
  const raw = units * cents; // cents × 10^4
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const rounded = (abs + SCALE / 2n) / SCALE;
  const text = `${rounded / 100n}.${(rounded % 100n).toString().padStart(2, '0')}`;
  return neg && rounded !== 0n ? `-${text}` : text;
}

const time = (v: string | Date) => (v instanceof Date ? v.getTime() : Date.parse(v));

/** The latest attempt on the current baseline. Attempts are never summed: a second count replaces the first. */
export function acceptedAttempt<T extends StocktakeAttempt>(attempts: readonly T[], currentBaseline: number): T | null {
  let best: T | null = null;
  for (const a of attempts) {
    if (a.baselineRevision !== currentBaseline) continue;
    if (!best || time(a.observedAt) >= time(best.observedAt)) best = a;
  }
  return best;
}

export function lineOutcome(line: StocktakeLineInput): LineOutcome {
  const expected = fromUnits(toUnits(line.expectedQty));
  const empty = { expected, owned: null, saleable: null, damaged: null, difference: null, differenceValue: null, zeroCount: false };
  if (line.resolution === 'excluded') return { status: 'excluded', ...empty };
  const a = acceptedAttempt(line.attempts, line.currentBaseline);
  if (!a) return { status: 'to_count', ...empty };
  const good = toUnits(a.qtyGood);
  const damaged = toUnits(a.qtyDamaged);
  const owned = good + damaged;
  const diff = owned - toUnits(line.expectedQty);
  return {
    status: diff === 0n && damaged === 0n ? 'matched' : 'difference',
    expected,
    owned: fromUnits(owned),
    saleable: fromUnits(good),
    damaged: fromUnits(damaged),
    difference: fromUnits(diff),
    differenceValue: valueOf(diff, line.unitCostEstimate),
    zeroCount: owned === 0n,
  };
}

/** Status word for a review line. A line whose quantity agrees but has damaged stock still needs a decision. */
export function lineStatusWord(o: LineOutcome): { word: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  if (o.status === 'to_count') return { word: 'Not counted', tone: 'warning' };
  if (o.status === 'matched') return { word: 'Matches', tone: 'success' };
  if (o.status === 'excluded') return { word: 'Left out', tone: 'neutral' };
  return o.difference === '0' ? { word: 'Damaged', tone: 'warning' } : { word: 'Difference', tone: 'danger' };
}

export type StocktakeSummary = {
  lines: number;
  toCount: number;
  matched: number;
  differences: number;
  excluded: number;
  /** Counted as zero while stock was expected: worth a second look. */
  zeroCounts: number;
  /** Sum of estimated difference values (2 decimals). */
  differenceValue: string;
};

export function summarise(lines: readonly StocktakeLineInput[]): StocktakeSummary {
  const s = { lines: lines.length, toCount: 0, matched: 0, differences: 0, excluded: 0, zeroCounts: 0 };
  let cents = 0n;
  for (const l of lines) {
    const o = lineOutcome(l);
    if (o.status === 'to_count') s.toCount += 1;
    else if (o.status === 'matched') s.matched += 1;
    else if (o.status === 'excluded') s.excluded += 1;
    else s.differences += 1;
    if (o.zeroCount && toUnits(l.expectedQty) > 0n) s.zeroCounts += 1;
    if (o.differenceValue) cents += BigInt(o.differenceValue.replace('.', ''));
  }
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  return { ...s, differenceValue: `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}` };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Closing records the count with no stock change: every line counted or excluded, none with a difference. */
export function closeBlockers(s: StocktakeSummary): string[] {
  const out: string[] = [];
  if (s.toCount) out.push(`${plural(s.toCount, 'line')} still to count`);
  if (s.differences) out.push(`${plural(s.differences, 'line')} with a difference`);
  return out;
}

/** Handing over waits for posting (Release B): every line counted or excluded, and at least one difference. */
export function handOverBlockers(s: StocktakeSummary): string[] {
  if (s.toCount) return [`${plural(s.toCount, 'line')} still to count`];
  if (!s.differences) return ['No differences to hand over; close the stocktake instead'];
  return [];
}

export type BlindLine = {
  id: string;
  productName: string | null;
  sku: string | null;
  foundDescription: string | null;
  source: 'expected' | 'found';
  resolution: 'open' | 'excluded';
  counted: { qtyGood: string; qtyDamaged: string } | null;
  barcodes: string[];
};

/** What a counter sees: the item and their own accepted count, never the expected quantity or cost. */
export function blindLine(line: StocktakeLineInput): BlindLine {
  const a = acceptedAttempt(line.attempts, line.currentBaseline);
  return {
    id: line.id,
    productName: line.productName,
    sku: line.sku,
    foundDescription: line.foundDescription,
    source: line.source,
    resolution: line.resolution,
    counted: a ? { qtyGood: fromUnits(toUnits(a.qtyGood)), qtyDamaged: fromUnits(toUnits(a.qtyDamaged)) } : null,
    barcodes: line.barcodes ?? [],
  };
}

/** A typed count. Blank is no count (null); zero is a count. */
export function parseCountQty(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error('Enter a number');
  if (text.startsWith('-')) throw new Error('A count is not negative');
  if (/\.\d{5,}$/.test(text)) throw new Error('A count has at most 4 decimals');
  return fromUnits(toUnits(text));
}

/** Rental fleet places (on rent, repair, wash) are not shelves, and a quarantine place holds what a count found damaged. */
export function countableLocation(locationType: string): boolean {
  return !['on_rent', 'repair', 'wash', 'quarantine'].includes(locationType);
}

export function stocktakeReference(accountingDate: string, sequence: number): string {
  return `STK-${accountingDate.replace(/-/g, '')}-${String(sequence).padStart(4, '0')}`;
}

export const STOCKTAKE_STATE_LABELS: Readonly<Record<string, string>> = {
  counting: 'Counting',
  in_review: 'In review',
  awaiting_posting: 'Awaiting posting',
  posted: 'Posted',
  closed: 'Closed',
  cancelled: 'Cancelled',
  reversed: 'Undone',
};

export const STOCKTAKE_TYPE_LABELS: Readonly<Record<string, string>> = {
  full: 'Full count',
  selected: 'Selected products',
  spot: 'Spot check',
};

export const STOCKTAKE_STATE_TONE: Readonly<Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'>> = {
  counting: 'warning',
  in_review: 'info',
  awaiting_posting: 'info',
  posted: 'success',
  closed: 'success',
  cancelled: 'neutral',
  reversed: 'neutral',
};

// ── Release B: posting (docs/STOCKTAKE_DESIGN.md 11.2) ──

/** The start form's value for "stock with no location" (location_id null). */
export const NO_LOCATION = 'none';
/** How the stock with no location is named on screen. */
export const DEFAULT_PLACE = 'Default (no location)';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Form value → location id; null is the stock with no location. */
export function locationIdOf(value: string): string | null {
  if (value === NO_LOCATION) return null;
  if (!UUID_RE.test(value)) throw new Error('Choose the location to count.');
  return value;
}

/** The quarantine place of a place (damaged stock stays owned and valued, but is not offered for sale). */
export function quarantineName(placeName: string | null): string {
  return `${placeName ?? 'Default'} · Damaged`;
}

/** A value per unit for a write-down: zero or more, at most two decimals. Returns text with two decimals, or null. */
export function parseNrvUnit(raw: string): string | null {
  const text = raw.trim().replace(/,/g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  return `${BigInt(m[1]!)}.${(m[2] ?? '').padEnd(2, '0')}`;
}

export type PostingPlanLine = { lineId: string; difference: string; damaged: string };

/** What a posting moves per line: the difference at the counted place and the damaged quantity into quarantine. */
export function postingPlan(lines: readonly StocktakeLineInput[]): PostingPlanLine[] {
  const out: PostingPlanLine[] = [];
  for (const l of lines) {
    const o = lineOutcome(l);
    if (o.status !== 'difference') continue;
    out.push({ lineId: l.id, difference: o.difference ?? '0', damaged: o.damaged ?? '0' });
  }
  return out;
}

/** Costing method names as Inventory settings shows them. */
const COSTING_NAME: Record<string, string> = { last: 'Last cost', average: 'Weighted average', fifo: 'FIFO lots' };

/** Why a handed-over count cannot be posted yet (empty: it can). */
export function postingBlockers(input: {
  costingMethod: string;
  startedWith: string;
  lines: readonly StocktakeLineInput[];
  /** Line id → value per unit typed for a write-down. */
  writeDowns: Readonly<Record<string, string>>;
}): string[] {
  const out: string[] = [];
  if (input.costingMethod !== 'fifo' && input.costingMethod !== 'average') {
    out.push('Posting needs FIFO or average cost: last purchase price cannot value stock (LKAS 2). Change the costing method in Inventory settings first.');
  } else if (input.costingMethod !== input.startedWith) {
    out.push(
      `The costing method changed from ${COSTING_NAME[input.startedWith] ?? input.startedWith} to ${COSTING_NAME[input.costingMethod] ?? input.costingMethod} after this count started, so its expected quantities were valued the old way. Cancel it and start a new count.`,
    );
  }
  const toCount = input.lines.filter((l) => lineOutcome(l).status === 'to_count').length;
  if (toCount) out.push(`${toCount} line${toCount === 1 ? ' is' : 's are'} still to count. Count ${toCount === 1 ? 'it' : 'them'} or leave ${toCount === 1 ? 'it' : 'them'} out with a reason.`);
  const notProducts = input.lines.filter((l) => l.resolution === 'open' && !l.sku && !l.productName).length;
  if (notProducts) {
    out.push(`${notProducts} found item${notProducts === 1 ? ' is' : 's are'} not a product. Leave ${notProducts === 1 ? 'it' : 'them'} out with a reason; add the product and count it in a new stocktake.`);
  }
  for (const [lineId, value] of Object.entries(input.writeDowns)) {
    if (!value.trim()) continue;
    const l = input.lines.find((x) => x.id === lineId);
    const name = l?.productName ?? l?.sku ?? 'A line';
    if (input.costingMethod !== 'fifo') {
      out.push('A write-down needs FIFO costing: one average cost per product cannot carry a lower value for some units. Ask the accountant for a journal.');
      break;
    }
    if (parseNrvUnit(value) == null) out.push(`${name}: enter the value per unit as zero or more, with at most two decimals.`);
    else if (!l || toUnits(lineOutcome(l).damaged ?? '0') <= 0n) out.push(`${name}: a value is entered but nothing is damaged.`);
  }
  return out;
}

/** Release C: the count sheet's search. Name, SKU or description contain the text; a barcode matches whole. */
export function matchesCountSearch(line: Pick<BlindLine, 'productName' | 'sku' | 'foundDescription' | 'barcodes'>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (line.barcodes.some((b) => b.toLowerCase() === q)) return true;
  return [line.productName, line.sku, line.foundDescription].some((t) => Boolean(t) && String(t).toLowerCase().includes(q));
}

/** A scanned code (typed then Enter) that names exactly one line on the sheet: by barcode, else by SKU. */
export function lineForScan<T extends Pick<BlindLine, 'id' | 'sku' | 'barcodes'>>(lines: readonly T[], code: string): T | null {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  const byBarcode = lines.filter((l) => l.barcodes.some((b) => b.toLowerCase() === c));
  if (byBarcode.length === 1) return byBarcode[0]!;
  if (byBarcode.length > 1) return null;
  const bySku = lines.filter((l) => (l.sku ?? '').toLowerCase() === c);
  return bySku.length === 1 ? bySku[0]! : null;
}
