import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STEPS, addTime, emptyTally, groupOf, mergeMeasured, pathOf, percentile, rollUp, routeMatcher, stepOf, sumTallies, type Measured, type ServerValues } from '../../../apps/web/src/lib/server-measure';
import { CHECK_ORDER, DEFAULT_LIMITS, allSaid, busyDays, daysUntilFull, evaluate, restarts, settle, verdict, type CheckId, type Input, type Minute } from '../../../apps/web/src/lib/server-checks';

// docs/SERVER_MONITORING_DESIGN.md section 9, "Rules and tests that come first".
const tally = (times: number[], failed = 0) => {
  const t = emptyTally();
  times.forEach((ms, i) => addTime(t, ms, i < failed, false));
  return t;
};
const near = (got: number | null, real: number) => expect(Math.abs(got! - real) / real, `${got} for ${real}`).toBeLessThan(0.135);

describe('time steps', () => {
  it('a percentile read back is within 13% of the sorted list', () => {
    // A long tail, as requests have; made by a rule so it is the same in every run.
    const times = Array.from({ length: 1000 }, (_, i) => 20 + ((i * 7919) % 1000) ** 2 / 200);
    const sorted = [...times].sort((a, b) => a - b);
    const t = tally(times);
    for (const p of [0.5, 0.95, 0.99]) near(percentile(t.steps, p), sorted[Math.ceil(p * 1000) - 1]!);
    expect(t.n).toBe(1000);
  });
  it('minutes add up to the same answer as one long list', () => {
    const a = [10, 50, 900];
    const b = [30, 4000];
    expect(sumTallies([tally(a), undefined, tally(b)])).toEqual(tally([...a, ...b]));
  });
  it('knows an empty minute, one request, and times outside the steps', () => {
    expect(percentile(emptyTally().steps, 0.99)).toBeNull();
    near(percentile(tally([700]).steps, 0.5), 700);
    expect(stepOf(0.2)).toBe(0);
    expect(stepOf(60_000)).toBe(STEPS - 1);
    expect(stepOf(900_000)).toBe(STEPS - 1);
    expect(tally([900_000]).max).toBe(900_000);
  });
  it('an hour keeps the average and the highest, and leaves out what was not measured', () => {
    const m = (server: ServerValues): Measured => ({ groups: { page: tally([100]) }, server });
    const h = rollUp([m({ core: 10 }), m({ core: 30, disk: 50 }), m({})]);
    expect(h.groups.page!.n).toBe(3);
    expect([h.avg.core, h.top.core, h.avg.disk, h.avg.ram]).toEqual([20, 30, 50, undefined]);
  });
  it('two web copies in one minute add their requests; the fuller copy counts', () => {
    const m = mergeMeasured([{ groups: { page: tally([10]) }, server: { core: 20 } }, { groups: { page: tally([10, 20]), api: tally([5]) }, server: { core: 70, disk: 3 } }]);
    expect([m.groups.page!.n, m.groups.api!.n, m.server.core, m.server.disk]).toEqual([3, 1, 70, 3]);
  });
});

describe('what a request is', () => {
  const kind = (method: string, url: string, headers: Record<string, string> = {}) => groupOf({ method, url, header: (n) => headers[n] });
  it('sorts pages, saving, API, files, long tasks and our own check', () => {
    expect(kind('GET', '/sales/invoices?q=silva')).toBe('page');
    expect(kind('GET', '/sales', { rsc: '1' })).toBe('page');
    expect(kind('GET', '/sales', { rsc: '1', 'next-router-prefetch': '1' })).toBe('ahead');
    expect(kind('POST', '/sales/invoices/new')).toBe('save');
    expect(kind('GET', '/api/search')).toBe('api');
    expect(kind('GET', '/_next/static/x.js')).toBe('file');
    expect(kind('GET', '/logo.webp')).toBe('file');
    expect(kind('POST', '/api/ai/chat')).toBe('long');
    expect(kind('GET', '/company/backup')).toBe('page');
    expect(kind('GET', '/healthz')).toBeNull();
    expect(kind('GET', '/login', { host: '127.0.0.1:3100', 'user-agent': 'node' })).toBeNull();
    expect(kind('GET', '/login', { host: 'app.bookone.lk', 'user-agent': 'node' })).toBe('page');
  });
});

describe('page patterns', () => {
  const app = path.resolve(__dirname, '../../../apps/web/src/app');
  const walk = (dir: string, at: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name), e.name.startsWith('(') ? at : `${at}/${e.name}`) : /^(page|route)\.tsx?$/.test(e.name) ? [at || '/'] : []);
  const routes = [...new Set(walk(app, ''))];
  const find = routeMatcher(routes);

  it('every page of the app maps to itself', () => {
    expect(routes.length).toBeGreaterThan(200);
    const real = (r: string) => pathOf(r.replace(/\[\[\.\.\.[^\]]+\]\]/, 'x/y').replace(/\[\.\.\.[^\]]+\]/, 'x/y').replace(/\[[^\]]+\]/g, 'q7'));
    expect(routes.filter((r) => find(real(r)) !== r)).toEqual([]);
  });
  it('a fixed page wins over a moving one', () => {
    expect(find('/sales/invoices/new')).toBe('/sales/invoices/new');
    expect(find('/sales/invoices/3f1b')).toBe('/sales/invoices/[id]');
  });
  it('a secret in an address never comes out', () => {
    for (const url of ['/i/s3cr3t-token', '/accept/8f2/s3cr3t-token', '/r/s3cr3t-token', '/x/s3cr3t-token', '/login?token=s3cr3t-token', '/s3cr3t-token']) expect(find(pathOf(url))).not.toContain('s3cr3t');
    expect(find('/x/y/z/no')).toBe('Other');
  });
});

const NOW = 29_700_000;
type Shape = { times?: number[]; failed?: number; server?: ServerValues };
const minutes = (count: number, shape: (ago: number) => Shape): Minute[] =>
  Array.from({ length: count }, (_, i) => {
    const s = shape(count - 1 - i);
    return { at: NOW - (count - 1 - i), version: 'v1', m: { groups: { page: tally(s.times ?? [], s.failed ?? 0) }, server: { core: 10, wait: 5, conn: 1, connMax: 10, connWait: 0, db: 2, cpu: 10, mem: 500, memMax: 2500, ram: 40, disk: 30, ...s.server } } };
  });
const many = (ms: number, n = 40) => Array<number>(n).fill(ms);
const input = (rows: Minute[], more: Partial<Input> = {}): Input => ({ now: NOW, minutes: rows, boots: [], usualRps: null, hours: [], limits: DEFAULT_LIMITS, ...more });
const state = (i: Input, id: CheckId) => evaluate(i).find((c) => c.id === id)!;
const day = (shape: (ago: number) => Shape) => minutes(1440, shape);

describe('states', () => {
  it('a limit counts only after it lasted, and Good comes back after 10 calm minutes', () => {
    const l = { watch: 60, act: 80, lasts: 10 };
    const s = (...parts: [number, number | null][]) => settle(parts.flatMap(([n, v]) => Array<number | null>(n).fill(v)), l);
    expect(s([9, 90])).toBe('good');
    expect(s([10, 90])).toBe('act');
    expect(s([10, 70])).toBe('watch');
    expect(s([10, 90], [9, 10])).toBe('act');
    expect(s([10, 90], [10, 10])).toBe('good');
    expect(s([10, 90], [10, 70])).toBe('watch');
    expect(s([10, 90], [30, null])).toBe('act');
    expect(s([5, null])).toBe('unknown');
  });
  it('a value that goes up and down around the limit is one warning, not many', () => {
    const l = { watch: 60, act: 80, lasts: 10 };
    const values = [...Array<number>(12).fill(70), ...Array.from({ length: 200 }, (_, i) => (i % 5 ? 65 : 55))];
    expect(new Set(values.map((_, i) => settle(values.slice(0, i + 1), l)).slice(10))).toEqual(new Set(['watch']));
  });
  it('too few requests: says so and stays silent', () => {
    const c = state(input(day((ago) => ({ times: ago % 60 ? [] : [30_000] }))), 'p99');
    expect([c.state, c.now, c.todo]).toEqual(['unknown', 'Not enough data', 'Nothing to do.']);
  });
  it('typical time: more people, or more work for each', () => {
    const slow = day(() => ({ times: many(700) }));
    expect(state(input(slow, { usualRps: 0.1 }), 'p50').means).toMatch(/reaching its limit/);
    expect(state(input(slow, { usualRps: 0.7 }), 'p50').means).toMatch(/not more people/);
    expect(state(input(day(() => ({ times: many(100) }))), 'p50').state).toBe('good');
  });
  it('slowest 1%: do not scale while the typical time is good', () => {
    const c = state(input(day(() => ({ times: [...many(100), 6000, 6000] }))), 'p99');
    expect([c.state, c.todo]).toEqual(['act', expect.stringMatching(/^Do not scale/)]);
    expect(state(input(day(() => ({ times: many(6000) }))), 'p99').means).toBe('Everything is slow.');
  });
  it('failed: needs five, and names the page when it is one', () => {
    expect(state(input(day((ago) => ({ times: many(50), failed: ago === 0 ? 4 : 0 }))), 'failed').state).toBe('good');
    const rows = day((ago) => ({ times: many(50), failed: ago < 5 ? 2 : 0 }));
    expect(state(input(rows, { failedOnOne: { route: '/reports', share: 0.9 } }), 'failed')).toMatchObject({ state: 'act', means: expect.stringContaining('/reports') });
    expect(state(input(rows, { failedOnOne: { route: '/reports', share: 0.3 } }), 'failed').means).toMatch(/database does not answer/);
  });
  it('requests never warn, however many', () => {
    const c = state(input(day(() => ({ times: many(20, 600) })), { usualRps: 1 }), 'rps');
    expect([c.state, c.means]).toEqual(['good', expect.stringMatching(/More than usual/)]);
  });
  it('the core: a second copy while the server has room, a bigger server when it has not', () => {
    const at = (core: number, cpu: number) => state(input(day(() => ({ server: { core, cpu } }))), 'core');
    expect(at(65, 20)).toMatchObject({ state: 'watch', todo: expect.stringMatching(/Plan a second/) });
    expect(at(95, 25)).toMatchObject({ state: 'act', todo: expect.stringMatching(/Add a second web copy on this server/) });
    expect(at(95, 90).todo).toMatch(/bigger server first/);
  });
  it('waiting, connections, database, processors: each says which of its two causes it is', () => {
    const get = (id: CheckId, server: ServerValues) => state(input(day(() => ({ server }))), id);
    expect(get('wait', { wait: 600, core: 20 }).means).toMatch(/One heavy task/);
    expect(get('wait', { wait: 600, core: 90 }).means).toMatch(/Too much work/);
    expect(get('conn', { conn: 10 }).todo).toMatch(/^Raise the number/);
    expect(get('conn', { conn: 10, db: 300 }).means).toMatch(/Slow queries/);
    expect(get('conn', { conn: 2, connWait: 900 }).state).toBe('act');
    expect(get('cpu', { cpu: 95, core: 90 }).means).toBe('Real growth.');
    expect(get('cpu', { cpu: 95, core: 5 }).means).toMatch(/Something else/);
    expect(get('db', { db: 300 }).state).toBe('act');
  });
  it('memory: BookOne or the server, a leak or a busy moment', () => {
    const rows = day(() => ({ server: { mem: 2400 } }));
    expect(state(input(rows), 'memory').means).toMatch(/A few large tasks/);
    const hours = Array.from({ length: 72 }, (_, i) => ({ hour: Math.floor(NOW / 60) - 71 + i, m: { groups: {}, avg: { mem: 800 + i * 20 }, top: {} } }));
    expect(state(input(rows, { hours }), 'memory').means).toMatch(/memory leak/);
    expect(state(input(day(() => ({ server: { ram: 95 } }))), 'memory').todo).toMatch(/more memory/);
  });
  it('disk: books or old images, and the days until it is full', () => {
    const hours = Array.from({ length: 14 * 24 }, (_, i) => ({ hour: Math.floor(NOW / 60) - 14 * 24 + 1 + i, m: { groups: {}, avg: { diskFreeMb: 50_000 - i * 100, dbMb: 1000 }, top: {} } }));
    expect(daysUntilFull(hours)).toBe(Math.floor((50_000 - 335 * 100) / 2400));
    expect(state(input(day(() => ({ server: { disk: 90, dbMb: 2000 } })), { hours }), 'disk')).toMatchObject({ state: 'act', todo: expect.stringMatching(/Never delete database files/) });
    expect(state(input(day(() => ({ server: { disk: 90, dbMb: 1000 } })), { hours }), 'disk').todo).toMatch(/Never remove volumes/);
  });
  it('a restart with a new version is no restart', () => {
    const boots = [{ startedAt: NOW - 900, version: 'v1' }, { startedAt: NOW - 50, version: 'v2' }];
    expect(restarts(boots, NOW)).toEqual({ day: 0, hour: 0 });
    expect(restarts([...boots, { startedAt: NOW - 20, version: 'v2' }], NOW)).toEqual({ day: 1, hour: 1 });
  });
  it('a value that cannot be read is "Not measured", never 0', () => {
    const rows = day(() => ({})).map((r) => ({ ...r, m: { ...r.m, server: {} } }));
    expect(state(input(rows), 'disk')).toMatchObject({ state: 'unknown', now: 'Not measured' });
  });
  it('every check has its texts for every state', () => {
    for (const id of CHECK_ORDER) for (const row of allSaid(id)) expect(row.means.length > 5 && row.todo.length > 5, `${id} ${row.state}`).toBe(true);
  });
});

describe('do I need to scale?', () => {
  const answer = (i: Input) => verdict(i, evaluate(i));
  const old = [{ hour: Math.floor(NOW / 60) - 30, m: { groups: {}, avg: {}, top: {} } }];
  const week = (core: number, days: number) =>
    Array.from({ length: 7 * 24 }, (_, i) => ({ hour: Math.floor(NOW / 60) - 7 * 24 + 1 + i, m: { groups: {}, avg: { core: i % 24 === 9 && i < days * 24 ? core : 10 }, top: {} } }));

  it('good: names the busiest part', () => {
    expect(answer(input(day(() => ({ times: many(80), server: { conn: 6 } })), { hours: old }))).toMatchObject({ word: 'Good', text: expect.stringContaining('database connections in use, is at 60%') });
  });
  it('slow pages on an empty server: a bigger one will not help', () => {
    expect(answer(input(day(() => ({ times: many(2500) })), { hours: old }))).toMatchObject({ word: 'Fix first', text: expect.stringMatching(/^A bigger server will not help/) });
  });
  it('failures come before everything but a full server', () => {
    expect(answer(input(day(() => ({ times: many(2500), failed: 5 })), { hours: old })).text).toMatch(/^Requests fail/);
  });
  it('full and slow: scale now, and says what', () => {
    expect(answer(input(day(() => ({ times: many(2500), server: { core: 95, wait: 800 } })), { hours: old }))).toMatchObject({ word: 'Scale now', text: expect.stringContaining('second web copy') });
  });
  it('full but fast, or often busy: plan', () => {
    expect(answer(input(day(() => ({ times: many(50), server: { core: 95 } })), { hours: old })).word).toBe('Plan to scale');
    expect(busyDays({ hours: week(70, 3), limits: DEFAULT_LIMITS, now: NOW }, 'core')).toBe(3);
    expect(answer(input(day(() => ({ times: many(50) })), { hours: week(70, 3) })).word).toBe('Plan to scale');
    expect(answer(input(day(() => ({ times: many(50) })), { hours: week(70, 2) })).word).toBe('Good');
  });
  it('without measurements or a day of history it does not promise anything', () => {
    expect(answer(input([])).word).toBe('Not measured');
    expect(answer(input(minutes(60, () => ({ times: many(50) }))))).toMatchObject({ word: 'Not measured', text: expect.stringMatching(/^Measuring since/) });
    expect(answer({ ...input(day(() => ({}))), now: NOW + 9 }).text).toMatch(/No measurement for 9 minutes/);
  });
});
