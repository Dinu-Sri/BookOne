/** Writes packages/coreguard/ruleset.lock.json (guide §6.5 CI-3).  pnpm coreguard:lock */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRulesetLock } from '../../packages/coreguard/src/ruleset-lock';

const ROOT = path.resolve(__dirname, '../..');
const lock = buildRulesetLock(ROOT);
writeFileSync(path.join(ROOT, 'packages/coreguard/ruleset.lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
console.log(`ruleset.lock.json: ${Object.keys(lock.checks).length} checks, ${Object.keys(lock.guards).length} guard migrations, ${lock.rulesetHash.slice(0, 12)}`);
