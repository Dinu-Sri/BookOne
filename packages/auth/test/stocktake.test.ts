import { describe, expect, it } from 'vitest';
import {
  acceptedAttempt,
  blindLine,
  closeBlockers,
  countableLocation,
  handOverBlockers,
  lineOutcome,
  lineStatusWord,
  parseCountQty,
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
    expect(blind).toEqual({ id: 'l1', productName: 'Hammer', sku: 'HW-001', foundDescription: null, source: 'expected', resolution: 'open', counted: { qtyGood: '92', qtyDamaged: '5' } });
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
    for (const t of ['on_rent', 'repair', 'wash']) expect(countableLocation(t)).toBe(false);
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
