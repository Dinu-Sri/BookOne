import { describe, expect, it } from 'vitest';
import { filterCategoryList, lifeWords } from '../../../apps/web/src/lib/asset-category-list';

/** Asset categories list: search, kind filter and sorting, like the other lists. */
const rows = [
  { id: 'a', name: 'Motor vehicles', kind: 'vehicle', method: 'straight_line', lifeMonths: 60, costCode: '1520', assets: 2 },
  { id: 'b', name: 'Computers and IT equipment', kind: 'equipment', method: 'straight_line', lifeMonths: 36, costCode: '1540', assets: 5 },
  { id: 'c', name: 'Furniture and equipment', kind: 'equipment', method: 'straight_line', lifeMonths: 60, costCode: '1500', assets: 0 },
];

describe('filterCategoryList', () => {
  it('sorts by name by default', () => {
    expect(filterCategoryList(rows, {}).map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });
  it('searches name and cost account', () => {
    expect(filterCategoryList(rows, { q: 'motor' }).map((r) => r.id)).toEqual(['a']);
    expect(filterCategoryList(rows, { q: '1540' }).map((r) => r.id)).toEqual(['b']);
  });
  it('filters by kind', () => {
    expect(filterCategoryList(rows, { kind: 'equipment' }).map((r) => r.id)).toEqual(['b', 'c']);
  });
  it('sorts by assets or life, either way', () => {
    expect(filterCategoryList(rows, { sort: 'assets', dir: 'desc' }).map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(filterCategoryList(rows, { sort: 'lifeMonths', dir: 'asc' }).map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('lifeWords', () => {
  it('turns months into years where whole', () => {
    expect(lifeWords(60)).toBe('60 months = 5 years');
    expect(lifeWords(12)).toBe('12 months = 1 year');
    expect(lifeWords(18)).toBe('18 months = 1 year 6 months');
    expect(lifeWords(null)).toBe('');
  });
});
