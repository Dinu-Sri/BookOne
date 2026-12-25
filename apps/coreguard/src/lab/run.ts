/**
 * CoreGuard lab (guide §6.4): runs the suites on a disposable PostgreSQL and writes the certificate of this commit.
 *
 *   pnpm coreguard:lab [--gate gate.json] [--certificate coreguard-certificate.json]
 *
 * DATABASE_URL must be a local test database (scripts/coreguard/allowlist.ts refuses anything else).
 * Exit code 1 when a suite failed, or when --certificate was asked for and cannot be given.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import postgres from 'postgres';
import { assertDisposableDatabaseUrl } from '../../../../scripts/coreguard/allowlist';
import { createAppLogins, testEnv } from '../../../../scripts/coreguard/app-logins';
import { runSentinel } from '../../../../scripts/coreguard/sentinel-cli';
import { loadIdentity } from '../config';
import { missingRules, presentRules, readMigrations, writtenRules } from './written-rules';
import { certificateProblems, goldenSuites, suiteFromVitest, type Certificate, type GateReport, type GoldenReport, type Suite } from './certificate';

const ROOT = path.resolve(__dirname, '../../../..');
const work = mkdtempSync(path.join(tmpdir(), 'coreguard-lab-'));

function run(command: string, args: string[], env: Record<string, string> = {}): boolean {
  console.log(`\n> ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' });
  return result.status === 0;
}

function vitest(name: string, filters: string[], pkg = '@bookone/coreguard', env: Record<string, string> = {}): Suite {
  const out = path.join(work, `${name}.json`);
  run('pnpm', ['--filter', pkg, 'exec', 'vitest', 'run', ...filters, '--reporter=default', '--reporter=json', `--outputFile.json=${out}`], {
    COREGUARD_REQUIRE_POSTGRES: '1',
    ...env,
  });
  return suiteFromVitest(name, existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null);
}

/** The 12 golden companies through the real actions, on the restricted login of Step 12. The pilot has migrated this database. */
async function golden(baseUrl: string): Promise<[Suite, Suite]> {
  const logins = await createAppLogins(baseUrl);
  const report = path.join(work, 'golden-report.json');
  const suite = vitest('golden', ['test/coreguard-golden-postgres.test.ts'], '@bookone/auth', {
    ...testEnv(baseUrl, logins),
    GOLDEN_REPORT: report,
  });
  return goldenSuites(suite, existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')) as GoldenReport) : null);
}

/** Tables the login of the checks may not read. */
async function unreadableTables(sql: postgres.Sql): Promise<string[]> {
  const rows = await sql`
    SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v') AND n.nspname IN ('public', 'coreguard') AND NOT has_table_privilege('coreguard_reader', c.oid, 'SELECT')
    ORDER BY 1`;
  return rows.map((r) => String(r.name));
}

/**
 * Fresh database: push-additive and every migration as the first start does them, then the Step 12 logins, then everything again
 * on the owner login as later starts do. The platform checks must find nothing.
 */
async function migrate(baseUrl: string): Promise<Suite> {
  const name = 'cg_lab_migrate_test';
  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${name}`);
    const env = { DATABASE_URL: url.toString() };
    const ok =
      run('pnpm', ['--dir', 'packages/db', 'exec', 'tsx', 'scripts/push-additive.ts'], env) &&
      run('npx', ['tsx', 'scripts/init-db.ts'], env);
    if (!ok) return { name: 'migrate', outcome: 'failed', detail: 'A migration step failed.' };
    // After the very first start, before any login exists: a check that cannot read its table says nothing about the books.
    const first = postgres(url.toString(), { max: 1, onnotice: () => {} });
    const unreadable = await unreadableTables(first).finally(() => first.end({ timeout: 5 }));
    if (unreadable.length) {
      return { name: 'migrate', outcome: 'failed', detail: `The checks cannot read ${unreadable.length} tables after the first start: ${unreadable.slice(0, 5).join(', ')}.` };
    }
    const logins = await createAppLogins(url.toString());
    const later = { DATABASE_URL: logins.appUrl, MIGRATION_DATABASE_URL: logins.ownerUrl };
    const again = run('pnpm', ['--dir', 'packages/db', 'exec', 'tsx', 'scripts/push-additive.ts'], later) && run('npx', ['tsx', 'scripts/init-db.ts'], later);
    if (!again) return { name: 'migrate', outcome: 'failed', detail: 'A migration step failed.' };
    // Every rule written in a migration must be in the database a first start makes (roadmap item 21).
    const fresh = postgres(url.toString(), { max: 1, onnotice: () => {} });
    const missing = missingRules(writtenRules(readMigrations(ROOT)), await presentRules(fresh).finally(() => fresh.end({ timeout: 5 })));
    if (missing.length) {
      console.error(missing.join('\n'));
      return { name: 'migrate', outcome: 'failed', detail: `${missing.length} rules written in a migration are not in the database.` };
    }
    const { findings, errors } = await runSentinel({ db: url.toString(), tenant: null, json: false });
    return findings || errors
      ? { name: 'migrate', outcome: 'failed', detail: `${findings} findings and ${errors} errors after the migrations.` }
      : { name: 'migrate', outcome: 'passed', detail: 'Fresh schema, migrations twice (the second time on the owner login), every written rule present, platform checks clean.' };
  } catch (error) {
    return { name: 'migrate', outcome: 'failed', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
    await admin.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  const arg = (flag: string) => {
    const at = process.argv.indexOf(flag);
    return at < 0 ? null : (process.argv[at + 1] ?? null);
  };
  const databaseUrl = process.env.DATABASE_URL ?? '';
  assertDisposableDatabaseUrl(databaseUrl);

  const suites: Suite[] = [
    await migrate(databaseUrl),
    vitest('guards', ['test/guards.postgres.test.ts']),
    vitest('flows', ['test/flows.postgres.test.ts']),
    vitest('detectors', ['test/detectors']),
    // The browser lane has its own job; GITHUB_ACTIONS would otherwise switch it on here too.
    run('pnpm', ['coreguard:pilot'], { COREGUARD_PILOT: '1', COREGUARD_PILOT_BROWSER: '0', GITHUB_ACTIONS: '', COREGUARD_REQUIRE_POSTGRES: '1' })
      ? { name: 'pilot', outcome: 'passed' }
      : { name: 'pilot', outcome: 'failed' },
    { name: 'browser', outcome: 'blocked', detail: 'Runs in the AgentBridge CoreGuard job of the image workflow, which the images also need.' },
    ...(await golden(databaseUrl)),
    { name: 'properties', outcome: 'blocked', detail: 'Run in the CoreGuard properties jobs of the image workflow, 200 runs each, which the images also need.' },
  ];

  console.log('\nCoreGuard lab');
  for (const s of suites) console.log(`${s.name.padEnd(18)} ${s.outcome.padEnd(8)} ${s.passed !== undefined ? `${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped` : ''} ${s.detail ?? ''}`);

  let failed = suites.some((s) => s.outcome === 'failed');
  const target = arg('--certificate');
  if (target) {
    const gateFile = arg('--gate');
    const gate = gateFile && existsSync(gateFile) ? (JSON.parse(readFileSync(gateFile, 'utf8')) as GateReport) : null;
    const identity = loadIdentity();
    const problems = certificateProblems(identity.productSha, suites, gate);
    if (problems.length || !gate) {
      console.error(`No certificate: ${problems.join(' ')}`);
      failed = true;
    } else {
      const certificate: Certificate = { ...identity, ciRunUrl: process.env.CI_RUN_URL || null, createdAt: new Date().toISOString(), body: { suites, gate } };
      writeFileSync(target, `${JSON.stringify(certificate, null, 2)}\n`);
      console.log(`Certificate written to ${target}.`);
    }
  }
  rmSync(work, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
