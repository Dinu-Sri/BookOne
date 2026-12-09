/**
 * Customers and vendors: filter by the brand or location of their documents and
 * sort by last activity. A party has no brand or location of its own; its
 * documents (invoices, bills, POS sales, orders…) carry them.
 * Pure functions, so the list query and the tests share one rule.
 */

/** Documents that count as activity with a customer. */
export const CUSTOMER_ACTIVITY_TYPES = [
  'quotation',
  'sales_order',
  'sales_invoice',
  'customer_invoice',
  'pos_sale',
  'sales_return',
  'returned_cheque',
  'customer_debit_note',
] as const;

/** Documents that count as activity with a vendor. */
export const VENDOR_ACTIVITY_TYPES = [
  'purchase_order',
  'goods_receipt',
  'purchase',
  'import_purchase',
  'cash_purchase',
  'purchase_return',
  'vendor_bill',
] as const;

export type ActivityRole = 'customer' | 'vendor';

export interface ActivityDoc {
  partyId: string;
  documentType: string;
  brandId: string | null;
  locationId: string | null;
  issueDate: string;
}

export interface PartyActivity {
  lastActivity: string | null;
  /** "brandId|locationId" for every document, so brand and location can be matched on one document. */
  pairs: Set<string>;
}

export function activityTypesFor(role: ActivityRole): readonly string[] {
  return role === 'customer' ? CUSTOMER_ACTIVITY_TYPES : VENDOR_ACTIVITY_TYPES;
}

export function buildPartyActivity(docs: readonly ActivityDoc[], role: ActivityRole): Map<string, PartyActivity> {
  const types = new Set(activityTypesFor(role));
  const map = new Map<string, PartyActivity>();
  for (const d of docs) {
    if (!types.has(d.documentType)) continue;
    const entry = map.get(d.partyId) ?? { lastActivity: null, pairs: new Set<string>() };
    if (!entry.lastActivity || d.issueDate > entry.lastActivity) entry.lastActivity = d.issueDate;
    entry.pairs.add(`${d.brandId ?? ''}|${d.locationId ?? ''}`);
    map.set(d.partyId, entry);
  }
  return map;
}

export interface ActivityFilter {
  brandId?: string | null;
  locationId?: string | null;
  sort?: string;
  dir?: 'asc' | 'desc';
}

function matches(activity: PartyActivity | undefined, brandId?: string | null, locationId?: string | null): boolean {
  if (!brandId && !locationId) return true;
  if (!activity) return false;
  for (const pair of activity.pairs) {
    const [b, l] = pair.split('|');
    if (brandId && b !== brandId) continue;
    if (locationId && l !== locationId) continue;
    return true;
  }
  return false;
}

/**
 * Keeps parties with at least one document matching the brand and location (both on
 * the same document when both are set). Sort "activity" orders by last activity;
 * parties without documents go last in both directions. Other sorts keep the order given.
 */
export function filterAndSortByActivity<T extends { id: string }>(
  rows: readonly T[],
  activity: Map<string, PartyActivity>,
  filter: ActivityFilter,
): T[] {
  const kept = rows.filter((r) => matches(activity.get(r.id), filter.brandId, filter.locationId));
  if (filter.sort !== 'activity') return kept;
  const sign = filter.dir === 'asc' ? 1 : -1;
  return kept
    .map((row, index) => ({ row, index, last: activity.get(row.id)?.lastActivity ?? null }))
    .sort((a, b) => {
      if (a.last === b.last) return a.index - b.index;
      if (!a.last) return 1;
      if (!b.last) return -1;
      return a.last < b.last ? -sign : sign;
    })
    .map((x) => x.row);
}
