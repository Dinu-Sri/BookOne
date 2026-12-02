/** Schedule, configuration and source rules. No database needed. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, loadIdentity } from '../src/config';
import { SCHEDULE, currentSlot } from '../src/jobs/scheduler';
import { selectChecks } from '../src/jobs/sentinel-tenant';

const entry = (name: string) => SCHEDULE.find((e) => e.name === name)!;
const env = {
  COREGUARD_DATABASE_URL: 'postgres://coreguard_monitor:x@postgres/bookone',
  COREGUARD_WRITER_DATABASE_URL: 'postgres://coreguard_monitor_rw:x@postgres/bookone',
};

describe('schedule (Asia/Colombo)', () => {
  it('the full sweep belongs to 01:30 Colombo, which is 20:00 UTC the day before', () => {
    expect(currentSlot(entry('full'), new Date('2026-12-01T19:59:00Z'))).toBe('full:2026-12-01T01:30');
    expect(currentSlot(entry('full'), new Date('2026-12-01T20:00:00Z'))).toBe('full:2026-12-02T01:30');
  });
  it('the digest belongs to 08:00 Colombo and retention to Sunday', () => {
    expect(currentSlot(entry('digest'), new Date('2026-12-02T02:30:00Z'))).toBe('digest:2026-12-02T08:00');
    expect(currentSlot(entry('retention'), new Date('2026-12-02T12:00:00Z'))).toBe('retention:2026-11-29T03:30');
  });
  it('short intervals change slot on the boundary', () => {
    expect(currentSlot(entry('incremental'), new Date('2026-12-02T10:14:59Z'))).toBe('incremental:2026-12-02T15:30');
    expect(currentSlot(entry('incremental'), new Date('2026-12-02T10:15:00Z'))).toBe('incremental:2026-12-02T15:45');
  });
});

describe('configuration', () => {
  it('needs both monitor URLs and refuses a lab login that is a monitor login', () => {
    expect(() => loadConfig({})).toThrow(/COREGUARD_DATABASE_URL is not set/);
    expect(() => loadConfig({ ...env, COREGUARD_LAB_DATABASE_URL: 'postgres://coreguard_monitor_rw:y@postgres/lab' })).toThrow(/same login/);
    expect(loadConfig(env)).toMatchObject({ labUrl: null, labEnabled: false, concurrency: 2, workerId: 'coreguard', notifyEmails: [] });
  });
  it('reads this build from VERSION and the ruleset lock', () => {
    expect(loadIdentity({ BUILD_SHA: 'abc' })).toMatchObject({ productSha: 'abc', productVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/), rulesetHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  it('incremental runs use only the incremental company checks', () => {
    expect(selectChecks('incremental').every((c) => c.cadence === 'incremental' && c.scope === 'tenant')).toBe(true);
    expect(selectChecks(['CG-S03']).map((c) => c.id)).toEqual(['CG-S03']);
  });
});

it('findings are written only through coreguard.record_check_result() and the housekeeping functions', () => {
  const dir = path.join(__dirname, '../src');
  const offenders = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .filter((f) => /(insert\s+into|update|delete\s+from)\s+coreguard\.(findings|check_results|bypass_log)/i.test(readFileSync(path.join(dir, f), 'utf8')));
  expect(offenders).toEqual([]);
});
