import { describe, expect, it } from 'vitest';
import {
  acceptedAttempt,
  blindLine,
  closeBlockers,
  countableLocation,
  handOverBlockers,
  lineForScan,
  lineOutcome,
  lineStatusWord,
  matchesCountSearch,
  parseCountQty,
  parseNrvUnit,
  postingBlockers,
  postingPlan,
  quarantineName,
  NO_LOCATION,
  locationIdOf,
  stocktakeReference,
  summarise,
  type StocktakeAttempt,
  type StocktakeLineInput,
} from '../../../apps/web/src/lib/stocktake';

const attempt = (rev: number, good: string, damaged = '0', at = '2026-12-09T10:00:00Z'): StocktakeAttempt => ({
  baselineRevision: rev,
  qtyGood: good,
  qtyDamaged: damaged,
  observedAt: at,
});
const line = (over: Partial<StocktakeLineInput> = {}): StocktakeLineInput => ({
  id: 'l1',
  productName: 'Hammer',
  sku: 'HW-001',
  foundDescription: null,
  source: 'expected',
  resolution: 'open',
  currentBaseline: 1,
  expectedQty: '100',
  unitCostEstimate: '500',
  attempts: [],
  ...over,
});

describe('stocktake counting (docs/STOCKTAKE_DESIGN.md)', () => {
  it('the accepted count is the latest attempt on the current baseline; attempts are never added together', () => {
    const attempts = [attempt(1, '40', '0', '2026-12-09T10:00:00Z'), attempt(1, '60', '0', '2026-12-09T10:05:00Z')];
    expect(acceptedAttempt(attempts, 1)).toMatchObject({ qtyGood: '60' });
    // A recount made a new baseline: counts on the old one no longer count.
    expect(acceptedAttempt(attempts, 2)).toBeNull();
    expect(acceptedAttempt([...attempts, attempt(2, '58', '1', '2026-12-09T11:00:00Z')], 2)).toMatchObject({ qtyGood: '58' });
  });

  it('reads the times as the database sends them, so the later count wins', () => {
    const attempts = [attempt(1, '40', '0', '2026-12-09 08:29:04.744839+00'), attempt(1, '60', '0', '2026-12-09 08:31:00.1+00')];
    expect(acceptedAttempt(attempts, 1)).toMatchObject({ qtyGood: '60' });
    expect(acceptedAttempt([...attempts].reverse(), 1)).toMatchObject({ qtyGood: '60' });
  });

  it('the worked example: 100 at cut-off, 92 good and 5 damaged → 97 owned, 3 short, 5 damaged', () => {
    const out = lineOutcome(line({ attempts: [attempt(1, '92', '5')] }));
    expect(out).toMatchObject({ status: 'difference', owned: '97', difference: '-3', damaged: '5', saleable: '92' });
    // Estimate only (Release A posts nothing): 3 × 500.
    expect(out.differenceValue).toBe('-1500.00');
  });

  it('a line is still to count until someone enters a count; an explicit zero is a count', () => {
    expect(lineOutcome(line()).status).toBe('to_count');
    expect(lineOutcome(line({ expectedQty: '0', attempts: [attempt(1, '0')] })).status).toBe('matched');
    expect(lineOutcome(line({ attempts: [attempt(1, '0')] }))).toMatchObject({ status: 'difference', difference: '-100', zeroCount: true });
  });

  it('matched means owned equals expected with nothing damaged; damaged stock is always a difference to review', () => {
    expect(lineOutcome(line({ attempts: [attempt(1, '100')] })).status).toBe('matched');
    expect(lineOutcome(line({ attempts: [attempt(1, '95', '5')] }))).toMatchObject({ status: 'difference', difference: '0', damaged: '5' });
    expect(lineOutcome(line({ attempts: [attempt(1, '101.5')] }))).toMatchObject({ status: 'difference', difference: '1.5' });
  });

  it('an excluded line is neither counted nor a difference; a found item is expected at zero', () => {
    expect(lineOutcome(line({ resolution: 'excluded' })).status).toBe('excluded');
    const found = lineOutcome(line({ source: 'found', productName: null, sku: null, foundDescription: 'Blue tarp', expectedQty: '0', attempts: [attempt(1, '2')] }));
    expect(found).toMatchObject({ status: 'difference', difference: '2' });
  });

  it('summarises the session and says what stops closing or handing over', () => {
    const lines = [
      line({ id: 'a', attempts: [attempt(1, '100')] }),
      line({ id: 'b', attempts: [attempt(1, '92', '5')] }),
      line({ id: 'c' }),
      line({ id: 'd', resolution: 'excluded' }),
    ];
    const s = summarise(lines);
    expect(s).toMatchObject({ lines: 4, toCount: 1, matched: 1, differences: 1, excluded: 1, zeroCounts: 0 });
    expect(closeBlockers(s)).toEqual(['1 line still to count', '1 line with a difference']);
    expect(handOverBlockers(s)).toEqual(['1 line still to count']);
    const done = summarise([lines[0]!, lines[3]!]);
    expect(closeBlockers(done)).toEqual([]);
    expect(handOverBlockers(done)).toEqual(['No differences to hand over; close the stocktake instead']);
  });

  it('a blind line shows the counter nothing about expected quantity or cost', () => {
    const blind = blindLine(line({ attempts: [attempt(1, '92', '5')] }));
    expect(blind).toEqual({ id: 'l1', productName: 'Hammer', sku: 'HW-001', foundDescription: null, source: 'expected', resolution: 'open', counted: { qtyGood: '92', qtyDamaged: '5' }, barcodes: [] });
    expect(JSON.stringify(blind)).not.toMatch(/expected"?:\s*"?100|500|unitCost/);
  });

  it('reads a count: not negative, at most 4 decimals, blank is no count', () => {
    expect(parseCountQty('12')).toBe('12');
    expect(parseCountQty(' 0 ')).toBe('0');
    expect(parseCountQty('1.2500')).toBe('1.25');
    expect(parseCountQty('')).toBeNull();
    expect(() => parseCountQty('-1')).toThrow(/not negative/);
    expect(() => parseCountQty('1.23456')).toThrow(/4 decimals/);
    expect(() => parseCountQty('abc')).toThrow(/number/);
  });

  it('references read STK-date-number', () => {
    expect(stocktakeReference('2026-12-09', 7)).toBe('STK-20261209-0007');
  });
});

describe('countableLocation', () => {
  it('offers store locations and leaves out the rental fleet places (staging 2026-12-09)', () => {
    expect(countableLocation('branch')).toBe(true);
    expect(countableLocation('warehouse')).toBe(true);
    for (const t of ['on_rent', 'repair', 'wash', 'quarantine']) expect(countableLocation(t)).toBe(false);
  });
});

describe('lineStatusWord', () => {
  const line = (good: string, damaged: string): StocktakeLineInput => ({
    expectedQty: '5', currentBaseline: 1, resolution: 'open', unitCostEstimate: '100',
    attempts: [{ baselineRevision: 1, qtyGood: good, qtyDamaged: damaged, observedAt: '2026-12-09T10:00:00Z' }],
  } as StocktakeLineInput);
  it('says Damaged, not Difference, when the quantity agrees but some is damaged (staging 2026-12-09)', () => {
    expect(lineStatusWord(lineOutcome(line('4', '1')))).toEqual({ word: 'Damaged', tone: 'warning' });
  });
  it('keeps Difference and Matches for the other lines', () => {
    expect(lineStatusWord(lineOutcome(line('3', '1'))).word).toBe('Difference');
    expect(lineStatusWord(lineOutcome(line('5', '0'))).word).toBe('Matches');
  });
});

describe('Release B: posting (docs/STOCKTAKE_DESIGN.md 11.2)', () => {
  const counted = (over: Partial<StocktakeLineInput>, good: string, damaged = '0') => line({ ...over, attempts: [attempt(1, good, damaged)] });

  it('the owner example posts 3 short at the place and moves 5 damaged to quarantine', () => {
    expect(postingPlan([counted({}, '92', '5')])).toEqual([{ lineId: 'l1', difference: '-3', damaged: '5' }]);
  });

  it('a surplus is posted, matching and left-out lines are not', () => {
    const plan = postingPlan([
      counted({ id: 'a' }, '103'),
      counted({ id: 'b' }, '100'),
      line({ id: 'c', resolution: 'excluded', attempts: [attempt(1, '1')] }),
    ]);
    expect(plan).toEqual([{ lineId: 'a', difference: '3', damaged: '0' }]);
  });

  it('a line that agrees but has damaged stock only moves the damaged part', () => {
    expect(postingPlan([counted({}, '95', '5')])).toEqual([{ lineId: 'l1', difference: '0', damaged: '5' }]);
  });

  const ok = { costingMethod: 'fifo', startedWith: 'fifo', writeDowns: {} as Record<string, string> };
  it('nothing blocks a counted FIFO stocktake', () => {
    expect(postingBlockers({ ...ok, lines: [counted({}, '92', '5')] })).toEqual([]);
  });

  it('last purchase price cannot value stock (LKAS 2): posting waits for FIFO or average', () => {
    expect(postingBlockers({ ...ok, costingMethod: 'last', startedWith: 'last', lines: [counted({}, '92')] })[0]).toMatch(/FIFO or average/);
  });

  it('the costing method may not change between the count and the posting', () => {
    expect(postingBlockers({ ...ok, costingMethod: 'average', lines: [counted({}, '92')] })[0]).toMatch(/costing method changed/);
  });

  it('names the costing methods as Inventory settings does, not by code (staging 2026-12-10)', () => {
    const msg = postingBlockers({ ...ok, startedWith: 'last', costingMethod: 'fifo', lines: [counted({}, '92')] })[0];
    expect(msg).toContain('Last cost to FIFO lots');
    expect(msg).toMatch(/Cancel it and start a new count/);
    expect(msg).not.toMatch(/\blast\b|\bfifo\b/);
  });

  it('every line is counted or left out, and found items that are not products are left out', () => {
    const b = postingBlockers({ ...ok, lines: [line({ id: 'x' }), counted({ id: 'y', productName: null, sku: null, foundDescription: 'Blue box', source: 'found' }, '2')] });
    expect(b.join(' ')).toMatch(/1 line is still to count/);
    expect(b.join(' ')).toMatch(/not a product/);
  });

  it('a write-down needs FIFO, damaged stock on the line and a value of zero or more', () => {
    expect(postingBlockers({ ...ok, costingMethod: 'average', startedWith: 'average', lines: [counted({}, '92', '5')], writeDowns: { l1: '200' } })[0]).toMatch(
      /write-down needs FIFO/,
    );
    expect(postingBlockers({ ...ok, lines: [counted({}, '97')], writeDowns: { l1: '200' } })[0]).toMatch(/nothing is damaged/);
    expect(postingBlockers({ ...ok, lines: [counted({}, '92', '5')], writeDowns: { l1: '-1' } })[0]).toMatch(/value per unit/);
  });

  it('reads a value per unit with at most two decimals', () => {
    expect(parseNrvUnit('200')).toBe('200.00');
    expect(parseNrvUnit(' 1,250.5 ')).toBe('1250.50');
    expect(parseNrvUnit('0')).toBe('0.00');
    expect(parseNrvUnit('-1')).toBeNull();
    expect(parseNrvUnit('12.345')).toBeNull();
    expect(parseNrvUnit('')).toBeNull();
  });

  it('names the quarantine place after its place; stock with no location is "Default"', () => {
    expect(quarantineName('YARD')).toBe('YARD · Damaged');
    expect(quarantineName(null)).toBe('Default · Damaged');
  });

  it('the start form sends "none" for stock with no location', () => {
    expect(locationIdOf(NO_LOCATION)).toBeNull();
    expect(locationIdOf('3f0c1d7e-1111-4222-8333-944455556666')).toBe('3f0c1d7e-1111-4222-8333-944455556666');
    expect(() => locationIdOf('')).toThrow(/Choose the location/);
  });
});

describe('count sheet search and scan (Release C)', () => {
  const line = (id: string, sku: string | null, name: string | null, barcodes: string[] = [], foundDescription: string | null = null) => ({ id, sku, productName: name, foundDescription, barcodes });
  const lines = [line('1', 'TILE-1', 'Floor tile', ['4790001']), line('2', 'TILE-2', 'Wall tile', ['4790002', '99']), line('3', null, null, [], 'Blue bucket'), line('4', '99', 'Grout')];

  it('search matches name, SKU or description by part, case ignored; a barcode only whole', () => {
    expect(lines.filter((l) => matchesCountSearch(l, 'tile')).map((l) => l.id)).toEqual(['1', '2']);
    expect(lines.filter((l) => matchesCountSearch(l, 'BUCKET')).map((l) => l.id)).toEqual(['3']);
    expect(lines.filter((l) => matchesCountSearch(l, '4790001')).map((l) => l.id)).toEqual(['1']);
    expect(lines.filter((l) => matchesCountSearch(l, '479')).map((l) => l.id)).toEqual([]);
    expect(lines.filter((l) => matchesCountSearch(l, '  ')).length).toBe(4);
  });

  it('a scan finds one line by barcode first, then by SKU; nothing when unknown', () => {
    expect(lineForScan(lines, ' 4790002 ')?.id).toBe('2');
    expect(lineForScan(lines, 'tile-1')?.id).toBe('1');
    expect(lineForScan(lines, '99')?.id).toBe('2');
    expect(lineForScan(lines, 'nope')).toBeNull();
    expect(lineForScan(lines, '')).toBeNull();
  });

  it('two lines with the same barcode: the scan does not guess', () => {
    expect(lineForScan([line('a', 'A', 'A', ['5']), line('b', 'B', 'B', ['5'])], '5')).toBeNull();
  });
});

