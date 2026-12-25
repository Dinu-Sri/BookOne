import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolvePeriodBounds } from '../../../apps/web/src/lib/period-range';
import { addDays, sriLankaMonth, sriLankaToday } from '../../../apps/web/src/lib/sri-lanka-day';

/** Sri Lanka is 5 h 30 min ahead of UTC, so from 00:00 to 05:30 there the UTC day is still the day before (roadmap item 22). */
const HALF_PAST_MIDNIGHT = '2026-03-31T19:00:00Z'; // 00:30 on 1 April 2026 in Sri Lanka: a new month, quarter and financial year.

describe('the day in Sri Lanka', () => {
  afterEach(() => vi.useRealTimers());

  it('changes at midnight in Sri Lanka', () => {
    expect(sriLankaToday(new Date('2026-03-31T18:29:59Z'))).toBe('2026-03-31');
    expect(sriLankaToday(new Date('2026-03-31T18:30:00Z'))).toBe('2026-04-01');
    expect(sriLankaToday(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    expect(sriLankaMonth(new Date('2026-03-31T18:29:59Z'))).toBe('2026-03');
    expect(sriLankaMonth(new Date('2026-03-31T18:30:00Z'))).toBe('2026-04');
  });
  it('counts days over a month, a year and 29 February', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('gives reports the new month and financial year at 00:30 on 1 April', () => {
    vi.useFakeTimers({ now: new Date(HALF_PAST_MIDNIGHT) });
    const range = (token: string) => {
      const b = resolvePeriodBounds(token);
      return [b.from, b.to];
    };
    expect(range('today')).toEqual(['2026-04-01', '2026-04-01']);
    expect(range('yesterday')).toEqual(['2026-03-31', '2026-03-31']);
    expect(range('this_month')).toEqual(['2026-04-01', '2026-04-30']);
    expect(range('last_month')).toEqual(['2026-03-01', '2026-03-31']);
    expect(range('this_fy')).toEqual(['2026-04-01', '2027-03-31']);
    expect(range('last_fy')).toEqual(['2025-04-01', '2026-03-31']);
  });
});

/** The UTC day must not come back: the app takes "today" from sri-lanka-day.ts. */
describe('no code takes today from the UTC clock', () => {
  const root = path.resolve(__dirname, '../../..');
  const files = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
    );
  const BAD = [
    /new Date\(\)\s*\.toISOString\(\)\s*\.(slice\(0, ?(4|7|10)\)|split\('T'\))/,
    /new Date\(Date\.now\(\)[^)]*\)\s*\.toISOString\(\)\s*\.slice\(0, ?(4|7|10)\)/,
    /new Date\(\)\.get(UTC)?(FullYear|Month|Date)\(\)/,
    /\bcurrent_date\b/i,
    /\bnow\(\)::date\b/i,
  ];
  // CoreGuard checks that only allow for time gone by: the UTC day makes them wait up to 5.5 hours longer, never miss a finding.
  const ALLOWED = new Set(['packages/coreguard/src/checks/partners/CG-R10.ts', 'packages/coreguard/src/checks/subledgers/CG-A17.ts']);

  it('in the app and its packages', () => {
    const sources = ['apps/web/src', 'apps/storefront/src', ...readdirSync(path.join(root, 'packages')).map((p) => `packages/${p}/src`)];
    const found = sources
      .flatMap((dir) => { try { return files(dir); } catch { return []; } })
      .filter((file) => !ALLOWED.has(file))
      .flatMap((file) => {
        const text = readFileSync(path.join(root, file), 'utf8');
        return BAD.filter((bad) => bad.test(text)).map((bad) => `${file}: ${bad.exec(text)![0]}`);
      });
    expect(found).toEqual([]);
  });
});
