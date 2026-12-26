/**
 * How requests are counted (docs/SERVER_MONITORING_DESIGN.md section 5). Pure: no database, no server. A percentile cannot be
 * averaged, so each minute keeps counts in 40 time steps from 5 ms to 60 s; counts add up over minutes, pages and web copies, and
 * the percentile is read from the sum. A step is 27% longer than the one before, so a time read back is within 13%.
 */
export const STEPS = 40;
const FIRST_MS = 5;
const RATIO = (60_000 / FIRST_MS) ** (1 / (STEPS - 1));
/** The longest time of each step. The last one also holds what took longer. */
export const STEP_MS: readonly number[] = Array.from({ length: STEPS }, (_, i) => FIRST_MS * RATIO ** i);

export function stepOf(ms: number): number {
  if (!(ms > FIRST_MS)) return 0;
  return Math.min(STEPS - 1, Math.ceil(Math.log(ms / FIRST_MS) / Math.log(RATIO) - 1e-9));
}

export type Group = 'page' | 'save' | 'api' | 'long' | 'ahead' | 'file';
/** The groups whose times count as "BookOne's speed". */
export const TIMED: readonly Group[] = ['page', 'save', 'api'];
export type Tally = { n: number; failed: number; left: number; ms: number; max: number; steps: number[] };
export const emptyTally = (): Tally => ({ n: 0, failed: 0, left: 0, ms: 0, max: 0, steps: Array<number>(STEPS).fill(0) });

export function addTime(t: Tally, ms: number, failed: boolean, left: boolean): void {
  t.n += 1;
  if (failed) t.failed += 1;
  if (left) t.left += 1;
  t.ms += Math.round(ms);
  t.max = Math.max(t.max, Math.round(ms));
  t.steps[stepOf(ms)]! += 1;
}

export function sumTallies(list: Iterable<Tally | undefined>): Tally {
  const out = emptyTally();
  for (const t of list) {
    if (!t) continue;
    out.n += t.n;
    out.failed += t.failed;
    out.left += t.left;
    out.ms += t.ms;
    out.max = Math.max(out.max, t.max);
    for (let i = 0; i < STEPS; i += 1) out.steps[i]! += t.steps[i] ?? 0;
  }
  return out;
}

/** The time below which `p` (0 to 1) of the requests stay; null without requests. */
export function percentile(steps: readonly number[], p: number): number | null {
  const n = steps.reduce((a, b) => a + b, 0);
  if (n === 0) return null;
  const rank = Math.max(1, Math.ceil(p * n));
  let seen = 0;
  for (let i = 0; i < steps.length; i += 1) {
    seen += steps[i]!;
    if (seen >= rank) return i === 0 ? FIRST_MS : Math.sqrt(STEP_MS[i - 1]! * STEP_MS[i]!);
  }
  return STEP_MS[STEPS - 1]!;
}

/** The place of the last value that fits, or -1. */
export function lastWhere<T>(list: readonly T[], fits: (v: T) => boolean): number {
  let i = list.length - 1;
  while (i >= 0 && !fits(list[i]!)) i -= 1;
  return i;
}

// ---------- What a request is ----------

export type RequestHead = { method: string; url: string; header: (name: string) => string | undefined };

/** AI answers, backups, restores and exports are slow on purpose: they have their own line. */
const LONG = [/^\/api\/ai\//, /^\/api\/company\/backup/, /^\/api\/reports\/export/, /^\/company\/backup$/, /^\/api\/agent-bridge\/mcp/];

/** Null: our own health check, which nobody waits for. */
export function groupOf(r: RequestHead): Group | null {
  const path = pathOf(r.url);
  if (path === '/healthz') return null;
  // The health check of containers made before /healthz: Node itself, inside the container, asks for the sign-in page.
  if (path === '/login' && /^127\.0\.0\.1(:|$)/.test(r.header('host') ?? '') && /^(node|undici)/.test(r.header('user-agent') ?? '')) return null;
  if (path.startsWith('/_next/') || (/\.[a-z0-9]{2,5}$/i.test(path) && !path.startsWith('/api/') && !path.startsWith('/.well-known/'))) return 'file';
  if (r.header('next-router-prefetch') || r.header('purpose') === 'prefetch' || r.header('sec-purpose')?.startsWith('prefetch')) return 'ahead';
  if (LONG.some((x) => x.test(path)) && !(path === '/company/backup' && r.method === 'GET')) return 'long';
  if (path.startsWith('/api/') || path.startsWith('/.well-known/')) return 'api';
  return r.method === 'GET' || r.method === 'HEAD' ? 'page' : 'save';
}

/** The address without what comes after `?`, which is never read. */
export function pathOf(url: string): string {
  const path = (url.startsWith('http') ? url.replace(/^https?:\/\/[^/]+/, '') : url).split(/[?#]/, 1)[0]!;
  return path.length > 1 ? path.replace(/\/+$/, '') : '/';
}

/**
 * Turns an address into the page it belongs to: `/sales/invoices/[id]`. Only patterns from the list made at build time come out, so an
 * id, a search text or a secret in an address can never be stored. What matches none is "Other".
 */
export function routeMatcher(patterns: readonly string[]): (path: string) => string {
  const fixed = new Set(patterns.filter((p) => !p.includes('[')));
  const weight = (segment: string) => (segment.startsWith('[[...') ? 3 : segment.startsWith('[...') ? 2 : segment.includes('[') ? 1 : 0);
  const moving = patterns
    .filter((p) => p.includes('['))
    .map((pattern) => {
      const parts = pattern.split('/').slice(1);
      const source = parts
        .map((s) => {
          if (s.startsWith('[[...')) return '(?:/.+)?';
          if (s.startsWith('[...')) return '/.+';
          return `/${s.split(/(\[[^\]]+\])/).map((x) => (x.startsWith('[') ? '[^/]+' : x.replace(/[.*+?^${}()|\\]/g, '\\$&'))).join('')}`;
        })
        .join('');
      return { pattern, test: new RegExp(`^${source}$`), order: parts.map(weight) };
    })
    // Next.js prefers the more exact page: a fixed part before a moving one, position by position.
    .sort((a, b) => {
      for (let i = 0; i < Math.min(a.order.length, b.order.length); i += 1) if (a.order[i] !== b.order[i]) return a.order[i]! - b.order[i]!;
      return b.order.length - a.order.length || a.pattern.localeCompare(b.pattern);
    });
  return (path) => (fixed.has(path) ? path : (moving.find((m) => m.test.test(path))?.pattern ?? 'Other'));
}

// ---------- One minute ----------

/** The server in one minute. A value that could not be read is missing. */
export type ServerValues = {
  /** Percent of one processor core. */
  core?: number;
  /** How long work waited for the core (99 of 100 times shorter), ms. */
  wait?: number;
  /** BookOne's memory and its limit, MB. */
  mem?: number;
  memMax?: number;
  /** The whole server: percent of all processors, of the memory and of the disk. */
  cpu?: number;
  ram?: number;
  disk?: number;
  diskFreeMb?: number;
  dbMb?: number;
  /** Database connections of company work: the most at one time, how many there are, the longest wait for one (ms). */
  conn?: number;
  connMax?: number;
  connWait?: number;
  /** One small question to the database, ms. */
  db?: number;
};
export type Measured = { groups: Partial<Record<Group, Tally>>; server: ServerValues };

/** One line each for the minutes of two web copies: requests add up, the fuller copy counts. */
export function mergeMeasured(list: readonly Measured[]): Measured {
  if (list.length === 1) return list[0]!;
  const groups: Measured['groups'] = {};
  for (const g of new Set(list.flatMap((m) => Object.keys(m.groups) as Group[]))) groups[g] = sumTallies(list.map((m) => m.groups[g]));
  const server: ServerValues = {};
  for (const m of list) for (const [k, v] of Object.entries(m.server) as [keyof ServerValues, number][]) server[k] = Math.max(server[k] ?? -Infinity, v);
  return { groups, server };
}

export const timed = (m: Measured): Tally => sumTallies(TIMED.map((g) => m.groups[g]));

/** An hour of minutes: requests added up, and the average and highest of each server value. */
export type HourMeasured = { groups: Measured['groups']; avg: ServerValues; top: ServerValues };
export function rollUp(minutes: readonly Measured[]): HourMeasured {
  const { groups } = mergeMeasured(minutes.length > 1 ? minutes : [...minutes, { groups: {}, server: {} }]);
  const avg: ServerValues = {};
  const top: ServerValues = {};
  for (const k of new Set(minutes.flatMap((m) => Object.keys(m.server) as (keyof ServerValues)[]))) {
    const v = minutes.map((m) => m.server[k]).filter((x): x is number => typeof x === 'number');
    avg[k] = Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100;
    top[k] = Math.max(...v);
  }
  return { groups, avg, top };
}
