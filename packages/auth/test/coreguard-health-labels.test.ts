import { describe, expect, it } from 'vitest';
import {
  companyStatus,
  findingCounts,
  lkrFromCents,
  nextFullCheck,
  overallStatus,
  parseWaiver,
  shortIds,
  statusWord,
  waiverProblem,
} from '../../../apps/web/src/lib/coreguard-labels';

const now = new Date('2026-12-02T10:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe('CoreGuard status words (guide §6.7)', () => {
  it('uses the guide words', () => {
    expect(['green', 'amber', 'known_gaps', 'check_failed', 'red', 'not_checked'].map((s) => statusWord(s as never).label)).toEqual([
      'Books OK', 'Needs a look', 'Known gaps', 'Check failed', 'Books disagree', 'Not checked',
    ]);
  });
  it('a company without a complete check in 26 hours is never green', () => {
    expect(companyStatus({ live: 'green', latestRun: 'green', lastCompleteAt: hoursAgo(27), now })).toBe('not_checked');
    expect(companyStatus({ live: null, latestRun: null, lastCompleteAt: null, now })).toBe('not_checked');
    expect(companyStatus({ live: 'green', latestRun: 'green', lastCompleteAt: hoursAgo(25), now })).toBe('green');
  });
  it('a known disagreement stays red when the check fails or is late', () => {
    expect(companyStatus({ live: 'red', latestRun: 'check_failed', lastCompleteAt: hoursAgo(30), now })).toBe('red');
  });
  it('a failed check outranks not checked and green', () => {
    expect(companyStatus({ live: 'green', latestRun: 'check_failed', lastCompleteAt: hoursAgo(2), now })).toBe('check_failed');
    expect(companyStatus({ live: 'green', latestRun: 'check_failed', lastCompleteAt: hoursAgo(40), now })).toBe('check_failed');
  });
  it('the overall word is the worst one, and a system finding counts', () => {
    expect(overallStatus(['green', 'amber', 'not_checked'], false)).toBe('not_checked');
    expect(overallStatus(['green', 'red'], false)).toBe('red');
    expect(overallStatus(['green'], true)).toBe('red');
    expect(overallStatus(['green', 'known_gaps'], false)).toBe('known_gaps');
    expect(overallStatus([], false)).toBe('not_checked');
  });
});

it('money comes from cents without rounding', () => {
  expect(lkrFromCents('-123456789012345678')).toBe('LKR -1,234,567,890,123,456.78');
  expect(lkrFromCents('5')).toBe('LKR 0.05');
});

it('shows counts in words and shortens record ids', () => {
  expect(findingCounts({ critical: 2, high: 0, warning: 1, knownGaps: 0 })).toBe('2 critical, 1 warning');
  expect(findingCounts({ critical: 0, high: 0, warning: 0, knownGaps: 0 })).toBe('None');
  expect(shortIds('Product 318a0fef-fd81-42b4-b0bb-766ce12ae4dd: on hand 5')).toBe('Product 318a0fef…: on hand 5');
});

it('the next full check is 01:30 in Colombo', () => {
  expect(nextFullCheck(new Date('2026-12-02T10:00:00Z')).toISOString()).toBe('2026-12-02T20:00:00.000Z');
  expect(nextFullCheck(new Date('2026-12-02T20:00:00Z')).toISOString()).toBe('2026-12-03T20:00:00.000Z');
});

describe('waiver files', () => {
  const file = (over: Record<string, string> = {}) =>
    Object.entries({ 'Applies to': 'CG-A01, GC-001', Reason: 'Known gap', 'Approved by': 'Owner Name, 2026-12-01', Expires: '2026-12-31', ...over })
      .map(([k, v]) => `- **${k}:** ${v}`)
      .join('\n');
  const today = '2026-12-02';
  it('reads the four fields and accepts a valid waiver', () => {
    const w = parseWaiver('CGW-0001', file());
    expect(w).toMatchObject({ id: 'CGW-0001', appliesTo: ['CG-A01', 'GC-001'], expires: '2026-12-31' });
    expect(waiverProblem(w, 'CG-A01', today)).toBeNull();
  });
  it.each([
    ['another check', {}, 'CG-A02'],
    ['expired', { Expires: '2026-12-01' }, 'CG-A01'],
    ['more than 90 days', { Expires: '2027-03-15' }, 'CG-A01'],
    ['no owner', { 'Approved by': '' }, 'CG-A01'],
    ['an approval without a date', { 'Approved by': 'Owner Name' }, 'CG-A01'],
    ['no reason', { Reason: '' }, 'CG-A01'],
    ['an invalid date', { Expires: '2026-02-31' }, 'CG-A01'],
  ])('refuses %s', (_name, over, check) => {
    expect(waiverProblem(parseWaiver('CGW-0001', file(over)), check, today)).toBeTruthy();
  });
});
