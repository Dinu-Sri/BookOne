import 'server-only';
import { platformSql } from '@bookone/db';
import { platformAdminEmails } from '@bookone/auth';
import { bookoneVersionLabel } from '@/lib/build-id';
import { queueEmail, startNotifyBackground } from '@/lib/notify';
import { ADJUSTABLE, CHECK_NAME, CHECK_ORDER, DEFAULT_LIMITS, UNIT, evaluate, shown, verdict, type CheckId, type CheckResult, type Input, type Limits, type Minute, type Verdict } from '@/lib/server-checks';
import { mergeMeasured, percentile, sumTallies, timed, type Group, type HourMeasured, type Measured, type ServerValues, type Tally } from '@/lib/server-measure';

/**
 * Control Room → Server: what was measured, the state of each check, warnings and their emails, and the limits
 * (docs/SERVER_MONITORING_DESIGN.md, migration 122). Platform tables of no company. The page and its actions are for super admins.
 */
const sqlp = () => platformSql();
const MINUTE = 60_000;
const DAY = 1440;
const minuteOf = (v: unknown) => Math.round(new Date(v as string | Date).getTime() / MINUTE);
const isoOf = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

// ---------- Limits ----------

export type LimitRow = { id: CheckId; name: string; unit: string; watch: number; act: number; lasts: number; changed: boolean; standard: { watch: number; act: number; lasts: number } };

export async function readLimits(): Promise<Limits> {
  const rows = await sqlp()`SELECT check_id, watch, act, lasts FROM server_check_settings`;
  const out: Limits = structuredClone(DEFAULT_LIMITS);
  for (const r of rows) if (ADJUSTABLE.includes(r.check_id as CheckId)) out[r.check_id as CheckId] = { watch: Number(r.watch), act: Number(r.act), lasts: Number(r.lasts) };
  return out;
}

export async function saveLimit(id: string, v: { watch: number; act: number; lasts: number } | null, by: string): Promise<string> {
  if (!ADJUSTABLE.includes(id as CheckId)) throw new Error('Choose a check.');
  const check = id as CheckId;
  if (!v) {
    await sqlp()`DELETE FROM server_check_settings WHERE check_id = ${check}`;
    return `${CHECK_NAME[check]}: back to the usual limits`;
  }
  const top = UNIT[check] === '%' ? 100 : 60_000;
  if (![v.watch, v.act].every((x) => Number.isFinite(x) && x > 0 && x <= top)) throw new Error(`Enter limits between 1 and ${top}.`);
  if (v.act <= v.watch) throw new Error('"Act now" must be above "Watch".');
  if (!Number.isInteger(v.lasts) || v.lasts < 1 || v.lasts > 120) throw new Error('Minutes: enter a whole number from 1 to 120.');
  await sqlp()`
    INSERT INTO server_check_settings (check_id, watch, act, lasts, updated_by) VALUES (${check}, ${v.watch}, ${v.act}, ${v.lasts}, ${by})
    ON CONFLICT (check_id) DO UPDATE SET watch = excluded.watch, act = excluded.act, lasts = excluded.lasts, updated_at = now(), updated_by = excluded.updated_by`;
  return `${CHECK_NAME[check]}: watch above ${shown(check, v.watch)}, act above ${shown(check, v.act)}, after ${v.lasts} minutes`;
}

/** Who gets the emails: the addresses of Settings, else PLATFORM_ADMIN_EMAIL. */
export async function warningEmails(): Promise<{ to: string[]; own: string[] }> {
  const [r] = await sqlp()`SELECT emails FROM server_monitor_state WHERE id = 1`;
  const own = ((r?.emails as string[] | undefined) ?? []).filter(Boolean);
  return { to: own.length ? own : platformAdminEmails(), own };
}

export async function saveWarningEmails(text: string): Promise<string[]> {
  const list = [...new Set(text.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (list.length > 10) throw new Error('Enter at most 10 addresses.');
  const bad = list.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if (bad) throw new Error(`"${bad}" is not an email address.`);
  await sqlp()`UPDATE server_monitor_state SET emails = ${list} WHERE id = 1`;
  return list;
}

export async function sendTestEmail(): Promise<string[]> {
  const { to } = await warningEmails();
  if (!to.length) throw new Error('Enter an email address and save it first.');
  for (const x of to) await queueEmail({ to: x, template: 'server_warning', subject: 'BookOne server: test email', body: 'Warnings about the BookOne server come to this address.\n\nThis is only a test. Nothing is wrong.' });
  return to;
}

// ---------- What was measured ----------

async function readMinutes(now: number, back: number): Promise<Minute[]> {
  const rows = await sqlp()`
    SELECT minute, version, measured FROM server_minutes WHERE minute > ${new Date((now - back) * MINUTE).toISOString()} AND minute <= ${new Date(now * MINUTE).toISOString()} ORDER BY minute, boot`;
  const out: Minute[] = [];
  for (const r of rows) {
    const at = minuteOf(r.minute);
    const last = out[out.length - 1];
    if (last?.at === at) last.m = mergeMeasured([last.m, r.measured as Measured]);
    else out.push({ at, version: String(r.version), m: r.measured as Measured });
  }
  return out;
}

export async function readInput(now = Math.floor(Date.now() / MINUTE)): Promise<Input> {
  const q = sqlp();
  const at = new Date(now * MINUTE).toISOString();
  const [minutes, limits, boots, hours, usual, failures] = await Promise.all([
    readMinutes(now, DAY),
    readLimits(),
    q`SELECT DISTINCT boot, started_at, version FROM server_minutes WHERE minute > ${at}::timestamptz - interval '3 days' AND minute <= ${at}`,
    q`SELECT hour, measured->'avg' AS avg, measured->'top' AS top FROM server_hours WHERE hour > ${at}::timestamptz - interval '14 days' AND hour <= ${at} ORDER BY hour`,
    // The same weekday and hour of the four weeks before.
    q`SELECT minutes, measured->'groups' AS groups FROM server_hours
       WHERE hour IN (SELECT date_trunc('hour', ${at}::timestamptz) - n * interval '7 days' FROM generate_series(1, 4) AS n)`,
    q`SELECT route, sum(failed)::int AS failed FROM server_route_hours
       WHERE hour >= date_trunc('hour', ${at}::timestamptz - interval '1 hour') AND hour <= ${at} AND kind <> 'long' AND failed > 0 GROUP BY route ORDER BY 2 DESC`,
  ]);
  const requests = usual.map((r) => timed({ groups: r.groups as Measured['groups'], server: {} }).n / (60 * Math.max(1, Number(r.minutes))));
  const failed = failures.reduce((a, r) => a + Number(r.failed), 0);
  return {
    now,
    minutes,
    boots: boots.map((b) => ({ startedAt: minuteOf(b.started_at), version: String(b.version) })),
    usualRps: requests.length ? requests.reduce((a, b) => a + b, 0) / requests.length : null,
    hours: hours.map((h) => ({ hour: Math.round(minuteOf(h.hour) / 60), m: { groups: {}, avg: (h.avg ?? {}) as ServerValues, top: (h.top ?? {}) as ServerValues } })),
    limits,
    failedOnOne: failed ? { route: String(failures[0]!.route), share: Number(failures[0]!.failed) / failed } : null,
  };
}

// ---------- Warnings and their emails ----------

/** What most likely causes the others comes first in an email. */
const CAUSE: readonly CheckId[] = ['failed', 'disk', 'memory', 'db', 'conn', 'core', 'cpu', 'wait', 'p50', 'p99', 'restarts'];
/** Nothing is sent in the first minutes after a start, and a new "act now" waits as long, so several checks make one email. */
const QUIET = 5;

const link = () => {
  const base = (process.env.BETTER_AUTH_URL ?? process.env.APP_URL ?? '').replace(/\/+$/, '');
  return base ? `${base}/control-room/server` : 'Control Room → Server';
};

/** Opens and ends warnings by the states of the checks, and sends what is due. With two web copies only one does it each time. */
export async function lookForWarnings(startedAt: number, now = Math.floor(Date.now() / MINUTE)): Promise<void> {
  const checks = evaluate(await readInput(now));
  const at = new Date(now * MINUTE).toISOString();
  const mails: { subject: string; body: string; key: string }[] = [];
  await sqlp().begin(async (tx) => {
    const [mine] = await tx`SELECT pg_try_advisory_xact_lock(hashtext('bookone.server_warnings')) AS ok`;
    if (!mine!.ok) return;
    const open = new Map((await tx`SELECT * FROM server_warnings WHERE ended_at IS NULL FOR UPDATE`).map((r) => [String(r.check_id), r]));
    const act: { id: string; c: CheckResult; since: number }[] = [];
    const over: { id: string; name: string }[] = [];
    // Check 13 is CoreGuard's: a web app that does not measure cannot tell anybody.
    for (const c of checks.filter((x) => x.id !== 'arrives' && x.id !== 'rps')) {
      const w = open.get(c.id);
      const bad = c.state === 'watch' || c.state === 'act';
      if (!w) {
        if (!bad) continue;
        await tx`INSERT INTO server_warnings (check_id, state, started_at, act_at, peak, version)
                 VALUES (${c.id}, ${c.state}, ${at}, ${c.state === 'act' ? at : null}, ${c.value}, ${bookoneVersionLabel()})`;
        continue;
      }
      if (c.state === 'good') {
        await tx`UPDATE server_warnings SET ended_at = ${at}, over_emailed_at = CASE WHEN emailed_at IS NULL THEN NULL ELSE ${at}::timestamptz END WHERE id = ${w.id}`;
        if (w.emailed_at) over.push({ id: String(w.id), name: c.name });
        continue;
      }
      if (!bad) continue;
      await tx`UPDATE server_warnings SET state = ${c.state}, act_at = CASE WHEN ${c.state} = 'act' THEN coalesce(act_at, ${at}::timestamptz) ELSE NULL END,
                      peak = greatest(peak, ${c.value}) WHERE id = ${w.id}`;
      if (c.state !== 'act') continue;
      if (!w.emailed_at) act.push({ id: String(w.id), c, since: w.act_at ? minuteOf(w.act_at) : now });
      else if (now - minuteOf(w.repeated_at ?? w.emailed_at) >= DAY) {
        await tx`UPDATE server_warnings SET repeated_at = ${at} WHERE id = ${w.id}`;
        mails.push({ subject: `BookOne server: still act now, ${c.name}`, body: words([c]), key: `server:${String(w.id)}:again:${Math.floor(now / DAY)}` });
      }
    }
    if (now - startedAt / MINUTE >= QUIET && act.some((x) => now - x.since >= QUIET)) {
      act.sort((a, b) => CAUSE.indexOf(a.c.id) - CAUSE.indexOf(b.c.id));
      await tx`UPDATE server_warnings SET emailed_at = ${at} WHERE id = ANY (${act.map((x) => x.id)}::uuid[])`;
      mails.push({ subject: `BookOne server: act now, ${act.map((x) => x.c.name).join(', ')}`, body: words(act.map((x) => x.c)), key: `server:${act[0]!.id}:act` });
    }
    if (over.length) mails.push({ subject: `BookOne server: over, ${over.map((x) => x.name).join(', ')}`, body: `${over.map((x) => `${x.name}: good again.`).join('\n')}\n\n${link()}`, key: `server:${over[0]!.id}:over` });
  });
  if (!mails.length) return;
  const { to } = await warningEmails();
  for (const m of mails) for (const x of to) await queueEmail({ to: x, template: 'server_warning', subject: m.subject, body: m.body, dedupeKey: `${m.key}:${x}`.slice(0, 200) });
  // Emails are sent by a job that the first page load starts; after a restart at night nobody loads a page.
  startNotifyBackground();
}

const words = (list: CheckResult[]) => [...list.map((c) => `${c.name}: ${c.now} (${c.limit.toLowerCase()}).\nWhat it likely means: ${c.means}\nWhat to do: ${c.todo}`), link()].join('\n\n');

export async function noteWarning(id: string, note: string, by: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Choose a warning.');
  const text = note.trim();
  if (text.length > 500) throw new Error('The note must be shorter than 500 characters.');
  const rows = await sqlp()`UPDATE server_warnings SET note = ${text || null}, note_by = ${by} WHERE id = ${id} RETURNING id`;
  if (!rows.length) throw new Error('That warning was not found.');
}

// ---------- The page ----------

export const PERIODS = { hour: 60, day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY } as const;
export type Period = keyof typeof PERIODS;
export const periodOf = (v: string | undefined): Period => (v && v in PERIODS ? (v as Period) : 'day');

export type Speed = { n: number; failed: number; left: number; p50: number | null; p95: number | null; p99: number | null };
/** One step of the time line. `at` in minutes since 1970; server values are the average and the highest of the step. */
export type Point = { at: number; speed: Record<'all' | 'page' | 'save' | 'api', Speed>; avg: ServerValues; top: ServerValues };
export type RouteRow = { route: string; kind: string; requests: number; failed: number; p50: number; p99: number; share: number };
export type WarningRow = { id: string; name: string; state: 'watch' | 'act'; startedAt: string; endedAt: string | null; peak: string; version: string; emailed: boolean; note: string | null };
export type ServerPage = {
  measuredAt: number | null;
  now: number;
  verdict: Verdict;
  checks: CheckResult[];
  period: Period;
  /** Minutes in one step of the time line. */
  step: number;
  points: Point[];
  totals: Record<'all' | 'page' | 'save' | 'api', Speed & { rps: number; busiest: number }>;
  aside: { ahead: number; file: number; long: Speed };
  deployments: { at: number; version: string }[];
  routes: RouteRow[];
  latest: ServerValues;
  version: string;
  runningSince: string | null;
  copies: number;
  warnings: WarningRow[];
  limits: LimitRow[];
  normal: Partial<Record<CheckId, string>>;
  emails: { to: string[]; own: string[] };
};

const VIEWS: Record<keyof Point['speed'], readonly Group[]> = { all: ['page', 'save', 'api'], page: ['page'], save: ['save'], api: ['api'] };
const speedOf = (t: Tally): Speed => ({ n: t.n, failed: t.failed, left: t.left, p50: percentile(t.steps, 0.5), p95: percentile(t.steps, 0.95), p99: percentile(t.steps, 0.99) });
const views = (groups: Measured['groups']) => Object.fromEntries(Object.entries(VIEWS).map(([k, list]) => [k, speedOf(sumTallies(list.map((x) => groups[x])))])) as Point['speed'];

/** About 60 to 170 steps for every period, so a line stays readable. */
const STEP: Record<Period, number> = { hour: 1, day: 10, week: 60, month: 360, year: 7 * DAY };

export async function serverPage(period: Period): Promise<ServerPage> {
  const q = sqlp();
  const input = await readInput();
  const now = input.now;
  const checks = evaluate(input);
  const from = now - PERIODS[period];
  const step = STEP[period];
  const since = new Date(from * MINUTE).toISOString();

  type Part = { at: number; groups: Measured['groups']; avg: ServerValues; top: ServerValues; minutes: number };
  const byMinute = period === 'hour' || period === 'day';
  const parts: Part[] = byMinute
    ? input.minutes.filter((m) => m.at > from).map((m) => ({ at: m.at, groups: m.m.groups, avg: m.m.server, top: m.m.server, minutes: 1 }))
    : (await q`SELECT hour, minutes, measured FROM server_hours WHERE hour > ${since} ORDER BY hour`).map((r) => ({ at: minuteOf(r.hour), ...(r.measured as HourMeasured), minutes: Number(r.minutes) }));

  const buckets = new Map<number, Part[]>();
  for (const p of parts) {
    const at = Math.floor(p.at / step) * step;
    buckets.set(at, [...(buckets.get(at) ?? []), p]);
  }
  const groupsOf = (list: Part[]) => mergeMeasured([...list.map((p) => ({ groups: p.groups, server: {} })), { groups: {}, server: {} }]).groups;
  const points: Point[] = [...buckets].map(([at, list]) => {
    const avg: ServerValues = {};
    const top: ServerValues = {};
    for (const k of new Set(list.flatMap((p) => Object.keys(p.avg) as (keyof ServerValues)[]))) {
      const has = list.filter((p) => p.avg[k] !== undefined);
      avg[k] = has.reduce((a, p) => a + p.avg[k]! * p.minutes, 0) / has.reduce((a, p) => a + p.minutes, 0);
      top[k] = Math.max(...has.map((p) => p.top[k] ?? p.avg[k]!));
    }
    return { at, speed: views(groupsOf(list)), avg, top };
  });
  const all = groupsOf(parts);
  const measured = parts.reduce((a, p) => a + p.minutes, 0);
  const totals = Object.fromEntries(
    Object.entries(VIEWS).map(([k, list]) => {
      const s = speedOf(sumTallies(list.map((x) => all[x])));
      const each = parts.map((p) => sumTallies(list.map((x) => p.groups[x])).n / (60 * p.minutes));
      return [k, { ...s, rps: measured ? s.n / (60 * measured) : 0, busiest: Math.max(0, ...each) }];
    }),
  ) as ServerPage['totals'];

  const [routes, versions, warnings, emails, normalHours, [running]] = await Promise.all([
    q`WITH r AS (SELECT route, kind, sum(requests)::int AS n, sum(failed)::int AS failed, sum(total_ms)::float8 AS ms FROM server_route_hours
                  WHERE hour > ${since}::timestamptz - interval '1 hour' AND kind <> 'long' GROUP BY 1, 2),
           s AS (SELECT route, kind, i, sum(v)::int AS v FROM server_route_hours, unnest(steps) WITH ORDINALITY AS u(v, i)
                  WHERE hour > ${since}::timestamptz - interval '1 hour' AND kind <> 'long' GROUP BY 1, 2, 3)
      SELECT r.*, (SELECT array_agg(coalesce(s.v, 0) ORDER BY x) FROM generate_series(1, 40) x LEFT JOIN s ON s.route = r.route AND s.kind = r.kind AND s.i = x) AS steps
        FROM r ORDER BY ms DESC`,
    byMinute
      ? q`SELECT version, min(minute) AS at FROM server_minutes GROUP BY version`
      : q`SELECT v AS version, min(hour) AS at FROM server_hours, unnest(versions) AS v GROUP BY v`,
    q`SELECT * FROM server_warnings ORDER BY ended_at IS NOT NULL, started_at DESC LIMIT 500`,
    warningEmails(),
    q`SELECT count(*)::int AS hours, min(hour) AS first FROM server_hours WHERE hour > now() - interval '14 days' - interval '2 hours'`,
    q`SELECT started_at FROM server_minutes ORDER BY minute DESC, started_at DESC LIMIT 1`,
  ]);
  const [copies] = await q`SELECT count(DISTINCT boot)::int AS n FROM server_minutes WHERE minute = (SELECT max(minute) FROM server_minutes)`;
  const total = routes.reduce((a, r) => a + Number(r.ms), 0);
  const last = input.minutes[input.minutes.length - 1];

  // Our own normal, once two weeks are known: limits are then chosen by a person, never by themselves.
  const known = Number(normalHours[0]?.hours ?? 0) >= 7 * 24 && now - minuteOf(normalHours[0]!.first) >= 13.9 * DAY;
  const normal: ServerPage['normal'] = {};
  if (known) {
    const mean = (pick: (v: ServerValues) => number | undefined) => {
      const v = input.hours.map((h) => pick(h.m.avg)).filter((x): x is number => x !== undefined);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
    };
    const rows = await q`SELECT measured->'groups' AS groups FROM server_hours WHERE hour > now() - interval '14 days'`;
    const t = sumTallies(rows.map((r) => timed({ groups: r.groups as Measured['groups'], server: {} })));
    const v: Partial<Record<CheckId, number | null | undefined>> = {
      p50: percentile(t.steps, 0.5), p99: percentile(t.steps, 0.99), failed: t.n ? (100 * t.failed) / t.n : null,
      core: mean((x) => x.core), wait: mean((x) => x.wait), db: mean((x) => x.db), cpu: mean((x) => x.cpu), disk: mean((x) => x.disk),
      conn: mean((x) => (x.conn !== undefined && x.connMax ? (100 * x.conn) / x.connMax : undefined)),
      memory: mean((x) => (x.mem !== undefined && x.memMax ? Math.max((100 * x.mem) / x.memMax, x.ram ?? 0) : x.ram)),
    };
    for (const [k, x] of Object.entries(v)) if (typeof x === 'number') normal[k as CheckId] = shown(k as CheckId, x);
  }

  return {
    measuredAt: last?.at ?? null,
    now,
    verdict: verdict(input, checks),
    checks: checks.map((c) => ({ ...c, series: thin(c.series) })),
    period,
    step,
    points,
    totals,
    aside: { ahead: all.ahead?.n ?? 0, file: all.file?.n ?? 0, long: speedOf(sumTallies([all.long])) },
    deployments: versions.map((r) => ({ at: minuteOf(r.at), version: String(r.version) })).filter((v) => v.at > from).sort((a, b) => a.at - b.at),
    routes: routes.map((r) => ({
      route: String(r.route),
      kind: String(r.kind),
      requests: Number(r.n),
      failed: Number(r.failed),
      p50: percentile(r.steps as number[], 0.5) ?? 0,
      p99: percentile(r.steps as number[], 0.99) ?? 0,
      share: total ? (100 * Number(r.ms)) / total : 0,
    })),
    latest: last?.m.server ?? {},
    version: last?.version ?? bookoneVersionLabel(),
    runningSince: isoOf(running?.started_at),
    copies: Number(copies?.n ?? 0),
    warnings: warnings.map((w) => {
      const id = String(w.check_id) as CheckId;
      return {
        id: String(w.id),
        name: CHECK_NAME[id] ?? id,
        state: w.state as 'watch' | 'act',
        startedAt: isoOf(w.started_at)!,
        endedAt: isoOf(w.ended_at),
        peak: w.peak === null ? '—' : shown(id, Number(w.peak)),
        version: String(w.version),
        emailed: Boolean(w.emailed_at),
        note: w.note ? String(w.note) : null,
      };
    }),
    limits: CHECK_ORDER.filter((id) => ADJUSTABLE.includes(id)).map((id) => {
      const [l, s] = [input.limits[id], DEFAULT_LIMITS[id]];
      return { id, name: CHECK_NAME[id], unit: UNIT[id], ...l, standard: s, changed: l.watch !== s.watch || l.act !== s.act || l.lasts !== s.lasts };
    }),
    normal,
    emails,
  };
}

/** The small chart of a check: the highest value of each 10 minutes. */
function thin(series: (number | null)[]): (number | null)[] {
  const out: (number | null)[] = [];
  for (let end = series.length; end > 0; end -= 10) {
    const part = series.slice(Math.max(0, end - 10), end).filter((v): v is number => v !== null);
    out.unshift(part.length ? Math.round(Math.max(...part) * 10) / 10 : null);
  }
  return out;
}
