/**
 * Fixed assets phase C: verification round rules (docs/ASSETS_MODULE_DESIGN.md section 13.3). Pure: no database, no app imports.
 * Guard G19 (migration 082, `coreguard.asset_verification_decision_ok`) holds the same decision table.
 */

export type VerificationResult = 'found' | 'elsewhere' | 'damaged' | 'not_found';
export type VerificationDecision = 'confirmed' | 'update_location' | 'leave' | 'under_repair' | 'keep_using' | 'write_off' | 'keep_looking' | 'noted';
export type RoundStatus = 'counting' | 'review' | 'closed' | 'cancelled';

/** An item of a round: an asset frozen at the start (assetId) or an unknown tag (assetId null). */
export type VerificationItem = { assetId: string | null; result: VerificationResult | null; decision: VerificationDecision | null };

export const RESULTS: readonly VerificationResult[] = ['found', 'elsewhere', 'damaged', 'not_found'];

export const RESULT_LABEL: Record<VerificationResult, string> = {
  found: 'Found',
  elsewhere: 'Found somewhere else',
  damaged: 'Damaged',
  not_found: 'Not found',
};

export const DECISION_LABEL: Record<VerificationDecision, string> = {
  confirmed: 'Confirmed',
  update_location: 'Update location',
  leave: 'Leave as recorded',
  under_repair: 'Mark under repair',
  keep_using: 'Keep using',
  write_off: 'Write off',
  keep_looking: 'Keep looking',
  noted: 'Noted',
};

export const STATUS_LABEL: Record<RoundStatus, string> = {
  counting: 'Counting',
  review: 'In review',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

const ALLOWED: Record<VerificationResult, readonly VerificationDecision[]> = {
  found: ['confirmed'],
  elsewhere: ['update_location', 'leave'],
  damaged: ['under_repair', 'keep_using', 'write_off'],
  not_found: ['write_off', 'keep_looking'],
};

/** At most this many photos of one asset in one round. */
export const MAX_ROUND_PHOTOS = 5;

/** The decisions a reviewer may take for a result; an unknown tag can only be noted. */
export function decisionsFor(result: VerificationResult | null, unknown: boolean): readonly VerificationDecision[] {
  if (unknown) return ['noted'];
  return result ? ALLOWED[result] : [];
}

export function decisionFits(item: VerificationItem): boolean {
  return item.decision === null || decisionsFor(item.result, item.assetId === null).includes(item.decision);
}

/** A found asset needs no reviewer; everything else does. */
export function defaultDecision(result: VerificationResult | null, unknown: boolean): VerificationDecision | null {
  return !unknown && result === 'found' ? 'confirmed' : null;
}

export function isDifference(item: VerificationItem): boolean {
  return item.assetId === null || (item.result !== null && item.result !== 'found');
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Why a round cannot go to review yet, or null. Unknown tags have no result. */
export function handOverProblem(items: readonly VerificationItem[]): string | null {
  if (!items.some((i) => i.assetId !== null)) return 'This round has no assets to count.';
  const open = items.filter((i) => i.assetId !== null && i.result === null).length;
  if (!open) return null;
  return `${plural(open, 'asset is', 'assets are')} not counted yet. Count ${open === 1 ? 'it' : 'them'} or mark the rest not found.`;
}

/** Why a round cannot close yet, or null. Found assets are decided by the writer (confirmed) before this runs. */
export function closeProblem(items: readonly VerificationItem[]): string | null {
  const open = items.filter((i) => i.assetId !== null && i.result === null).length;
  if (open) return `${plural(open, 'asset is', 'assets are')} not counted yet.`;
  if (items.some((i) => !decisionFits(i))) return 'A decision does not fit its result. Choose again.';
  const undecided = items.filter((i) => i.decision === null && defaultDecision(i.result, i.assetId === null) === null).length;
  if (undecided) return `${plural(undecided, 'difference has', 'differences have')} no decision yet.`;
  return null;
}

const MOVES: Record<RoundStatus, readonly RoundStatus[]> = {
  counting: ['review', 'cancelled'],
  review: ['counting', 'closed', 'cancelled'],
  closed: [],
  cancelled: [],
};

export function statusMoveAllowed(from: RoundStatus, to: RoundStatus): boolean {
  return MOVES[from].includes(to);
}

/** On close, an asset seen and kept is verified that day; a write-off, an asset still looked for and an unknown tag are not. */
export function verifiedOnClose(decision: VerificationDecision): boolean {
  return decision === 'confirmed' || decision === 'update_location' || decision === 'leave' || decision === 'under_repair' || decision === 'keep_using';
}

/** Someone who counted in the round does not approve it, except the company owner (recorded on the round). */
export function mayApprove(q: { userId: string; countedBy: ReadonlySet<string>; isOwner: boolean }): boolean {
  return q.isOwner || !q.countedBy.has(q.userId);
}

/** The date `months` after `date` (YYYY-MM-DD), on the same day or the last day of a shorter month. */
export function addMonthsToDate(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** When the asset is next due: months after it was last verified, else after it was acquired. Null when reminders are off. */
export function nextVerificationDue(lastVerifiedOn: string | null, acquiredOn: string, everyMonths: number): string | null {
  if (!(everyMonths > 0)) return null;
  return addMonthsToDate(lastVerifiedOn ?? acquiredOn, everyMonths);
}

export function roundNumber(year: number, n: number): string {
  return `AVR-${year}-${String(n).padStart(4, '0')}`;
}

export type RoundSummary = {
  total: number;
  found: number;
  elsewhere: number;
  damaged: number;
  notFound: number;
  uncounted: number;
  unknown: number;
  undecided: number;
  writeOffs: number;
  moves: number;
};

/** Counts for the round's head and summary. `total` counts assets, not unknown tags. */
export function roundSummary(items: readonly VerificationItem[]): RoundSummary {
  const assets = items.filter((i) => i.assetId !== null);
  const count = (r: VerificationResult) => assets.filter((i) => i.result === r).length;
  return {
    total: assets.length,
    found: count('found'),
    elsewhere: count('elsewhere'),
    damaged: count('damaged'),
    notFound: count('not_found'),
    uncounted: assets.filter((i) => i.result === null).length,
    unknown: items.length - assets.length,
    undecided: items.filter((i) => isDifference(i) && i.decision === null && (i.assetId === null || i.result !== null)).length,
    writeOffs: items.filter((i) => i.decision === 'write_off').length,
    moves: items.filter((i) => i.decision === 'update_location').length,
  };
}
