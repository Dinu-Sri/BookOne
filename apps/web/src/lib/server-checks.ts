import { STEPS, lastWhere, TIMED, emptyTally, percentile, timed, type HourMeasured, type Measured, type ServerValues } from './server-measure';

/**
 * The checks of Control Room → Server: limits, what each state likely means and what to do (docs/SERVER_MONITORING_DESIGN.md section
 * 4). Pure, and the only place with these texts, so the page, the emails and the tests say the same.
 */
export type CheckId = 'p50' | 'p99' | 'failed' | 'rps' | 'core' | 'wait' | 'conn' | 'db' | 'cpu' | 'memory' | 'disk' | 'restarts' | 'arrives';
export type State = 'good' | 'watch' | 'act' | 'unknown';
export type Limit = { watch: number; act: number; lasts: number };
export type Limits = Record<CheckId, Limit>;

export const CHECK_ORDER: readonly CheckId[] = ['p50', 'p99', 'failed', 'rps', 'core', 'wait', 'conn', 'db', 'cpu', 'memory', 'disk', 'restarts', 'arrives'];
export const CHECK_NAME: Record<CheckId, string> = {
  p50: 'Typical time',
  p99: 'Slowest 1%',
  failed: 'Failed requests',
  rps: 'Requests',
  core: 'BookOne’s processor core',
  wait: 'Waiting for the core',
  conn: 'Database connections in use',
  db: 'Database answer time',
  cpu: 'All processors',
  memory: 'Memory',
  disk: 'Disk',
  restarts: 'Restarts',
  arrives: 'Measurements arrive',
};
/** Starting points for a server with 4 cores and 8 GB. */
export const DEFAULT_LIMITS: Limits = {
  p50: { watch: 500, act: 1500, lasts: 10 },
  p99: { watch: 2000, act: 5000, lasts: 15 },
  failed: { watch: 0.5, act: 2, lasts: 5 },
  rps: { watch: 0, act: 0, lasts: 1 },
  core: { watch: 60, act: 80, lasts: 10 },
  wait: { watch: 100, act: 500, lasts: 5 },
  conn: { watch: 70, act: 90, lasts: 5 },
  db: { watch: 50, act: 250, lasts: 5 },
  cpu: { watch: 70, act: 85, lasts: 10 },
  memory: { watch: 80, act: 90, lasts: 10 },
  disk: { watch: 70, act: 85, lasts: 10 },
  restarts: { watch: 1, act: 3, lasts: 1 },
  arrives: { watch: 5, act: 5, lasts: 1 },
};
/** What Settings can change: the others are counted, not measured against a limit. */
export const ADJUSTABLE: readonly CheckId[] = ['p50', 'p99', 'failed', 'core', 'wait', 'conn', 'db', 'cpu', 'memory', 'disk'];
export const UNIT: Record<CheckId, 'ms' | '%' | ''> = { p50: 'ms', p99: 'ms', failed: '%', rps: '', core: '%', wait: 'ms', conn: '%', db: 'ms', cpu: '%', memory: '%', disk: '%', restarts: '', arrives: '' };

export const ms = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)} s` : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
export const shown = (id: CheckId, v: number) => (UNIT[id] === 'ms' ? ms(v) : UNIT[id] === '%' ? `${v < 10 && v % 1 ? v.toFixed(1) : Math.round(v)}%` : String(v));

/** Needed before a percentile says anything: with 30 requests the slowest 1% is simply the slowest one. */
export const ENOUGH = 200;
const DAY = 1440;
/** Minutes below the limit before a check is Good again, so it does not flicker. */
export const CALM = 10;

export type Minute = { at: number; version: string; m: Measured };
/** `at` in minutes since 1970. `boots` are the starts of BookOne the measurements know of. */
export type Input = {
  now: number;
  /** The last 24 hours, one entry a minute, oldest first. */
  minutes: readonly Minute[];
  boots: readonly { startedAt: number; version: string }[];
  /** Requests per second usual for this weekday and hour; null without history. */
  usualRps: number | null;
  /** Hours of the last 7 days, for "plan to scale", and of the last 14 for the disk. */
  hours: readonly { hour: number; m: HourMeasured }[];
  limits: Limits;
  /** Share of the failures of the last hour on the page that failed most. */
  failedOnOne?: { route: string; share: number } | null;
};

export type CheckResult = {
  id: CheckId;
  name: string;
  state: State;
  /** The value now; null when it cannot be told. */
  value: number | null;
  now: string;
  limit: string;
  means: string;
  todo: string;
  /** The value of each minute of the last 24 hours, for the small chart; undefined where nothing was measured. */
  series: (number | null)[];
  /** When the check was last above its Watch limit (minutes since 1970). */
  lastOver: number | null;
};

const level = (v: number, l: Limit): 0 | 1 | 2 => (v > l.act ? 2 : v > l.watch ? 1 : 0);

/**
 * The state after a series of minutes: a limit counts once the value stayed above it for `lasts` minutes, and the state falls only
 * after `CALM` minutes below. A minute without a value changes nothing.
 */
export function settle(series: readonly (number | null)[], l: Limit): State {
  let state: 0 | 1 | 2 = 0;
  let known = false;
  let overWatch = 0;
  let overAct = 0;
  let underWatch = 0;
  let underAct = 0;
  for (const v of series) {
    if (v === null) continue;
    known = true;
    const now = level(v, l);
    overWatch = now >= 1 ? overWatch + 1 : 0;
    overAct = now === 2 ? overAct + 1 : 0;
    underWatch = now === 0 ? underWatch + 1 : 0;
    underAct = now < 2 ? underAct + 1 : 0;
    if (state === 2 && underAct >= CALM) state = 1;
    if (state === 1 && underWatch >= CALM) state = 0;
    if (overWatch >= l.lasts && state < 1) state = 1;
    if (overAct >= l.lasts) state = 2;
  }
  return known ? (['good', 'watch', 'act'] as const)[state] : 'unknown';
}

/** Requests of the minutes before each minute: at least `lasts` minutes, more until there are ENOUGH, at most a day. */
function speed(minutes: readonly Minute[], lasts: number): { p50: number | null; p99: number | null; failed: number | null; failures: number; n: number }[] {
  const slots = Math.min(DAY, minutes.length ? minutes[minutes.length - 1]!.at - minutes[0]!.at + 1 : 0);
  const first = minutes.length ? minutes[minutes.length - 1]!.at - slots + 1 : 0;
  const each = Array.from({ length: slots }, emptyTally);
  for (const x of minutes) {
    const i = x.at - first;
    if (i >= 0) each[i] = timed(x.m);
  }
  const steps = Array<number>(STEPS).fill(0);
  let n = 0;
  let failures = 0;
  let from = 0;
  return each.map((t, i) => {
    n += t.n;
    failures += t.failed;
    for (let s = 0; s < STEPS; s += 1) steps[s]! += t.steps[s]!;
    // Let go of the oldest minute while what is left is still long and full enough.
    while (i - from + 1 > lasts && n - each[from]!.n >= ENOUGH) {
      const old = each[from]!;
      n -= old.n;
      failures -= old.failed;
      for (let s = 0; s < STEPS; s += 1) steps[s]! -= old.steps[s]!;
      from += 1;
    }
    if (n < ENOUGH) return { p50: null, p99: null, failed: null, failures, n };
    return { p50: percentile(steps, 0.5), p99: percentile(steps, 0.99), failed: (100 * failures) / n, failures, n };
  });
}

function values(minutes: readonly Minute[], pick: (v: ServerValues) => number | undefined): (number | null)[] {
  if (!minutes.length) return [];
  const last = minutes[minutes.length - 1]!.at;
  const slots = Math.min(DAY, last - minutes[0]!.at + 1);
  const out = Array<number | null>(slots).fill(null);
  for (const x of minutes) {
    const i = x.at - (last - slots + 1);
    if (i >= 0) out[i] = pick(x.m.server) ?? null;
  }
  return out;
}
const pct = (a: number | undefined, b: number | undefined) => (a === undefined || !b ? undefined : (100 * a) / b);
const lastOf = (s: readonly (number | null)[], back = 5): number | null => {
  for (let i = s.length - 1; i >= Math.max(0, s.length - back); i -= 1) if (s[i] !== null) return s[i]!;
  return null;
};

export function rpsOf(minutes: readonly Minute[], now: number, back: number): number {
  const rows = minutes.filter((x) => x.at > now - back);
  return rows.reduce((a, x) => a + timed(x.m).n, 0) / (60 * Math.max(1, Math.min(back, rows.length)));
}

/** Days until the disk is full, from how the free space shrank; null when it did not or the history is too short. */
export function daysUntilFull(hours: Input['hours']): number | null {
  const rows = hours.filter((h) => h.m.avg.diskFreeMb !== undefined).sort((a, b) => a.hour - b.hour);
  const a = rows[0];
  const b = rows[rows.length - 1];
  if (!a || !b || b.hour - a.hour < 72) return null;
  const perDay = ((a.m.avg.diskFreeMb! - b.m.avg.diskFreeMb!) / (b.hour - a.hour)) * 24;
  return perDay > 1 ? Math.floor(b.m.avg.diskFreeMb! / perDay) : null;
}

/** Starts that were no new version, within the last day (Watch) and hour (Act). */
export function restarts(boots: Input['boots'], now: number): { day: number; hour: number } {
  const list = [...boots].sort((a, b) => a.startedAt - b.startedAt);
  const again = list.filter((b, i) => i > 0 && list[i - 1]!.version === b.version);
  return { day: again.filter((b) => b.startedAt > now - DAY).length, hour: again.filter((b) => b.startedAt > now - 60).length };
}

type Said = { means: string; todo: string };
const NOTHING = 'Nothing to do.';
const good = (means: string): Said => ({ means, todo: NOTHING });

export type Told = {
  busy: boolean;
  typicalGood: boolean;
  onePage: string | null;
  serverFull: boolean;
  coreBusy: boolean;
  dbSlow: boolean;
  night: boolean;
  bookoneMemory: boolean;
  rising: boolean;
  dbGrew: boolean;
};

/** What a state likely means and what to do, for the present circumstances. */
export function say(id: CheckId, state: State, t: Told): Said {
  const bad = state === 'watch' || state === 'act';
  if (state === 'unknown') return id === 'p50' || id === 'p99' || id === 'failed' ? good(`Fewer than ${ENOUGH} requests in 24 hours: too few to judge.`) : good('BookOne could not read this value on this server.');
  switch (id) {
    case 'p50':
      if (!bad) return good('Most people get their page quickly.');
      return t.busy
        ? { means: 'The server is reaching its limit: everybody is slower because there is more work.', todo: 'Look at the processor core, waiting, connections and database below. The one that is not Good says what to add.' }
        : { means: 'More work for each request, not more people. Often a new version or a growing table.', todo: 'Compare with the version marks in Traffic and open Slowest pages. If it began with a version, go back to the earlier one.' };
    case 'p99':
      if (!bad) return good('Even the slow requests are acceptable.');
      return t.typicalGood
        ? { means: 'A few pages or large companies are slow. The server is not full.', todo: 'Do not scale. Open Slowest pages and have the first page fixed.' }
        : { means: 'Everything is slow.', todo: 'Follow Typical time.' };
    case 'failed':
      if (!bad) return good('BookOne answers without errors.');
      return t.onePage
        ? { means: `A fault in one page: ${t.onePage}.`, todo: 'Send the page name and the version to development.' }
        : { means: 'The database does not answer, a setting is missing after a deployment, or memory ran out.', todo: 'See connections, database and memory below. If it began with a deployment, go back to the earlier version.' };
    case 'rps':
      return t.busy
        ? { means: 'More than usual for this weekday and hour: a busy day such as month end, a program that calls the API too often, or a robot.', todo: 'If the times are Good, nothing. Otherwise see in Slowest pages which page it is. Block robots in Cloudflare, not in BookOne.' }
        : good('Usual use.');
    case 'core':
      if (state === 'watch') return { means: 'The one web process gets busy at peak hours.', todo: 'Plan a second web copy (scaling guide, step 3).' };
      if (state === 'act') {
        return t.serverFull
          ? { means: 'BookOne and the whole server are full.', todo: 'Get a bigger server first, then add a second web copy.' }
          : { means: 'BookOne is full although the server is not. A bigger server with the same core speed will not help.', todo: 'Add a second web copy on this server (scaling guide, step 3).' };
      }
      return good('BookOne has room for more work.');
    case 'wait':
      if (!bad) return good('Work starts at once.');
      return t.coreBusy
        ? { means: 'Too much work for one process.', todo: 'Follow BookOne’s processor core.' }
        : { means: 'One heavy task stops all others while it runs: a large Excel file, a backup or a big report.', todo: 'See in Slowest pages what ran then, and have that task moved out of the web process. A second web copy only softens it.' };
    case 'conn':
      if (!bad) return good('Every request gets a connection at once.');
      return t.dbSlow
        ? { means: 'Slow queries keep connections busy. More connections would make it worse.', todo: 'Have the first page in Slowest pages fixed. Then look again.' }
        : { means: 'Many people work at the same time.', todo: 'Raise the number of connections (scaling guide, step 2). It is free and takes minutes.' };
    case 'db':
      if (!bad) return good('The database is healthy.');
      return t.night
        ? { means: 'The nightly backup and the full check of the books run now.', todo: 'If it happens only at night, nothing.' }
        : { means: 'The database waits for the processor or the disk.', todo: 'See all processors, memory and disk below. If they are Good, look for slow queries.' };
    case 'cpu':
      if (!bad) return good('The server has power to spare.');
      return t.coreBusy
        ? { means: 'Real growth.', todo: 'Get a server with more cores.' }
        : { means: 'Something else is working: the database, CoreGuard, a backup, or a program that should not be there.', todo: 'See in Portainer which container uses the processor. If none does, treat it as a security question.' };
    case 'memory':
      if (!bad) return good('Enough memory.');
      if (!t.bookoneMemory) return { means: 'The database or another container needs it.', todo: 'Get a server with more memory. Raise the memory settings of the database with it.' };
      return t.rising
        ? { means: 'BookOne’s memory has risen for days: a memory leak, which is a fault and not growth.', todo: 'Restart BookOne at a quiet hour and send this chart to development. Scaling only delays the crash.' }
        : { means: 'A few large tasks at the same time.', todo: 'Watch it. Raise BookOne’s limit if the server has room.' };
    case 'disk':
      if (!bad) return good('Enough space.');
      return t.dbGrew
        ? { means: 'Normal growth of the books.', todo: 'Enlarge the disk. Never delete database files.' }
        : { means: 'Old Docker images or logs.', todo: 'Remove unused images in Portainer. Never remove volumes: they hold the books.' };
    case 'restarts':
      if (!bad) return good('BookOne restarted only for new versions.');
      return { means: 'It crashed, ran out of memory or was restarted by hand.', todo: 'Read the last lines of the web log in Portainer. If memory was high before, follow Memory.' };
    case 'arrives':
      if (!bad) return good('BookOne measures every minute.');
      return { means: 'The measuring stopped, or the database does not accept data.', todo: 'If BookOne does not answer, restart the web container in Portainer and read its log.' };
  }
}

export function evaluate(input: Input): CheckResult[] {
  const { now, minutes, limits } = input;
  const quick = speed(minutes, limits.p50.lasts);
  const slow = limits.p99.lasts === limits.p50.lasts ? quick : speed(minutes, limits.p99.lasts);
  const fail = speed(minutes, limits.failed.lasts);
  const series: Record<CheckId, (number | null)[]> = {
    p50: quick.map((x) => x.p50),
    p99: slow.map((x) => x.p99),
    // Five failures at least: one failed request at night is no warning.
    failed: fail.map((x) => (x.failed === null ? null : x.failures < 5 ? 0 : x.failed)),
    rps: values(minutes, () => undefined),
    core: values(minutes, (v) => v.core),
    wait: values(minutes, (v) => v.wait),
    // Somebody waited more than a quarter of a second: as bad as the connections being nearly all in use.
    conn: values(minutes, (v) => {
      const used = pct(v.conn, v.connMax);
      return used === undefined ? undefined : (v.connWait ?? 0) > 250 ? Math.max(used, limits.conn.act + 1) : used;
    }),
    db: values(minutes, (v) => v.db),
    cpu: values(minutes, (v) => v.cpu),
    memory: values(minutes, (v) => {
      const own = pct(v.mem, v.memMax);
      return own === undefined ? v.ram : Math.max(own, v.ram ?? 0);
    }),
    disk: values(minutes, (v) => v.disk),
    restarts: [],
    arrives: [],
  };
  if (minutes.length) {
    const last = minutes[minutes.length - 1]!.at;
    for (const x of minutes) {
      const i = x.at - last + series.rps.length - 1;
      if (i >= 0) series.rps[i] = Math.round((timed(x.m).n / 60) * 100) / 100;
    }
  }
  const age = minutes.length ? now - minutes[minutes.length - 1]!.at : null;
  const again = restarts(input.boots, now);
  const rps = rpsOf(minutes, now, 10);
  const last: ServerValues = [...minutes].reverse().find((x) => Object.keys(x.m.server).length)?.m.server ?? {};
  // The windows of the speed checks already hold their minutes: one look at them is enough.
  const once = (l: Limit): Limit => ({ ...l, lasts: 1 });
  const state: Record<CheckId, State> = {
    p50: settle(series.p50, once(limits.p50)),
    p99: settle(series.p99, once(limits.p99)),
    failed: settle(series.failed, once(limits.failed)),
    rps: age === null ? 'unknown' : 'good',
    core: settle(series.core, limits.core),
    wait: settle(series.wait, limits.wait),
    conn: settle(series.conn, limits.conn),
    db: settle(series.db, limits.db),
    cpu: settle(series.cpu, limits.cpu),
    memory: settle(series.memory, limits.memory),
    disk: settle(series.disk, limits.disk),
    restarts: again.hour >= limits.restarts.act ? 'act' : again.day >= limits.restarts.watch ? 'watch' : 'good',
    arrives: age === null ? 'unknown' : age > limits.arrives.act ? 'act' : 'good',
  };
  const own = pct(last.mem, last.memMax);
  const days = input.hours.filter((h) => h.hour > Math.floor(now / 60) - 72 && h.m.avg.mem !== undefined).sort((a, b) => a.hour - b.hour);
  const third = Math.floor(days.length / 3);
  const mean = (rows: typeof days) => rows.reduce((a, h) => a + h.m.avg.mem!, 0) / Math.max(1, rows.length);
  const [oldDb, newDb] = [input.hours.find((h) => h.m.avg.dbMb !== undefined)?.m.avg.dbMb, last.dbMb];
  const colombo = Math.floor(((now + 330) % DAY) / 60);
  const told: Told = {
    busy: input.usualRps !== null && rps > 1.5 * input.usualRps,
    typicalGood: state.p50 === 'good' || state.p50 === 'unknown',
    onePage: input.failedOnOne && input.failedOnOne.share >= 0.8 ? input.failedOnOne.route : null,
    serverFull: (lastOf(series.cpu) ?? 0) > 70,
    coreBusy: (lastOf(series.core) ?? 0) > 60,
    dbSlow: state.db !== 'good' && state.db !== 'unknown',
    night: colombo >= 1 && colombo < 4,
    bookoneMemory: own !== undefined && own >= (last.ram ?? 0),
    rising: third >= 12 && mean(days.slice(-third)) > 1.25 * mean(days.slice(0, third)) && mean(days.slice(third, 2 * third)) > mean(days.slice(0, third)),
    dbGrew: oldDb !== undefined && newDb !== undefined && newDb > 1.05 * oldDb,
  };
  const full = daysUntilFull(input.hours);
  const text: Partial<Record<CheckId, string>> = {
    rps: age === null ? 'Not measured' : `${rps < 10 ? rps.toFixed(1) : Math.round(rps)} a second`,
    restarts: again.day ? `${again.day} in 24 hours` : 'None in 24 hours',
    arrives: age === null ? 'None yet' : age <= 1 ? 'Just now' : `${age} minutes ago`,
    conn: last.conn === undefined ? undefined : `${last.conn} of ${last.connMax}`,
    disk: last.disk === undefined ? undefined : `${Math.round(last.disk)}%${full !== null && full < 365 ? `, full in about ${full} days` : ''}`,
  };
  return CHECK_ORDER.map((id) => {
    const s = state[id];
    const value = id === 'rps' ? (age === null ? null : rps) : id === 'restarts' ? again.day : id === 'arrives' ? age : lastOf(series[id]);
    const l = limits[id];
    const lastIndex = lastWhere(series[id], (v) => v !== null && v > l.watch);
    // Three times the usual is worth a word; it is never a warning, because much traffic with fast answers is good news.
    const words = say(id, s, id === 'rps' ? { ...told, busy: input.usualRps !== null && rps > 3 * input.usualRps } : told);
    return {
      id,
      name: CHECK_NAME[id],
      state: s,
      value,
      now: text[id] ?? (value === null ? (s === 'unknown' && ['p50', 'p99', 'failed'].includes(id) ? 'Not enough data' : 'Not measured') : shown(id, value)),
      limit:
        id === 'rps'
          ? input.usualRps === null ? 'No usual value yet' : `Usual now: ${input.usualRps.toFixed(1)}`
          : id === 'restarts' ? 'Watch from 1, act from 3 in an hour'
          : id === 'arrives' ? 'Act after 5 minutes'
          : `Watch above ${shown(id, l.watch)}, act above ${shown(id, l.act)}`,
      ...words,
      series: series[id],
      lastOver: ADJUSTABLE.includes(id) && lastIndex >= 0 && minutes.length ? minutes[minutes.length - 1]!.at - (series[id].length - 1 - lastIndex) : null,
    };
  });
}

/** The three states of a check in words, for its details: what a warning would mean before there is one. */
export function allSaid(id: CheckId): { state: string; means: string; todo: string }[] {
  const t: Told = { busy: false, typicalGood: true, onePage: null, serverFull: false, coreBusy: false, dbSlow: false, night: false, bookoneMemory: true, rising: false, dbGrew: true };
  const both: Partial<Record<CheckId, [string, Partial<Told>][]>> = {
    p50: [['Slow, with more requests than usual', { busy: true }], ['Slow, with the usual requests', {}]],
    p99: [['Slow, while the typical time is Good', {}], ['Slow, and the typical time too', { typicalGood: false }]],
    failed: [['On one page', { onePage: 'its name is shown here' }], ['On many pages', {}]],
    wait: [['Long, and the core is not busy', {}], ['Long, and the core is busy', { coreBusy: true }]],
    conn: [['Many in use, and the database is fast', {}], ['Many in use, and the database is slow', { dbSlow: true }]],
    db: [['Slow at night', { night: true }], ['Slow at another time', {}]],
    cpu: [['Busy, and BookOne’s core too', { coreBusy: true }], ['Busy, and BookOne’s core is not', {}]],
    memory: [['BookOne is high for a while', {}], ['BookOne has risen for days', { rising: true }], ['The server is high and BookOne is not', { bookoneMemory: false }]],
    disk: [['Filling, and the database grew', {}], ['Filling, and the database did not grow', { dbGrew: false }]],
    rps: [['More than 3 times the usual', { busy: true }]],
  };
  const rows: [string, State, Partial<Told>][] =
    id === 'core'
      ? [['Watch', 'watch', {}], ['Act now, and the server has room', 'act', {}], ['Act now, and the server is full', 'act', { serverFull: true }]]
      : (both[id] ?? [['Watch or act', {}] as [string, Partial<Told>]]).map(([name, x]) => [name, 'act', x]);
  return [{ state: 'Good', ...say(id, 'good', t) }, ...rows.map(([state, s, x]) => ({ state, ...say(id, s, { ...t, ...x }) }))];
}

// ---------- Do I need to scale? ----------

export type Verdict = { word: 'Good' | 'Fix first' | 'Plan to scale' | 'Scale now' | 'Not measured'; tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string };
const FULL: readonly CheckId[] = ['conn', 'core', 'memory', 'cpu'];
const ADD: Partial<Record<CheckId, { now: string; plan: string }>> = {
  conn: { now: 'Requests wait for a database connection. Raise the number of connections.', plan: 'Database connections are filling up at busy hours. Raise their number.' },
  core: { now: 'Requests are waiting for BookOne’s processor core. Add a second web copy.', plan: 'BookOne’s processor core is filling up at busy hours. Plan a second web copy.' },
  memory: { now: 'Memory is full and requests are slow. Get a server with more memory.', plan: 'Memory is filling up at busy hours. Plan a server with more memory.' },
  cpu: { now: 'All processors are busy and requests are slow. Get a server with more cores.', plan: 'All processors are filling up at busy hours. Plan a server with more cores.' },
};

/** One answer for the whole page. The order of blame is fixed, so two people get the same answer. */
export function verdict(input: Input, checks: readonly CheckResult[]): Verdict {
  const by = Object.fromEntries(checks.map((c) => [c.id, c])) as Record<CheckId, CheckResult>;
  const bad = (id: CheckId) => by[id].state === 'watch' || by[id].state === 'act';
  const first = input.minutes[0]?.at;
  const lastAt = input.minutes[input.minutes.length - 1]?.at;
  if (first === undefined || lastAt === undefined) return { word: 'Not measured', tone: 'neutral', text: 'BookOne has not measured anything yet. Look again in a few minutes.' };
  if (input.now - lastAt > 3) return { word: 'Not measured', tone: 'danger', text: `No measurement for ${input.now - lastAt} minutes. See "Measurements arrive" below.` };

  const slow = bad('p50') || bad('p99') || bad('wait') || (input.minutes[input.minutes.length - 1]!.m.server.connWait ?? 0) > 250;
  const dbSlow = bad('db');
  const full = FULL.find((id) => by[id].state === 'act' && !(id === 'conn' && dbSlow));
  if (full && slow) return { word: 'Scale now', tone: 'danger', text: ADD[full]!.now };

  if (bad('failed')) return { word: 'Fix first', tone: by.failed.state === 'act' ? 'danger' : 'warning', text: `Requests fail. A bigger server will not help. ${by.failed.todo}` };
  if (bad('disk')) return { word: 'Fix first', tone: by.disk.state === 'act' ? 'danger' : 'warning', text: `The disk is ${by.disk.now}. ${by.disk.todo}` };
  if (!full && (bad('p50') || bad('p99') || bad('wait') || dbSlow)) {
    const c = [by.p50, by.p99, by.db, by.wait].find((x) => x.state === 'watch' || x.state === 'act')!;
    return { word: 'Fix first', tone: c.state === 'act' ? 'danger' : 'warning', text: `A bigger server will not help. ${c.means} ${c.todo}` };
  }
  const plan = full ?? FULL.find((id) => busyDays(input, id) >= 3);
  if (plan) return { word: 'Plan to scale', tone: 'warning', text: ADD[plan]!.plan };
  if (bad('restarts')) return { word: 'Fix first', tone: by.restarts.state === 'act' ? 'danger' : 'warning', text: `BookOne restarted ${by.restarts.now} without a new version. ${by.restarts.todo}` };

  if (input.now - first < DAY - 60 && !input.hours.some((h) => h.hour <= Math.floor(input.now / 60) - 23)) {
    return { word: 'Not measured', tone: 'neutral', text: `Measuring since ${clock(first)}. So far nothing is above its limit. Come back tomorrow for an answer.` };
  }
  const parts = [...FULL, 'disk' as const].map((id) => ({ id, top: Math.max(-1, ...by[id].series.slice(-60).filter((v): v is number => v !== null)) })).filter((x) => x.top >= 0);
  const top = parts.sort((a, b) => b.top - a.top)[0];
  return { word: 'Good', tone: 'success', text: `You do not need to scale.${top ? ` The busiest part, ${CHECK_NAME[top.id].replace(/^(?!BookOne)./, (c) => c.toLowerCase())}, is at ${Math.round(top.top)}% of its limit.` : ''}` };
}

/** On how many of the last 7 days the busiest hour was above the Watch limit. */
export function busyDays(input: Pick<Input, 'hours' | 'limits' | 'now'>, id: CheckId): number {
  const of = (v: ServerValues): number | undefined =>
    id === 'conn' ? pct(v.conn, v.connMax) : id === 'core' ? v.core : id === 'cpu' ? v.cpu : id === 'memory' ? Math.max(pct(v.mem, v.memMax) ?? 0, v.ram ?? 0) : undefined;
  const days = new Set<number>();
  for (const h of input.hours) {
    if (h.hour <= Math.floor(input.now / 60) - 7 * 24) continue;
    if ((of(h.m.avg) ?? 0) > input.limits[id].watch) days.add(Math.floor((h.hour + 5.5) / 24));
  }
  return days.size;
}

export const clock = (minute: number) => new Date(minute * 60_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' });
export const TIMED_GROUPS = TIMED;
