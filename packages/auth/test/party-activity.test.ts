import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_ACTIVITY_TYPES,
  VENDOR_ACTIVITY_TYPES,
  buildPartyActivity,
  filterAndSortByActivity,
} from '../../../apps/web/src/lib/party-activity';

const BRAND_A = 'b-a';
const BRAND_B = 'b-b';
const COLOMBO = 'l-col';
const KANDY = 'l-kan';

const docs = [
  { partyId: 'p1', documentType: 'sales_invoice', brandId: BRAND_A, locationId: COLOMBO, issueDate: '2026-11-02' },
  { partyId: 'p1', documentType: 'quotation', brandId: BRAND_B, locationId: KANDY, issueDate: '2026-12-01' },
  { partyId: 'p2', documentType: 'pos_sale', brandId: BRAND_B, locationId: KANDY, issueDate: '2026-10-15' },
  // p3 is a dual party: its purchase bill must not count as customer activity.
  { partyId: 'p3', documentType: 'purchase', brandId: BRAND_A, locationId: COLOMBO, issueDate: '2026-12-05' },
  { partyId: 'p3', documentType: 'sales_invoice', brandId: null, locationId: null, issueDate: '2026-09-01' },
];

const parties = [
  { id: 'p1', name: 'Alpha' },
  { id: 'p2', name: 'Bravo' },
  { id: 'p3', name: 'Charlie' },
  { id: 'p4', name: 'Delta (no documents)' },
];

describe('Customers and vendors: filter by brand and location, sort by last activity', () => {
  it('customer and vendor activity use their own document types only', () => {
    expect(CUSTOMER_ACTIVITY_TYPES).toContain('sales_invoice');
    expect(CUSTOMER_ACTIVITY_TYPES).toContain('pos_sale');
    expect(CUSTOMER_ACTIVITY_TYPES).not.toContain('purchase');
    expect(VENDOR_ACTIVITY_TYPES).toContain('purchase');
    expect(VENDOR_ACTIVITY_TYPES).toContain('goods_receipt');
    expect(VENDOR_ACTIVITY_TYPES).not.toContain('sales_invoice');
  });

  it('last activity is the latest document date for the role', () => {
    const map = buildPartyActivity(docs, 'customer');
    expect(map.get('p1')?.lastActivity).toBe('2026-12-01');
    expect(map.get('p3')?.lastActivity).toBe('2026-09-01');
    expect(buildPartyActivity(docs, 'vendor').get('p3')?.lastActivity).toBe('2026-12-05');
    expect(map.get('p4')).toBeUndefined();
  });

  it('a brand filter keeps parties with at least one document under that brand', () => {
    const map = buildPartyActivity(docs, 'customer');
    const out = filterAndSortByActivity(parties, map, { brandId: BRAND_B, sort: 'name', dir: 'asc' });
    expect(out.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('brand and location together need one document with both', () => {
    const map = buildPartyActivity(docs, 'customer');
    expect(
      filterAndSortByActivity(parties, map, { brandId: BRAND_A, locationId: KANDY, sort: 'name', dir: 'asc' }).map((p) => p.id),
    ).toEqual([]);
    expect(
      filterAndSortByActivity(parties, map, { brandId: BRAND_A, locationId: COLOMBO, sort: 'name', dir: 'asc' }).map((p) => p.id),
    ).toEqual(['p1']);
  });

  it('a dual party is not matched by its purchase documents on the customer list', () => {
    const map = buildPartyActivity(docs, 'customer');
    const out = filterAndSortByActivity(parties, map, { locationId: COLOMBO, sort: 'name', dir: 'asc' });
    expect(out.map((p) => p.id)).toEqual(['p1']);
  });

  it('sort by last activity puts the most recent first, and parties without documents last', () => {
    const map = buildPartyActivity(docs, 'customer');
    const desc = filterAndSortByActivity(parties, map, { sort: 'activity', dir: 'desc' });
    expect(desc.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    const asc = filterAndSortByActivity(parties, map, { sort: 'activity', dir: 'asc' });
    expect(asc.map((p) => p.id)).toEqual(['p3', 'p2', 'p1', 'p4']);
  });

  it('no filter and another sort leaves the list and its order alone', () => {
    const map = buildPartyActivity(docs, 'customer');
    const shuffled = [parties[2], parties[0], parties[3], parties[1]];
    expect(filterAndSortByActivity(shuffled, map, { sort: 'name', dir: 'asc' })).toEqual(shuffled);
  });
});
