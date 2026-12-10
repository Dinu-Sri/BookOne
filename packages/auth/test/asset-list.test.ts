import { describe, expect, it } from 'vitest';
import { filterAssetList, filterDisposalList, listTotals } from '../../../apps/web/src/lib/asset-list';

/** Asset register and Disposals lists: the screen and its print use one filter, so a print matches the screen. */

const a = (tag: string, over: Record<string, unknown> = {}) => ({
  id: tag, tag, name: 'Banquet chairs', category: 'Furniture', categoryId: 'c1', acquiredOn: '2026-04-10', status: 'active' as const,
  serialNumber: null as string | null, sourceDocument: 'CP-0001' as string | null, units: 200, cost: 720000, accumulated: 14775, bookValue: 705225, ...over,
});
const rows = [
  a('AST-000001'),
  a('AST-000002', { name: 'Toyota Hiace', category: 'Vehicles', categoryId: 'c2', acquiredOn: '2025-11-01', serialNumber: 'WP-1234', cost: 9000000, accumulated: 0, bookValue: 9000000 }),
  a('AST-000003', { name: 'Old laptop', status: 'disposed', acquiredOn: '2024-01-05', cost: 0, accumulated: 0, bookValue: 0 }),
];

describe('filterAssetList', () => {
  it('shows assets in use by default, newest tag first', () => {
    expect(filterAssetList(rows, {}).map((r) => r.tag)).toEqual(['AST-000002', 'AST-000001']);
  });
  it('searches tag, name, category, serial and purchase document', () => {
    expect(filterAssetList(rows, { q: 'wp-12' }).map((r) => r.tag)).toEqual(['AST-000002']);
    expect(filterAssetList(rows, { q: 'cp-0001', status: 'all' }).map((r) => r.tag)).toEqual(['AST-000003', 'AST-000002', 'AST-000001']);
  });
  it('filters by status, category and the date bought', () => {
    expect(filterAssetList(rows, { status: 'disposed' }).map((r) => r.tag)).toEqual(['AST-000003']);
    expect(filterAssetList(rows, { category: 'c2' }).map((r) => r.tag)).toEqual(['AST-000002']);
    expect(filterAssetList(rows, { from: '2026-01-01', to: '2026-12-31' }).map((r) => r.tag)).toEqual(['AST-000001']);
  });
  it('sorts by a column either way', () => {
    expect(filterAssetList(rows, { sort: 'bookValue', dir: 'asc' }).map((r) => r.tag)).toEqual(['AST-000001', 'AST-000002']);
    expect(filterAssetList(rows, { sort: 'name', dir: 'asc' }).map((r) => r.tag)).toEqual(['AST-000001', 'AST-000002']);
  });
  it('totals cost, depreciation and book value to the cent', () => {
    expect(listTotals(filterAssetList(rows, {}))).toEqual({ count: 2, cost: 9720000, accumulated: 14775, bookValue: 9705225 });
  });
});

describe('filterDisposalList', () => {
  const d = [
    { id: '1', assetId: 'x', tag: 'AST-000001', name: 'Banquet chairs', date: '2026-06-12', kind: 'write_off', units: 3, cost: 10800, accumulated: 225, proceeds: 0, gain: -10575, reason: 'Broken at event' },
    { id: '2', assetId: 'y', tag: 'AST-000009', name: 'Van', date: '2025-02-01', kind: 'sale', units: 1, cost: 100, accumulated: 50, proceeds: 80, gain: 30, reason: null },
  ];
  it('filters by kind, date and search; newest first', () => {
    expect(filterDisposalList(d, {}).map((r) => r.id)).toEqual(['1', '2']);
    expect(filterDisposalList(d, { kind: 'sale' }).map((r) => r.id)).toEqual(['2']);
    expect(filterDisposalList(d, { from: '2026-01-01' }).map((r) => r.id)).toEqual(['1']);
    expect(filterDisposalList(d, { q: 'broken' }).map((r) => r.id)).toEqual(['1']);
  });
});
