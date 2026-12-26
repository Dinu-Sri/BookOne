import { describe, expect, it } from 'vitest';
import { NO_FILTER, catalogue, catalogueQuery, readCatalogueFilter, type CatalogueOffer } from '../src/service-catalogue';

const offer = (id: string, o: Partial<CatalogueOffer> = {}): CatalogueOffer => ({
  id, providerId: 'p1', category: 'it', title: `Service ${id}`, summary: 'Router and cables', providerName: 'Lanka Networks', kind: 'fixed', price: '10000.00', deliveryDays: 7,
  districts: [], languages: ['English'], rating: null, reviews: 0, finished: 0, liveSince: '2026-12-01T00:00:00.000Z', ...o,
});
const A = offer('a', { price: '9000.00', rating: 4.5, reviews: 4, finished: 9, deliveryDays: 10 });
const B = offer('b', { kind: 'quote', price: null, providerId: 'p2', providerName: 'Kandy Tax', category: 'accounting', districts: ['Kandy'], languages: ['Sinhala'], deliveryDays: 2 });
const C = offer('c', { kind: 'subscription', price: '100000.00', rating: 4.9, reviews: 3, deliveryDays: 0, liveSince: '2026-12-20T00:00:00.000Z' });
const D = offer('d', { kind: 'from', price: '10000.00', finished: 2, deliveryDays: 3 });
const all = [A, B, C, D];
const ids = (f: Partial<typeof NO_FILTER>) => catalogue(all, { ...NO_FILTER, ...f }).map((o) => o.id).join('');

describe('services catalogue', () => {
  it('keeps BookOne’s order until another is chosen, and never changes the list it was given', () => {
    expect(ids({})).toBe('abcd');
    ids({ sort: 'high' });
    expect(all.map((o) => o.id).join('')).toBe('abcd');
  });
  it('sorts prices as numbers, with quotes last both ways', () => {
    expect(ids({ sort: 'low' })).toBe('adcb');
    expect(ids({ sort: 'high' })).toBe('cdab');
  });
  it('sorts by rating, orders, speed and age', () => {
    expect(ids({ sort: 'rating' })).toBe('cabd');
    expect(ids({ sort: 'orders' })).toBe('adbc');
    expect(ids({ sort: 'fast' })).toBe('bdac');
    expect(ids({ sort: 'new' })[0]).toBe('c');
  });
  it('filters: a price limit leaves out quotes, a day limit leaves out monthly services', () => {
    expect(ids({ price: '10000' })).toBe('ad');
    expect(ids({ days: '3' })).toBe('bd');
    expect(ids({ kind: 'subscription' })).toBe('c');
    expect(ids({ category: 'accounting' })).toBe('b');
    expect(ids({ provider: 'p2' })).toBe('b');
    expect(ids({ language: 'Sinhala' })).toBe('b');
  });
  it('an offer without a district serves every district', () => {
    expect(ids({ district: 'Kandy' })).toBe('abcd');
    expect(ids({ district: 'Galle' })).toBe('acd');
  });
  it('finds every word, in any order, in the title, summary, provider or district', () => {
    expect(ids({ q: 'tax kandy' })).toBe('b');
    expect(ids({ q: '  NETWORKS router ' })).toBe('acd');
    expect(ids({ q: 'nothing' })).toBe('');
  });
  it('goes into the address and back', () => {
    const f = { ...NO_FILTER, q: 'web site', category: 'it', sort: 'low' as const };
    expect(catalogueQuery(f)).toBe('q=web+site&category=it&sort=low');
    expect(readCatalogueFilter(Object.fromEntries(new URLSearchParams(catalogueQuery(f))))).toEqual(f);
    expect(catalogueQuery(NO_FILTER)).toBe('');
    expect(readCatalogueFilter({ sort: 'x', q: ['a', 'b'] })).toEqual(NO_FILTER);
  });
});
