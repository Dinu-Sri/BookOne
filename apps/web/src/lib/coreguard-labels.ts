/** Words and rules of the Health check screen (guide §6.6, §6.7). Pure module, so it can be unit-tested. */
import type { CheckArea, CheckSeverity } from '@bookone/coreguard';

type Tone = 'success' | 'warning' | 'info' | 'neutral' | 'danger';
export type HealthStatus = 'green' | 'amber' | 'known_gaps' | 'check_failed' | 'red' | 'not_checked';

const STATUS: Record<HealthStatus, { label: string; tone: Tone; meaning: string }> = {
  red: { label: 'Books disagree', tone: 'danger', meaning: 'Something in the books does not add up.' },
  check_failed: { label: 'Check failed', tone: 'neutral', meaning: 'A check could not run, so we cannot say the books are right.' },
  not_checked: { label: 'Not checked', tone: 'neutral', meaning: 'No complete check in the last 26 hours.' },
  amber: { label: 'Needs a look', tone: 'warning', meaning: 'Only warnings were found.' },
  known_gaps: { label: 'Known gaps', tone: 'warning', meaning: 'Only problems the owner has accepted for a limited time.' },
  green: { label: 'Books OK', tone: 'success', meaning: 'Every check passed.' },
};
/** Worst first. */
export const STATUS_ORDER = Object.keys(STATUS) as HealthStatus[];
export const statusWord = (status: HealthStatus) => STATUS[status];

const FRESH_MS = 26 * 3_600_000;

/** `live` is coreguard.tenant_status() now. A known disagreement is never hidden by a late or failed check. */
export function companyStatus(input: {
  live: string | null;
  latestRun: string | null;
  lastCompleteAt: Date | null;
  now: Date;
}): HealthStatus {
  if (input.live === 'red') return 'red';
  if (input.latestRun === 'check_failed' || input.live === 'check_failed') return 'check_failed';
  if (!input.live || !input.lastCompleteAt || input.now.getTime() - input.lastCompleteAt.getTime() > FRESH_MS) return 'not_checked';
  return input.live as HealthStatus;
}

export function overallStatus(companies: readonly HealthStatus[], systemProblem: boolean): HealthStatus {
  if (systemProblem) return 'red';
  return STATUS_ORDER.find((s) => companies.includes(s)) ?? 'not_checked';
}

const SEVERITY: Record<CheckSeverity, { label: string; tone: Tone }> = {
  critical: { label: 'Critical', tone: 'danger' },
  high: { label: 'High', tone: 'danger' },
  warning: { label: 'Warning', tone: 'warning' },
  info: { label: 'For review', tone: 'info' },
};
export const severityWord = (severity: string) => SEVERITY[severity as CheckSeverity] ?? SEVERITY.info;

export const AREAS: ReadonlyArray<{ key: CheckArea; label: string }> = [
  { key: 'ledger', label: 'Ledger' },
  { key: 'statements', label: 'Statements' },
  { key: 'subledgers', label: 'Customers, suppliers and assets' },
  { key: 'inventory', label: 'Stock' },
  { key: 'tax', label: 'Tax' },
  { key: 'platform', label: 'System' },
  { key: 'agents', label: 'AI agents' },
  { key: 'commerce', label: 'Online sales' },
];

/** What each database guard refuses. */
export const GUARD_WORDS: Readonly<Record<string, string>> = {
  G01: 'Entries that do not balance',
  G02: 'Lines with an invalid side or amount',
  G03: "Entries that use another company's records",
  G04: 'Changes to posted entries',
  G05: 'Entries in a closed month',
  G06: 'Invalid dates and amounts',
  G07: 'Transactions without a journal',
  G08: 'Nothing: it seals each entry, so a later change is found',
  G09: 'Lines added after an entry was posted',
  G10: 'Customer, supplier or advance lines that name nobody',
  G12: 'Expert review decisions changed or deleted',
  G13: 'Cheques changed, deleted or moved out of order',
  G14: 'Stock changes at a location while it is being counted',
  G15: 'Stocktake counts changed, deleted or moved out of order',
  G16: 'Withholding tax kept from payments changed or deleted',
  G17: 'Fixed asset depreciation or disposal changed or deleted',
  G19: 'Asset verification round changed out of order or after it closed',
  G20: 'Input VAT claim changed or not at its ratio',
  G21: 'Deferred revenue schedule or release changed, repeated or out of order',
  G22: 'Loyalty points changed, used twice or expired early',
  G23: 'Payout of a payment gateway or courier changed, deleted or settled twice',
  G24: 'AI record changed, an AI role given an unapproved model, or an AI suggestion confirmed without a person',
  G26: 'Posting in a read-only or suspended company, its access or subscription history changed, or a BookOne invoice or payment changed',
  G27: "A partner in a company's books without live access, or an access grant, support link, ticket or emergency access changed outside its rules",
  G28: 'A marketplace listing, order, payment, refund, review or fee changed outside its rules',
  G29: 'Tax invoice number not in the required form, or changed after it was issued',
  G30: 'Goods exempt from VAT on a tax invoice',
  G31: 'Journal entry on an account that BookOne keeps',
  G32: 'Department on a ledger line',
  G33: 'Move between departments',
  G34: 'Foreign currency document changed, or cleared without its rate',
  G25: "Website or channel off its brand, an address changed, or an order's price quote changed",
  G18: "Fixed asset place, history, label code or signature changed, or another company's place",
  G11: 'Payments for someone else without payer, reason and reference',
};

/** Record ids in a message, cut to 8 characters. The full ids are under Records and technical details. */
export const shortIds = (text: string) => text.replace(/\b([0-9a-f]{8})(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '$1…');

/** What is open for a company, worst first, for example "2 critical, 1 known gap". */
export function findingCounts(c: { critical: number; high: number; warning: number; knownGaps: number }): string {
  const parts = [
    c.critical ? `${c.critical} critical` : '',
    c.high ? `${c.high} high` : '',
    c.warning ? `${c.warning} ${c.warning === 1 ? 'warning' : 'warnings'}` : '',
    c.knownGaps ? `${c.knownGaps} ${c.knownGaps === 1 ? 'known gap' : 'known gaps'}` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'None';
}

export function lkrFromCents(cents: string | number | bigint): string {
  const value = BigInt(cents);
  const abs = value < 0n ? -value : value;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  return `LKR ${value < 0n ? '-' : ''}${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** 01:30 in Colombo is 20:00 UTC; Sri Lanka has no daylight saving time. */
export function nextFullCheck(now: Date): Date {
  const next = new Date(now);
  next.setUTCHours(20, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

export type Waiver = { id: string; appliesTo: string[]; reason: string; approvedBy: string; expires: string };

export function parseWaiver(id: string, text: string): Waiver {
  const field = (name: string) => new RegExp(`^[-*\\s]*${name}:\\**[ \\t]*(.*)$`, 'im').exec(text.replace(/\r/g, ''))?.[1]?.trim() ?? '';
  return {
    id,
    appliesTo: field('Applies to').split(/[,;]/).map((s) => s.trim()).filter(Boolean),
    reason: field('Reason'),
    approvedBy: field('Approved by'),
    expires: field('Expires'),
  };
}

const dayMs = (iso: string): number => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? NaN : t;
};

/** Why this waiver can't be used for this check; null when it can. `today` is the Colombo date. */
export function waiverProblem(w: Waiver, checkId: string, today: string): string | null {
  if (!w.appliesTo.includes(checkId)) return `${w.id} does not cover this check.`;
  if (!w.reason) return `${w.id} has no reason.`;
  const approved = /(\d{4}-\d{2}-\d{2})\s*$/.exec(w.approvedBy)?.[1] ?? '';
  if (!w.approvedBy.replace(approved, '').replace(/[,\s]/g, '') || Number.isNaN(dayMs(approved))) return `${w.id} needs the owner's name and approval date.`;
  const expires = dayMs(w.expires);
  if (Number.isNaN(expires)) return `${w.id} has no valid expiry date.`;
  if (expires < dayMs(today)) return `${w.id} has expired.`;
  if (expires - dayMs(approved) > 90 * 86_400_000) return `${w.id} runs for more than 90 days.`;
  return null;
}
