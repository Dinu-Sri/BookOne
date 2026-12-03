import 'server-only';

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { COREGUARD_VERSION, MANIFEST_TRIGGERS, checkById } from '@bookone/coreguard';
import ratchet from '@bookone/coreguard/ratchet.json';
import { platformDb, sql } from '@bookone/db';
import {
  GUARD_WORDS,
  companyStatus,
  overallStatus,
  parseWaiver,
  waiverProblem,
  type HealthStatus,
  type Waiver,
} from '@/lib/coreguard-labels';

/** Reads for Control Room → Health check (guide §6.7). Callers check isPlatformAdmin() first. */

type Row = Record<string, unknown>;
async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  return (await platformDb().execute(query)) as unknown as Row[];
}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (v == null ? '' : String(v));
const when = (v: unknown): string | null => (v == null ? null : new Date(v as string | Date).toISOString());

export type CompanyHealth = {
  id: string;
  name: string;
  status: HealthStatus;
  lastCompleteAt: string | null;
  critical: number;
  high: number;
  warning: number;
  knownGaps: number;
};

async function companies(tenantId: string | null): Promise<CompanyHealth[]> {
  const now = new Date();
  const found = await rows(sql`
    SELECT t.id, t.name, l.status AS latest_run, c.at AS complete_at,
           CASE WHEN l.run_id IS NOT NULL THEN coreguard.tenant_status(t.id, l.run_id) END AS live,
           f.critical, f.high, f.warning, f.known_gaps
      FROM coreguard.list_tenants() t
      LEFT JOIN LATERAL (SELECT run_id, status FROM coreguard.tenant_runs WHERE tenant_id = t.id ORDER BY started_at DESC LIMIT 1) l ON true
      LEFT JOIN LATERAL (
        SELECT max(tr.finished_at) AS at FROM coreguard.tenant_runs tr JOIN coreguard.runs r ON r.id = tr.run_id
         WHERE tr.tenant_id = t.id AND r.kind IN ('sentinel_full', 'sentinel_tenant') AND tr.status <> 'check_failed' AND tr.checks_error = 0) c ON true
      LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE status = 'open' AND severity = 'critical')::int AS critical,
               count(*) FILTER (WHERE status = 'open' AND severity = 'high')::int AS high,
               count(*) FILTER (WHERE status = 'open' AND severity IN ('warning', 'info'))::int AS warning,
               count(*) FILTER (WHERE status = 'waived')::int AS known_gaps
          FROM coreguard.findings WHERE tenant_id = t.id AND status <> 'resolved') f ON true
     WHERE ${tenantId}::text IS NULL OR t.id::text = ${tenantId}::text
     ORDER BY t.name`);
  return found.map((r) => ({
    id: str(r.id),
    name: str(r.name),
    status: companyStatus({
      live: r.live ? str(r.live) : null,
      latestRun: r.latest_run ? str(r.latest_run) : null,
      lastCompleteAt: r.complete_at ? new Date(r.complete_at as string) : null,
      now,
    }),
    lastCompleteAt: when(r.complete_at),
    critical: Number(r.critical),
    high: Number(r.high),
    warning: Number(r.warning),
    knownGaps: Number(r.known_gaps),
  }));
}

export async function getCompanyHealth(tenantId: string): Promise<CompanyHealth | null> {
  if (!UUID.test(tenantId)) return null;
  return (await companies(tenantId))[0] ?? null;
}

export type Finding = {
  id: string;
  tenantId: string | null;
  companyName: string | null;
  checkId: string;
  revision: number;
  area: string;
  title: string;
  explain: string;
  remediation: string;
  severity: string;
  status: string;
  message: string;
  differenceCents: string | null;
  subject: Record<string, unknown>;
  waiverId: string | null;
  waiverExpires: string | null;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  acknowledgeNote: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrences: number;
  resolvedAt: string | null;
};

/** CoreGuard's checks on itself are not in the registry (guide Step 11 adds CG-P05 there). */
const SELF_CHECKS: Record<string, { title: string; explain: string; remediation: string }> = {
  'CG-P05': {
    title: 'CoreGuard is behind',
    explain: 'A company has not been checked completely in 26 hours, or the CoreGuard worker is not running properly.',
    remediation: 'Look at the bookone-coreguard container logs in Portainer.',
  },
  'CG-RUNTIME-ERROR': {
    title: 'A check cannot run',
    explain: 'The same check failed to run five times in a row, so its result is unknown.',
    remediation: 'Look at the check errors in the CoreGuard results and fix the check or the data it reads.',
  },
};

function toFinding(r: Row): Finding {
  const checkId = str(r.check_id);
  const check = checkById(checkId);
  const words = check ?? SELF_CHECKS[checkId];
  return {
    id: str(r.id),
    tenantId: r.tenant_id ? str(r.tenant_id) : null,
    companyName: r.company_name ? str(r.company_name) : null,
    checkId,
    revision: Number(r.check_revision),
    area: check?.area ?? 'platform',
    title: words?.title ?? checkId,
    explain: words?.explain ?? str(r.message),
    remediation: words?.remediation ?? '',
    severity: str(r.severity),
    status: str(r.status),
    message: str(r.message),
    differenceCents: r.difference_cents == null ? null : str(r.difference_cents),
    subject: (r.subject ?? {}) as Record<string, unknown>,
    waiverId: r.waiver_id ? str(r.waiver_id) : null,
    waiverExpires: r.waiver_expires ? str(r.waiver_expires) : null,
    acknowledgedBy: r.acknowledged_at ? str(r.ack_name) || 'a super admin' : null,
    acknowledgedAt: when(r.acknowledged_at),
    acknowledgeNote: r.acknowledge_note ? str(r.acknowledge_note) : null,
    firstSeenAt: when(r.first_seen_at)!,
    lastSeenAt: when(r.last_seen_at)!,
    occurrences: Number(r.occurrences),
    resolvedAt: when(r.resolved_at),
  };
}

const FINDING = sql`
  SELECT f.id, f.tenant_id, f.check_id, f.check_revision, f.severity, f.status, f.message, f.difference_cents::text AS difference_cents, f.subject,
         f.waiver_id, f.waiver_expires::text AS waiver_expires, f.acknowledged_at, f.acknowledge_note, f.first_seen_at, f.last_seen_at,
         f.occurrences, f.resolved_at, t.name AS company_name,
         CASE WHEN f.acknowledged_by IS NOT NULL THEN (SELECT u.name FROM public.bookone_platform_list_users() u WHERE u.id = f.acknowledged_by LIMIT 1) END AS ack_name
    FROM coreguard.findings f LEFT JOIN coreguard.list_tenants() t ON t.id = f.tenant_id`;
const WORST_FIRST = sql`ORDER BY array_position(ARRAY['critical','high','warning','info'], f.severity), f.first_seen_at`;

export async function listCompanyFindings(tenantId: string): Promise<{ current: Finding[]; resolved: Finding[] }> {
  const current = await rows(sql`${FINDING} WHERE f.tenant_id = ${tenantId}::uuid AND f.status <> 'resolved' ${WORST_FIRST} LIMIT 500`);
  const resolved = await rows(
    sql`${FINDING} WHERE f.tenant_id = ${tenantId}::uuid AND f.status = 'resolved' AND f.resolved_at > now() - interval '30 days' ORDER BY f.resolved_at DESC LIMIT 100`,
  );
  return { current: current.map(toFinding), resolved: resolved.map(toFinding) };
}

export async function getFinding(id: string): Promise<{ finding: Finding; history: Array<{ at: string; outcome: string; found: number }> } | null> {
  if (!UUID.test(id)) return null;
  const [row] = await rows(sql`${FINDING} WHERE f.id = ${id}::uuid`);
  if (!row) return null;
  const finding = toFinding(row);
  const history = await rows(sql`
    SELECT recorded_at, outcome, rows_found FROM coreguard.check_results
     WHERE check_id = ${finding.checkId} AND tenant_id IS NOT DISTINCT FROM ${finding.tenantId}::uuid AND outcome <> 'not_applicable'
     ORDER BY recorded_at DESC LIMIT 20`);
  return { finding, history: history.map((h) => ({ at: when(h.recorded_at)!, outcome: str(h.outcome), found: Number(h.rows_found) })) };
}

/** What a requested or scheduled check is doing now; drives the progress line and the refresh. */
export async function getCheckActivity(tenantId: string | null): Promise<{ waiting: boolean; total: number; done: number } | null> {
  const [r] = await rows(sql`
    SELECT EXISTS (SELECT 1 FROM coreguard.run_requests WHERE (picked_at IS NULL OR EXISTS (
                     SELECT 1 FROM coreguard.jobs j WHERE j.id = job_id AND j.status IN ('queued', 'running', 'failed')))
                     AND created_at > now() - interval '1 hour'
                     AND (scope = 'all' OR ${tenantId}::uuid = tenant_id)) AS waiting,
           count(j.id)::int AS total, count(j.id) FILTER (WHERE j.status IN ('done', 'dead'))::int AS done
      FROM coreguard.runs r JOIN coreguard.jobs j ON j.kind = 'sentinel-tenant' AND j.payload->>'runId' = r.id::text
     WHERE r.status = 'running' AND r.started_at > now() - interval '6 hours' AND r.kind IN ('sentinel_full', 'sentinel_tenant')
       AND (${tenantId}::text IS NULL OR j.payload->>'tenantId' = ${tenantId}::text)`);
  const total = Number(r?.total ?? 0);
  return r?.waiting || total ? { waiting: !total, total, done: Number(r?.done ?? 0) } : null;
}

/** True while the CoreGuard worker has reported in the last 2 minutes. */
export async function getWorkerOk(): Promise<boolean> {
  const [r] = await rows(sql`SELECT COALESCE(max(last_beat_at) > now() - interval '2 minutes', false) AS ok FROM coreguard.heartbeats`);
  return Boolean(r?.ok);
}

const REPO_ROOT = path.resolve(process.cwd(), '../..');

let golden: Array<{ code: string; name: string; events: number; signedBy: string | null }> | null = null;
function goldenCompanies() {
  if (golden) return golden;
  const dir = path.join(REPO_ROOT, 'packages/coreguard/golden');
  try {
    golden = readdirSync(dir)
      .filter((d) => /^gc-\d{3}-/.test(d))
      .sort()
      .map((d) => {
        const read = (file: string) => JSON.parse(readFileSync(path.join(dir, d, file), 'utf8'));
        const scenario = read('scenario.v1.json');
        const key = read('expected.v1.json').answerKey;
        return {
          code: str(scenario.company.code),
          name: str(scenario.company.name),
          events: Array.isArray(scenario.events) ? scenario.events.length : 0,
          signedBy: key.status === 'signed' ? `${key.reviewedBy}, ${key.reviewedOn}` : null,
        };
      });
  } catch {
    return [];
  }
  return golden;
}

/** Waiver files of this build (docs/coreguard/waivers/CGW-NNNN.md) that may be used for this check today. */
export function usableWaivers(checkId: string): Waiver[] {
  const dir = path.join(REPO_ROOT, 'docs/coreguard/waivers');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
  try {
    return readdirSync(dir)
      .filter((f) => /^CGW-\d{4}\.md$/.test(f))
      .map((f) => parseWaiver(f.slice(0, -3), readFileSync(path.join(dir, f), 'utf8')))
      .filter((w) => waiverProblem(w, checkId, today) === null);
  } catch {
    return [];
  }
}

/** What the build's replay found, by company code. Empty when this build has no certificate. */
function goldenResults(value: unknown): Map<string, string> {
  const suite = Array.isArray(value) ? (value as Row[]).find((s) => s.name === 'golden') : undefined;
  const companies = Array.isArray(suite?.companies) ? (suite.companies as Row[]) : [];
  return new Map(
    companies.map((c) => [
      str(c.code),
      [
        `${Number(c.passed)} passed`,
        ...(Number(c.knownGaps) ? [`${Number(c.knownGaps)} approved differences`] : []),
        ...(Number(c.openGaps) ? [`${Number(c.openGaps)} differences to decide`] : []),
        ...(Number(c.waiting) ? [`${Number(c.waiting)} waiting for a module`] : []),
      ].join(', '),
    ]),
  );
}

function certificateSuites(value: unknown): Array<{ name: string; outcome: string; passed: number | null; detail: string }> {
  return Array.isArray(value)
    ? (value as Row[]).map((s) => ({ name: str(s.name), outcome: str(s.outcome), passed: typeof s.passed === 'number' ? s.passed : null, detail: str(s.detail) }))
    : [];
}

export async function getHealthOverview() {
  const sha = process.env.NEXT_PUBLIC_BOOKONE_BUILD ?? '';
  const list = await companies(null);
  const system = (await rows(sql`${FINDING} WHERE f.tenant_id IS NULL AND f.status <> 'resolved' ${WORST_FIRST} LIMIT 50`)).map(toFinding);
  const triggers = await rows(sql`
    SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A') AND t.tgname LIKE 'cg%'`);
  const present = new Set(triggers.map((t) => `${t.tgname}@${t.relname}`));
  const refused = new Map(
    (await rows(sql`
      SELECT status, count(*)::int AS n FROM ops_request_logs
       WHERE created_at > now() - interval '24 hours' AND status LIKE 'COREGUARD G%' GROUP BY status`)).map((r) => [str(r.status), Number(r.n)]),
  );
  const [facts] = await rows(sql`
    SELECT (SELECT count(DISTINCT txid)::int FROM coreguard.bypass_log WHERE created_at > now() - interval '24 hours') AS maintenance,
           (SELECT max(finished_at) FROM coreguard.runs WHERE kind = 'sentinel_full' AND status = 'finished') AS last_full,
           (SELECT ci_run_url FROM coreguard.certificates WHERE product_sha = ${sha}) AS certificate_url,
           EXISTS (SELECT 1 FROM coreguard.certificates WHERE product_sha = ${sha}) AS certified,
           (SELECT body->'suites' FROM coreguard.certificates WHERE product_sha = ${sha}) AS certificate_suites,
           (SELECT count(DISTINCT waiver_id)::int FROM coreguard.findings WHERE status = 'waived') AS waivers,
           (SELECT min(waiver_expires)::text FROM coreguard.findings WHERE status = 'waived') AS waiver_expires`);
  const workers = await rows(sql`
    SELECT worker_id, product_version, product_sha, coreguard_version, last_beat_at, info,
           extract(epoch FROM now() - last_beat_at)::int AS age FROM coreguard.heartbeats ORDER BY last_beat_at DESC LIMIT 5`);
  const queue = new Map((await rows(sql`SELECT status, count(*)::int AS n FROM coreguard.jobs GROUP BY status`)).map((r) => [str(r.status), Number(r.n)]));
  const results = goldenResults(facts!.certificate_suites);
  return {
    status: overallStatus(
      list.map((c) => c.status),
      system.some((f) => f.status === 'open' && (f.severity === 'critical' || f.severity === 'high')),
    ),
    companies: list,
    system,
    guards: Object.entries(GUARD_WORDS).map(([code, refuses]) => {
      const expected = MANIFEST_TRIGGERS.filter((t) => t.name.startsWith(`cg_${code.toLowerCase()}_`));
      return {
        code,
        refuses,
        present: expected.length > 0 && expected.every((t) => present.has(`${t.name}@${t.table}`)),
        rejections: refused.get(`COREGUARD ${code}`) ?? 0,
      };
    }),
    maintenanceUses: Number(facts!.maintenance),
    lastFullAt: when(facts!.last_full),
    certified: Boolean(facts!.certified),
    certificateUrl: facts!.certificate_url ? str(facts!.certificate_url) : null,
    certificateSuites: certificateSuites(facts!.certificate_suites),
    waivers: Number(facts!.waivers),
    waiverExpires: facts!.waiver_expires ? str(facts!.waiver_expires) : null,
    ledgerWriterFiles: ratchet.ledgerWriterFiles,
    coreguardVersion: COREGUARD_VERSION,
    golden: goldenCompanies().map((g) => ({ ...g, result: results.get(g.code) ?? null })),
    workers: workers.map((w) => ({
      id: str(w.worker_id),
      build: `${w.product_version} · ${str(w.product_sha).slice(0, 7)}`,
      coreguard: str(w.coreguard_version),
      age: Number(w.age),
      lab: str((w.info as Row | null)?.lab) || 'off',
    })),
    queue: {
      waiting: queue.get('queued') ?? 0,
      running: queue.get('running') ?? 0,
      retrying: queue.get('failed') ?? 0,
      givenUp: queue.get('dead') ?? 0,
    },
  };
}

export type HealthOverview = Awaited<ReturnType<typeof getHealthOverview>>;
