/**
 * CoreGuard CI gate (guide §6.5). Compares a commit range and checks rules CI-1 to CI-12.
 *
 *   pnpm coreguard:gate                     base = merge base with origin/master (or HEAD~1 when that is HEAD)
 *   npx tsx scripts/coreguard/gate.ts --base <sha> [--out gate.json]
 *
 * `evaluateGate` is pure (files come in through `input`), so every rule has a test in packages/coreguard/test/gate.test.ts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REGISTRY, validateRegistry } from '../../packages/coreguard/src/registry';
import { buildRulesetLock } from '../../packages/coreguard/src/ruleset-lock';
import { FINANCIAL_SURFACE } from '../../packages/coreguard/src/surface';
import { parseWaiver, waiverProblem } from '../../apps/web/src/lib/coreguard-labels';

const ROOT = path.resolve(__dirname, '../..');

export type RuleId = `CI-${number}`;
export type RuleResult = { rule: RuleId; outcome: 'passed' | 'failed' | 'not_applicable'; problems: string[] };
export type Ratchet = {
  checks: number;
  severities: Record<string, string>;
  tolerancesCents: Record<string, number>;
  guards: string[];
  ledgerWriterFiles: number;
  goldenScenarios: string[];
  properties: string[];
  propertyRunsCi: number;
  mutationScore: number | null;
  financialSurfaceEntries: number;
};
export type GateInput = {
  /** Files added, changed, renamed or deleted in the range. */
  changed: string[];
  /** Every tracked file at head. */
  files: string[];
  head: (file: string) => string | null;
  base: (file: string) => string | null;
  /** Commit messages of the range, for trailers. */
  messages: string;
  /** Colombo date, YYYY-MM-DD. */
  today: string;
  validIds: ReadonlySet<string>;
  registryProblems: string[];
  /** The lock as built from head; compared with the committed file. */
  builtLock: { rulesetHash: string; coreguardVersion: string };
};

const RATCHET = 'packages/coreguard/ratchet.json';
const LOCK = 'packages/coreguard/ruleset.lock.json';
const SURFACE = 'packages/coreguard/src/surface.ts';
const SEVERITY_RANK: Record<string, number> = { info: 0, warning: 1, high: 2, critical: 3 };

const lf = (text: string) => text.replace(/\r\n/g, '\n');
const isCode = (file: string) => /\.(tsx?|mjs|cjs|js|sql|sh)$/.test(file);
const isTest = (file: string) => /\.(test|spec)\.tsx?$/.test(file);
const matchesSurface = (file: string, entries: readonly string[]) =>
  entries.some((entry) => (entry.endsWith('/**') ? file.startsWith(entry.slice(0, -2)) : file === entry));
const surfaceEntries = (text: string) => [...text.matchAll(/^\s*'([^']+)',$/gm)].map((m) => m[1]!);
const trailers = (messages: string, name: string) => [...lf(messages).matchAll(new RegExp(`^${name}:[ \\t]*(\\S.*)$`, 'gm'))].map((m) => m[1]!.trim());

const compareVersions = (a: string, b: string): number => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

/** The text under "## CoreGuard impact", up to the next heading of the same level. */
export function impactSection(chg: string): string | null {
  return /^## CoreGuard impact[^\n]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(lf(chg))?.[1] ?? null;
}

/** What got weaker, as [name a waiver must cover, sentence]. */
export function weakenings(before: Ratchet, after: Ratchet): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const gone = (label: string, a: string[], b: string[]) => a.filter((x) => !b.includes(x)).forEach((x) => out.push([x, `${label} ${x} was removed`]));
  if (after.checks < before.checks) out.push(['checks', `checks ${before.checks} -> ${after.checks}`]);
  gone('check', Object.keys(before.severities), Object.keys(after.severities));
  for (const [id, severity] of Object.entries(before.severities)) {
    const now = after.severities[id];
    if (now && (SEVERITY_RANK[now] ?? -1) < (SEVERITY_RANK[severity] ?? 0)) out.push([id, `severity of ${id}: ${severity} -> ${now}`]);
  }
  for (const [id, cents] of Object.entries(after.tolerancesCents)) {
    if (cents > (before.tolerancesCents[id] ?? 0)) out.push([id, `tolerance of ${id}: ${before.tolerancesCents[id] ?? 0} -> ${cents} cents`]);
  }
  gone('guard', before.guards, after.guards);
  gone('golden scenario', before.goldenScenarios, after.goldenScenarios);
  gone('property', before.properties, after.properties);
  if (after.ledgerWriterFiles > before.ledgerWriterFiles) out.push(['ledgerWriterFiles', `ledger writer files ${before.ledgerWriterFiles} -> ${after.ledgerWriterFiles}`]);
  if (after.propertyRunsCi < before.propertyRunsCi) out.push(['propertyRunsCi', `property runs ${before.propertyRunsCi} -> ${after.propertyRunsCi}`]);
  if (before.mutationScore !== null && (after.mutationScore === null || after.mutationScore < before.mutationScore - 2)) {
    out.push(['mutationScore', `mutation score ${before.mutationScore} -> ${after.mutationScore}`]);
  }
  if (after.financialSurfaceEntries < before.financialSurfaceEntries) {
    out.push(['financialSurfaceEntries', `financial surface entries ${before.financialSurfaceEntries} -> ${after.financialSurfaceEntries}`]);
  }
  return out;
}

const LEDGER_INSERT =
  /\.insert\(\s*(transactions|journalEntries|journalLines|inventoryMovements|inventoryCostLayer\w*|settlementAllocations)\s*\)|insert\s+into\s+(transactions|journal_entries|journal_lines|inventory_movements|inventory_cost_layer\w*|settlement_allocations)\b/i;
const LEDGER_ALLOWED = /^(packages\/(ledger-core|coreguard)\/|packages\/db\/src\/archive\/restore\.ts$|scripts\/coreguard\/)/;
const MAINTENANCE_ALLOWED =
  /^(packages\/db\/migrations\/06\d_coreguard_.*\.sql|packages\/db\/src\/maintenance-db\.ts|packages\/db\/src\/archive\/restore\.ts|scripts\/coreguard\/.*|packages\/coreguard\/test\/.*|apps\/coreguard\/(src\/lab|test)\/.*)$/;

const PLATFORM_LIST = 'docs/coreguard/PLATFORM_DB_ALLOWLIST.md';
const PLATFORM_ALLOWED = /^(packages\/db\/src\/platform-db\.ts|scripts\/coreguard\/.*)$/;

export function evaluateGate(input: GateInput): RuleResult[] {
  const { head, base, files, changed } = input;
  const results: RuleResult[] = [];
  const rule = (id: RuleId, problems: string[]) => results.push({ rule: id, outcome: problems.length ? 'failed' : 'passed', problems });
  const text = (file: string) => head(file) ?? '';

  // Files on the list before or after the change count, so a change cannot take itself off the list.
  const surfaceNow = surfaceEntries(text(SURFACE));
  const surfaceBefore = surfaceEntries(base(SURFACE) ?? '');
  const touched = changed.filter((file) => matchesSurface(file, [...surfaceNow, ...surfaceBefore]));

  // CI-1
  {
    const problems: string[] = [];
    if (touched.length) {
      const records = changed.filter((f) => /^docs\/changes\/CHG-.*\.md$/.test(f) && head(f) !== null);
      const sections = records.map((f) => [f, impactSection(text(f))] as const).filter(([, section]) => section !== null);
      const found = sections.map(([file, section]) => {
        const ids = [...new Set(section!.match(/\bCG-[A-Z]+\d{2}\b|\bCG-RUNTIME-ERROR\b|\bG\d{2}\b/g) ?? [])];
        return { file, known: ids.filter((id) => input.validIds.has(id)), unknown: ids.filter((id) => !input.validIds.has(id)) };
      });
      if (!found.some((f) => f.known.length)) {
        problems.push(
          `The diff touches the financial surface (${touched.slice(0, 5).join(', ')}${touched.length > 5 ? `, and ${touched.length - 5} more` : ''}), but no CHG in the diff has a "CoreGuard impact" section naming an existing check or guard.`,
        );
      }
      for (const f of found) if (f.unknown.length) problems.push(`${f.file}: unknown check or guard ${f.unknown.join(', ')}.`);
    }
    rule('CI-1', problems);
  }

  rule('CI-2', input.registryProblems);

  // CI-3
  {
    const problems: string[] = [];
    const lock = JSON.parse(text(LOCK) || '{}') as { rulesetHash?: string; coreguardVersion?: string };
    const before = JSON.parse(base(LOCK) ?? 'null') as { rulesetHash: string; coreguardVersion: string } | null;
    if (lock.rulesetHash !== input.builtLock.rulesetHash || lock.coreguardVersion !== input.builtLock.coreguardVersion) {
      problems.push('ruleset.lock.json is out of date. Run `pnpm coreguard:lock`.');
    }
    if (before && before.rulesetHash !== input.builtLock.rulesetHash && compareVersions(input.builtLock.coreguardVersion, before.coreguardVersion) <= 0) {
      problems.push(`Checks or guards changed, but the CoreGuard version is still ${input.builtLock.coreguardVersion} (§6.6).`);
    }
    rule('CI-3', problems);
  }

  // CI-4
  {
    const problems: string[] = [];
    const before = JSON.parse(base(RATCHET) ?? 'null') as Ratchet | null;
    const after = JSON.parse(text(RATCHET) || 'null') as Ratchet | null;
    if (!after) problems.push(`${RATCHET} is missing.`);
    if (before && after) {
      const weaker = [
        ...weakenings(before, after),
        ...surfaceBefore.filter((e) => !surfaceNow.includes(e)).map((e): [string, string] => [e, `financial surface entry ${e} was removed`]),
      ];
      const waivers = trailers(input.messages, 'CoreGuard-Waiver').map((id) => {
        const body = /^CGW-\d{4}$/.test(id) ? head(`docs/coreguard/waivers/${id}.md`) : null;
        return body === null ? { id, waiver: null } : { id, waiver: parseWaiver(id, body) };
      });
      for (const w of waivers) if (!w.waiver) problems.push(`Trailer names ${w.id}, but docs/coreguard/waivers has no such file.`);
      for (const [subject, sentence] of weaker) {
        const reasons = waivers.flatMap((w) => (w.waiver ? [waiverProblem(w.waiver, subject, input.today)] : []));
        if (!reasons.includes(null)) problems.push(`${sentence} without a valid waiver${reasons.length ? ` (${reasons.join(' ')})` : ''}.`);
      }
    }
    rule('CI-4', problems);
  }

  // CI-5: a new key is fine; changing or deleting a released one needs the rule change.
  {
    const keys = changed.filter((f) => /^packages\/coreguard\/golden\/.*\/expected\.[^/]*$/.test(f) && base(f) !== null);
    const ok = trailers(input.messages, 'CoreGuard-Expected-Change').length > 0;
    rule('CI-5', keys.length && !ok ? [`Golden expected values changed without a "CoreGuard-Expected-Change" trailer: ${keys.join(', ')}.`] : []);
  }

  // CI-6
  {
    const writers = files.filter(
      (f) => /^(apps|packages|scripts)\//.test(f) && /\.tsx?$/.test(f) && !isTest(f) && !LEDGER_ALLOWED.test(f) && LEDGER_INSERT.test(text(f)),
    );
    const limit = (JSON.parse(text(RATCHET) || '{"ledgerWriterFiles":0}') as Ratchet).ledgerWriterFiles;
    rule('CI-6', writers.length > limit ? [`${writers.length} files write to the ledger; the limit is ${limit}: ${writers.join(', ')}.`] : []);
  }

  // CI-7: code only. Compose files and docs must name the variable.
  rule(
    'CI-7',
    files
      .filter((f) => isCode(f) && !MAINTENANCE_ALLOWED.test(f) && /bookone\.ledger_maintenance|MAINTENANCE_DATABASE_URL/.test(text(f)))
      .map((f) => `${f} uses the maintenance bypass.`),
  );

  rule(
    'CI-8',
    files
      .filter((f) => /^packages\/coreguard\/src\/(checks|sentinel)\//.test(f))
      .filter((f) => /(from|import|require)\s*\(?\s*['"][^'"]*(@bookone\/(accounting|ledger-core)|apps\/|packages\/(accounting|ledger-core))/.test(text(f)))
      .map((f) => `${f} imports posting or app code.`),
  );

  // CI-9: the two SQL functions live in 063; test and lab fixtures may set locks up.
  rule(
    'CI-9',
    files
      .filter((f) => isCode(f) && !isTest(f) && !/^packages\/(db\/migrations\/063_coreguard_functions\.sql|coreguard\/test\/)/.test(f))
      .filter((f) => /\.(insert|update|delete)\(\s*periodLocks\s*\)|(insert\s+into|update|delete\s+from)\s+(public\.)?"?period_locks\b/i.test(text(f)))
      .map((f) => `${f} writes period locks directly.`),
  );

  {
    const prod = /COREGUARD_LAB_ENABLED=(.*)/.exec(text('docker/docker-compose.prod.yml'))?.[1]?.trim();
    rule('CI-10', prod === '${COREGUARD_LAB_ENABLED:-0}' || prod === '0' ? [] : [`Production compose sets COREGUARD_LAB_ENABLED to ${prod ?? 'nothing'}; the default must be 0.`]);
  }

  rule(
    'CI-11',
    files
      .filter((f) => f.startsWith('packages/ledger-core/src/'))
      .flatMap((f) => [...new Set(text(f).match(/\bparseFloat\(|\bNumber\(|\btoFixed\(|\bMath\.round\(/g) ?? [])].map((m) => `${f} uses ${m}).`)),
  );

  {
    // Every use of the login that passes row-level security is listed, with the number of uses, so a new one is always a decision.
    const listed = new Map([...(text(PLATFORM_LIST) ?? '').matchAll(/^\| `([^`]+)` \| (\d+) \|/gm)].map((m) => [m[1]!, Number(m[2])]));
    const used = new Map(
      files
        .filter((f) => /^(apps|packages|scripts)\//.test(f) && isCode(f) && !isTest(f) && !PLATFORM_ALLOWED.test(f))
        .map((f): [string, number] => [f, (text(f).match(/\bplatform(Db|Sql|DatabaseUrl)\(\)|\bPLATFORM_DATABASE_URL\b/g) ?? []).length])
        .filter(([, n]) => n > 0),
    );
    rule('CI-12', [
      ...[...used].filter(([f, n]) => listed.get(f) !== n).map(([f, n]) => `${f} has ${n} uses of the platform login; ${PLATFORM_LIST} lists ${listed.get(f) ?? 0}.`),
      ...[...listed.keys()].filter((f) => !used.has(f)).map((f) => `${PLATFORM_LIST} lists ${f}, which does not use the platform login.`),
    ]);
  }
  return results;
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function pickBase(wanted: string | undefined): string {
  if (wanted && !/^0+$/.test(wanted)) return git('rev-parse', '--verify', `${wanted}^{commit}`).trim();
  const head = git('rev-parse', 'HEAD').trim();
  const merge = git('merge-base', 'origin/master', 'HEAD').trim();
  return merge === head ? git('rev-parse', 'HEAD~1').trim() : merge;
}

export function collect(baseRef?: string): { input: GateInput; baseSha: string; headSha: string } {
  const baseSha = pickBase(baseRef);
  const headSha = git('rev-parse', 'HEAD').trim();
  const split = (out: string) => out.split('\0').filter(Boolean);
  const read = new Map<string, string | null>();
  const head = (file: string) => {
    if (!read.has(file)) read.set(file, existsSync(path.join(ROOT, file)) ? lf(readFileSync(path.join(ROOT, file), 'utf8')) : null);
    return read.get(file)!;
  };
  const detectors = split(git('ls-files', '-z', 'packages/coreguard/test/detectors')).map((f) => path.basename(f, '.test.ts'));
  const ratchet = JSON.parse(head(RATCHET)!) as Ratchet;
  return {
    baseSha,
    headSha,
    input: {
      changed: split(git('diff', '--name-only', '--no-renames', '-z', baseSha, 'HEAD')),
      files: split(git('ls-files', '-z')),
      head,
      base: (file) => {
        try {
          return lf(git('show', `${baseSha}:${file}`));
        } catch {
          return null;
        }
      },
      messages: git('log', '--format=%B', `${baseSha}..HEAD`),
      today: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' }),
      // CG-P05 and CG-RUNTIME-ERROR are recorded by the worker, not by the registry.
      validIds: new Set([...REGISTRY.map((c) => c.id), ...ratchet.guards, 'CG-P05', 'CG-RUNTIME-ERROR']),
      registryProblems: validateRegistry(REGISTRY, detectors),
      builtLock: buildRulesetLock(ROOT),
    },
  };
}

function main(): void {
  const arg = (name: string) => {
    const at = process.argv.indexOf(name);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  const { input, baseSha, headSha } = collect(arg('--base'));
  const rules = evaluateGate(input);
  const passed = rules.every((r) => r.outcome !== 'failed');
  console.log(`CoreGuard gate ${baseSha.slice(0, 7)}..${headSha.slice(0, 7)}: ${input.changed.length} files changed, ${surfaceCount(input)} on the financial surface (${FINANCIAL_SURFACE.length} entries)`);
  for (const r of rules) {
    console.log(`${r.rule.padEnd(6)} ${r.outcome}`);
    for (const p of r.problems) console.log(`       ${p}`);
  }
  const out = arg('--out');
  if (out) writeFileSync(out, `${JSON.stringify({ baseSha, headSha, passed, rules }, null, 2)}\n`);
  if (!passed) process.exit(1);
}

const surfaceCount = (input: GateInput) => input.changed.filter((f) => matchesSurface(f, FINANCIAL_SURFACE)).length;

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) main();
