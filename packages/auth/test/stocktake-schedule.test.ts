import { describe, expect, it } from 'vitest';
import { advanceDue, campaignReference, dueState, stepDate } from '../../../apps/web/src/lib/stocktake-schedule';

/** Stocktake Release C2: scheduled and repeating counts (docs/STOCKTAKE_DESIGN.md section 13). Dates are plain YYYY-MM-DD. */
describe('stocktake schedule dates', () => {
  it('steps a week, a month, a quarter and a year; month ends clamp to the shorter month', () => {
    expect(stepDate('2026-12-10', 'week')).toBe('2026-12-17');
    expect(stepDate('2026-12-28', 'week')).toBe('2027-01-04');
    expect(stepDate('2026-01-31', 'month')).toBe('2026-02-28');
    expect(stepDate('2028-01-31', 'month')).toBe('2028-02-29');
    expect(stepDate('2026-11-30', 'quarter')).toBe('2027-02-28');
    expect(stepDate('2028-02-29', 'year')).toBe('2029-02-28');
  });

  it('after a start the next date moves past today, skipping missed rounds; a one-off has none', () => {
    expect(advanceDue('2026-12-10', 'month', '2026-12-10')).toBe('2027-01-10');
    expect(advanceDue('2026-09-10', 'month', '2026-12-10')).toBe('2027-01-10');
    expect(advanceDue('2026-12-20', 'week', '2026-12-10')).toBe('2026-12-27');
    expect(advanceDue('2026-12-10', 'once', '2026-12-10')).toBeNull();
  });

  it('due state: later, soon (inside the reminder days), due today, overdue', () => {
    expect(dueState('2026-12-20', 3, '2026-12-10')).toBe('later');
    expect(dueState('2026-12-13', 3, '2026-12-10')).toBe('soon');
    expect(dueState('2026-12-10', 3, '2026-12-10')).toBe('due');
    expect(dueState('2026-12-09', 0, '2026-12-10')).toBe('overdue');
    expect(dueState('2026-12-11', 0, '2026-12-10')).toBe('later');
  });

  it('refuses a date that is not a calendar date', () => {
    expect(() => stepDate('2026-02-30', 'week')).toThrow(/date/i);
    expect(() => dueState('10/12/2026', 3, '2026-12-10')).toThrow(/date/i);
  });

  it('campaign reference: CMP-YYYYMMDD-NN', () => {
    expect(campaignReference('2026-12-10', 1)).toBe('CMP-20261210-01');
    expect(campaignReference('2026-12-10', 12)).toBe('CMP-20261210-12');
  });
});
