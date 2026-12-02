/**
 * Sentinel command line (guide Step 3). Read-only: every check runs in a READ ONLY transaction and nothing is recorded.
 *
 *   pnpm coreguard:sentinel --db <url> (--tenant <id> | --all) [--json]
 *
 * --all runs every company plus the platform checks (CG-P..). Exit code: 0 no findings, 1 findings,
 * 2 a check could not run or the arguments are wrong.
 */
import postgres from 'postgres';
import { REGISTRY } from '../../packages/coreguard/src/registry';
import { loadTenantContext, runChecks, summarize, type CheckResult, type TenantRunResult } from '../../packages/coreguard/src/sentinel/run-tenant';
import { COREGUARD_VERSION } from '../../packages/coreguard/src/version';

const USAGE = 'Usage: pnpm coreguard:sentinel --db <url> (--tenant <id> | --all) [--json]';

export type CliArgs = { db: string; tenant: string | null; json: boolean };

export function parseArgs(argv: readonly string[]): CliArgs {
  const args = argv.filter((a) => a !== '--');
  let db = '';
  let tenant: string | null = null;
  let all = false;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--db') db = args[(i += 1)] ?? '';
    else if (a === '--tenant') tenant = args[(i += 1)] ?? '';
    else if (a === '--all') all = true;
    else if (a === '--json') json = true;
    else throw new Error(`Unknown argument ${a}. ${USAGE}`);
  }
  if (!db) throw new Error(`--db is required. ${USAGE}`);
  if (all === (tenant !== null)) throw new Error(`Choose either --tenant or --all. ${USAGE}`);
  if (tenant !== null && !/^[0-9a-f-]{36}$/i.test(tenant)) throw new Error('--tenant must be a company id (uuid).');
  return { db, tenant, json };
}

const describeRun = (tenantId: string | null, results: CheckResult[], startedAt: string): TenantRunResult => ({
  tenantId,
  status: 'not_recorded',
  results,
  startedAt,
  finishedAt: new Date().toISOString(),
});

export async function runSentinel(args: CliArgs): Promise<{ runs: TenantRunResult[]; findings: number; errors: number }> {
  const sql = postgres(args.db, { max: 1, onnotice: () => {}, connect_timeout: 10 });
  try {
    const runs: TenantRunResult[] = [];
    const known = (await sql`SELECT id FROM coreguard.list_tenants() ORDER BY id`).map((r) => String(r.id));
    if (args.tenant && !known.includes(args.tenant.toLowerCase())) throw new Error(`Company ${args.tenant} was not found.`);
    if (!args.tenant) {
      const startedAt = new Date().toISOString();
      runs.push(describeRun(null, await runChecks(sql, null, REGISTRY.filter((c) => c.scope === 'platform')), startedAt));
    }
    const tenantChecks = REGISTRY.filter((c) => c.scope === 'tenant');
    for (const id of args.tenant ? [args.tenant.toLowerCase()] : known) {
      const startedAt = new Date().toISOString();
      runs.push(describeRun(id, await runChecks(sql, id, tenantChecks, await loadTenantContext(sql, id)), startedAt));
    }
    const results = runs.flatMap((r) => r.results);
    return {
      runs,
      findings: results.reduce((n, r) => n + r.findings.length, 0),
      errors: results.filter((r) => r.outcome === 'error').length,
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const { runs, findings, errors } = await runSentinel(args);
  if (args.json) {
    console.log(JSON.stringify({ coreguardVersion: COREGUARD_VERSION, findings, errors, runs }, null, 2));
  } else {
    for (const run of runs) console.log(summarize({ ...run, status: 'not_recorded' }));
    console.log(`CoreGuard ${COREGUARD_VERSION}: ${runs.filter((r) => r.tenantId).length} companies, ${findings} findings, ${errors} checks that could not run`);
  }
  return errors ? 2 : findings ? 1 : 0;
}

if (/sentinel-cli\.ts$/.test(process.argv[1] ?? '')) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 2;
    });
}
