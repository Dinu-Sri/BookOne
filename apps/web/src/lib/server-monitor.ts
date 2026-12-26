import 'server-only';
import { randomUUID } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import { existsSync, readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { platformSql, takePoolUse } from '@bookone/db';
import { bookoneVersionLabel } from '@/lib/build-id';
import { lookForWarnings } from '@/lib/server-status';
import { addTime, emptyTally, groupOf, lastWhere, mergeMeasured, pathOf, rollUp, routeMatcher, type Group, type Measured, type ServerValues, type Tally } from '@/lib/server-measure';

/**
 * Measures the web app (docs/SERVER_MONITORING_DESIGN.md section 5, migration 122): counts every request from Node's own events,
 * reads the server once a minute and writes both as one batch. Started once by instrumentation.ts. No request waits for it, and
 * no fault in here may reach a request: everything is caught, and with a stopped database ten minutes are kept, then dropped.
 */
const sqlp = () => platformSql();
const MINUTE = 60_000;
const KEEP = 10;
type RouteTally = Tally & { route: string; kind: Group };
type Batch = { minute: number; measured: Measured; routes: RouteTally[] };
type Running = { boot: string; startedAt: number; groups: Partial<Record<Group, Tally>>; routes: Map<string, RouteTally>; waiting: Batch[]; cleanedAt: number; dbMb?: number; dbMbAt: number; logged: number };

const g = globalThis as { __bookoneMonitor?: Running };

export function monitorOn(): boolean {
  return process.env.SERVER_MONITOR?.trim().toLowerCase() !== 'off' && process.env.NEXT_PHASE !== 'phase-production-build';
}

/** The page patterns Next.js wrote at build time. In development there is no list yet, and every page is "Other". */
function patterns(): string[] {
  for (const dir of [process.cwd(), path.join(process.cwd(), 'apps/web')]) {
    const file = path.join(dir, '.next/app-path-routes-manifest.json');
    if (existsSync(file)) return Object.values(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>);
  }
  return [];
}

export function count(run: Pick<Running, 'groups' | 'routes'>, match: (path: string) => string, request: { method: string; url: string; header: (n: string) => string | undefined }, status: number, ended: boolean, ms: number): void {
  const group = groupOf(request);
  if (!group) return;
  const failed = ended && status >= 500;
  addTime((run.groups[group] ??= emptyTally()), ms, failed, !ended);
  if (group === 'file' || group === 'ahead') return;
  const route = match(pathOf(request.url)).slice(0, 200);
  const key = `${group} ${route}`;
  let row = run.routes.get(key);
  if (!row) run.routes.set(key, (row = { ...emptyTally(), route, kind: group }));
  addTime(row, ms, failed, !ended);
}

export function startServerMonitor(): void {
  if (g.__bookoneMonitor) return;
  const run: Running = { boot: randomUUID(), startedAt: Date.now(), groups: {}, routes: new Map(), waiting: [], cleanedAt: 0, dbMbAt: 0, logged: 0 };
  g.__bookoneMonitor = run;
  if (!monitorOn()) {
    if (process.env.NEXT_PHASE !== 'phase-production-build') void sqlp()`UPDATE server_monitor_state SET measuring = false WHERE id = 1 AND measuring`.catch(() => undefined);
    return;
  }
  const match = routeMatcher(patterns());
  subscribe('http.server.request.start', (message) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    const start = performance.now();
    response.once('close', () => {
      try {
        const header = (n: string) => {
          const v = request.headers[n];
          return Array.isArray(v) ? v[0] : v;
        };
        count(run, match, { method: request.method ?? 'GET', url: request.url ?? '/', header }, response.statusCode, response.writableFinished, performance.now() - start);
      } catch {
        // Measuring never disturbs a request.
      }
    });
  });

  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let cpu = process.cpuUsage();
  let cpus = cpuTimes();
  let at = performance.now();

  const tick = async () => {
    const minute = Math.floor(Date.now() / MINUTE) - 1;
    const groups = run.groups;
    const routes = [...run.routes.values()];
    run.groups = {};
    run.routes = new Map();
    const pool = takePoolUse();
    const spent = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    const passed = performance.now() - at;
    at = performance.now();
    const nowCpus = cpuTimes();
    const all = nowCpus.all - cpus.all;
    const server: ServerValues = {
      core: round((spent.user + spent.system) / 10 / passed),
      wait: Math.max(0, Math.round(delay.percentile(99) / 1e6 - 20)),
      cpu: all > 0 ? round((100 * (nowCpus.busy - cpus.busy)) / all) : undefined,
      ram: round((100 * (os.totalmem() - os.freemem())) / os.totalmem()),
      conn: pool.top,
      connMax: pool.max,
      connWait: pool.waitMs,
      ...memory(),
      ...(await disk()),
      ...(await database(run)),
    };
    cpus = nowCpus;
    delay.reset();
    run.waiting.push({ minute, measured: { groups, server: clean(server) }, routes });
    run.waiting.splice(0, Math.max(0, run.waiting.length - KEEP));
    await flush(run);
  };
  // At the start of each minute, so that every web copy speaks of the same minutes.
  const next = () => {
    const timer = setTimeout(() => {
      void tick()
        .catch((error) => complain(run, error))
        .finally(next);
    }, MINUTE - (Date.now() % MINUTE) + 200);
    timer.unref?.();
  };
  next();
  void sqlp()`UPDATE server_monitor_state SET measuring = true WHERE id = 1 AND NOT measuring`.catch(() => undefined);
}

function complain(run: Running, error: unknown): void {
  if (Date.now() - run.logged < 3_600_000) return;
  run.logged = Date.now();
  console.warn('[server-monitor]', error instanceof Error ? error.message : error);
}

const round = (v: number) => Math.round(v * 100) / 100;
/** Without what could not be read: a missing value is shown as "Not measured", never as 0. */
const clean = (v: ServerValues): ServerValues => Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number' && Number.isFinite(x)));

function cpuTimes(): { all: number; busy: number } {
  let all = 0;
  let idle = 0;
  for (const c of os.cpus()) {
    for (const v of Object.values(c.times)) all += v;
    idle += c.times.idle;
  }
  return { all, busy: all - idle };
}

/** The container's own memory without the file cache, which the system gives back when it needs to. */
function memory(): Pick<ServerValues, 'mem' | 'memMax'> {
  const mb = (v: number) => Math.round(v / 1024 / 1024);
  const limit = process.constrainedMemory?.() ?? 0;
  const memMax = limit > 0 && limit < os.totalmem() ? mb(limit) : undefined;
  try {
    const used = Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8'));
    const cache = Number(/^inactive_file (\d+)$/m.exec(readFileSync('/sys/fs/cgroup/memory.stat', 'utf8'))?.[1] ?? 0);
    return { mem: mb(used - cache), memMax };
  } catch {
    return { mem: mb(process.memoryUsage().rss), memMax };
  }
}

async function disk(): Promise<Pick<ServerValues, 'disk' | 'diskFreeMb'>> {
  try {
    const s = await statfs(process.cwd());
    const used = s.blocks - s.bfree;
    // As `df` counts it: what is kept for the system is not free for us.
    return { disk: round((100 * used) / (used + s.bavail)), diskFreeMb: Math.round((s.bavail * s.bsize) / 1024 / 1024) };
  } catch {
    return {};
  }
}

async function database(run: Running): Promise<Pick<ServerValues, 'db' | 'dbMb'>> {
  try {
    await sqlp()`SELECT 1`; // Opens the connection when it was closed, so that is not measured.
    const start = performance.now();
    await sqlp()`SELECT 1`;
    const db = round(performance.now() - start);
    if (Date.now() - run.dbMbAt > 10 * MINUTE) {
      const [r] = await sqlp()`SELECT pg_database_size(current_database()) / 1048576 AS mb`;
      run.dbMb = Number(r!.mb);
      run.dbMbAt = Date.now();
    }
    return { db, dbMb: run.dbMb };
  } catch {
    return {};
  }
}

const iso = (minute: number) => new Date(minute * MINUTE).toISOString();
/** Counts without the empty steps at the end: most requests are fast, so this is a third of the size. */
const trim = (steps: readonly number[]) => steps.slice(0, lastWhere(steps, (n) => n > 0) + 1);
/** As text: once Drizzle uses this connection, postgres.js no longer turns an object into JSON by itself. */
const json = (v: unknown) => JSON.stringify(v);
const small = (t: Tally): Tally => ({ ...t, steps: trim(t.steps) });

/** Writes what waits, oldest first, then does the hourly and daily work and looks for warnings. */
async function flush(run: Running): Promise<void> {
  while (run.waiting.length) {
    await writeMinute(run.waiting[0]!, { boot: run.boot, startedAt: run.startedAt, version: bookoneVersionLabel() });
    run.waiting.shift();
  }
  await rollUpHours();
  await lookForWarnings(run.startedAt);
  if (Date.now() - run.cleanedAt > 24 * 60 * MINUTE) {
    run.cleanedAt = Date.now();
    await cleanUp();
  }
}

export async function writeMinute(batch: Batch, who: { boot: string; startedAt: number; version: string }): Promise<void> {
  const groups = Object.fromEntries(Object.entries(batch.measured.groups).map(([k, t]) => [k, small(t)]));
  const hour = iso(Math.floor(batch.minute / 60) * 60);
  await sqlp().begin(async (tx) => {
    const added = await tx`
      INSERT INTO server_minutes (minute, boot, started_at, version, measured)
      VALUES (${iso(batch.minute)}, ${who.boot}, ${new Date(who.startedAt).toISOString()}, ${who.version.slice(0, 60)}, ${json({ groups, server: batch.measured.server })}::text::jsonb)
      ON CONFLICT (minute, boot) DO NOTHING RETURNING minute`;
    if (!added.length) return;
    // A minute that came late, after its hour was added up: that hour is added up again.
    await tx`DELETE FROM server_hours WHERE hour = ${hour}`;
    const rows = batch.routes.map((r) => ({ route: r.route, kind: r.kind, n: r.n, failed: r.failed, ms: r.ms, max: r.max, steps: trim(r.steps) }));
    if (rows.length) {
      // Always in the same order, so two web copies cannot wait for each other.
      rows.sort((a, b) => (`${a.route} ${a.kind}` < `${b.route} ${b.kind}` ? -1 : 1));
      await tx`
        INSERT INTO server_route_hours AS h (hour, route, kind, requests, failed, total_ms, max_ms, steps)
        SELECT ${hour}, r->>'route', r->>'kind', (r->>'n')::int, (r->>'failed')::int, (r->>'ms')::bigint, (r->>'max')::int,
               ARRAY(SELECT v::int FROM jsonb_array_elements_text(r->'steps') WITH ORDINALITY AS s(v, n) ORDER BY n)
          FROM jsonb_array_elements(${json(rows)}::text::jsonb) WITH ORDINALITY AS x(r, i) ORDER BY i
        ON CONFLICT (hour, route, kind) DO UPDATE SET requests = h.requests + excluded.requests, failed = h.failed + excluded.failed,
               total_ms = h.total_ms + excluded.total_ms, max_ms = greatest(h.max_ms, excluded.max_ms), steps = server_add_steps(h.steps, excluded.steps)`;
    }
  });
}

/** Adds up every ended hour that is not added up yet. Done twice it gives the same row. */
export async function rollUpHours(): Promise<void> {
  const q = sqlp();
  const hours = await q`
    SELECT DISTINCT date_trunc('hour', m.minute) AS hour FROM server_minutes m
     WHERE m.minute < date_trunc('hour', now()) AND NOT EXISTS (SELECT 1 FROM server_hours h WHERE h.hour = date_trunc('hour', m.minute))
     ORDER BY 1 LIMIT 24`;
  for (const { hour } of hours) {
    const at = new Date(hour as string | Date).toISOString();
    const rows = await q`SELECT minute, version, measured FROM server_minutes WHERE minute >= ${at} AND minute < ${at}::timestamptz + interval '1 hour' ORDER BY minute`;
    const byMinute = new Map<string, Measured[]>();
    for (const r of rows) {
      const key = String(new Date(r.minute as string | Date).getTime());
      byMinute.set(key, [...(byMinute.get(key) ?? []), r.measured as Measured]);
    }
    const sum = rollUp([...byMinute.values()].map(mergeMeasured));
    const groups = Object.fromEntries(Object.entries(sum.groups).map(([k, t]) => [k, small(t)]));
    await q`
      INSERT INTO server_hours (hour, minutes, versions, measured)
      VALUES (${at}, ${byMinute.size}, ${[...new Set(rows.map((r) => String(r.version)))]}, ${json({ ...sum, groups })}::text::jsonb)
      ON CONFLICT (hour) DO UPDATE SET minutes = excluded.minutes, versions = excluded.versions, measured = excluded.measured`;
  }
}

/** Old rows go in small batches, so nothing else waits. */
export async function cleanUp(): Promise<void> {
  const q = sqlp();
  for (const [table, column, keep] of [['server_minutes', 'minute', '14 days'], ['server_route_hours', 'hour', '90 days'], ['server_hours', 'hour', '13 months']] as const) {
    for (let i = 0; i < 100; i += 1) {
      const gone = await q`DELETE FROM ${q(table)} WHERE ctid IN (SELECT ctid FROM ${q(table)} WHERE ${q(column)} < now() - ${keep}::interval LIMIT 1000)`;
      if (gone.count < 1000) break;
    }
  }
}
