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

/** Rental fleet places (on rent, repair, wash) are not shelves: a stocktake counts store locations only. */
export function countableLocation(locationType: string): boolean {
  return !['on_rent', 'repair', 'wash'].includes(locationType);
}

export function stocktakeReference(accountingDate: string, sequence: number): string {
  return `STK-${accountingDate.replace(/-/g, '')}-${String(sequence).padStart(4, '0')}`;
}

export const STOCKTAKE_STATE_LABELS: Readonly<Record<string, string>> = {
  counting: 'Counting',
  in_review: 'In review',
  awaiting_posting: 'Awaiting posting',
  closed: 'Closed',
  cancelled: 'Cancelled',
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
  closed: 'success',
  cancelled: 'neutral',
};
