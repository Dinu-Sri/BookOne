/**
 * Ruleset lock (guide §6.5 CI-3, §6.6): one hash per check and per guard migration, one for
 * the check sources, and one for the whole ruleset.
 * `pnpm coreguard:lock` writes it to packages/coreguard/ruleset.lock.json. Line endings don't affect the hashes.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { REGISTRY } from './registry';
import type { CheckDefinition } from './types';
import { COREGUARD_VERSION } from './version';

export type RulesetLock = {
  coreguardVersion: string;
  rulesetHash: string;
  sourceHash: string;
  checks: Record<string, { revision: number; severity: string; hash: string }>;
  guards: Record<string, string>;
};

const sha256 = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

export function buildRulesetLock(root: string, checks: readonly CheckDefinition[] = REGISTRY): RulesetLock {
  const lockedChecks = Object.fromEntries(
    [...checks]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => [
        c.id,
        {
          revision: c.revision,
          severity: c.severity,
          hash: sha256(
            JSON.stringify([c.id, c.revision, c.area, c.severity, c.scope, c.cadence, c.appliesWhen ?? null, c.sql.replace(/\r\n/g, '\n')]),
          ),
        },
      ]),
  );
  const dir = path.join(root, 'packages/db/migrations');
  const guards = Object.fromEntries(
    readdirSync(dir)
      .filter((name) => /^\d+_coreguard_.*\.sql$/.test(name))
      .sort()
      .map((name) => [name, sha256(readFileSync(path.join(dir, name), 'utf8'))]),
  );
  // Source text (not compiled functions, which differ per transpiler) covers subjectKey, toFinding and the shared helpers.
  const src = path.join(root, 'packages/coreguard/src');
  const sources = [
    ...readdirSync(path.join(src, 'checks'), { recursive: true, encoding: 'utf8' }).map((name) => `checks/${name.replace(/\\/g, '/')}`),
    'constants.ts',
    'guards/manifest.ts',
    'money.ts',
    'sql/live.ts',
    'sql/profit-lines.ts',
  ]
    .filter((name) => name.endsWith('.ts'))
    .sort();
  const sourceHash = sha256(sources.map((name) => `${name}\n${readFileSync(path.join(src, name), 'utf8')}`).join('\n'));
  return {
    coreguardVersion: COREGUARD_VERSION,
    rulesetHash: sha256(JSON.stringify([lockedChecks, guards, sourceHash])),
    sourceHash,
    checks: lockedChecks,
    guards,
  };
}
