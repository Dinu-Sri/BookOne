import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Everything push-additive.ts and init-db.ts read. */
export const SCHEMA_SOURCES = [
  'packages/db/src/schema',
  'packages/db/migrations',
  'packages/db/drizzle.config.ts',
  'packages/db/src/push-filter.ts',
  'packages/db/src/run-tool.ts',
  'packages/db/scripts/push-additive.ts',
  'scripts/init-db.ts',
];

/** One value for the whole schema of this version. The same value as last time means there is nothing to update. */
export function schemaFingerprint(root: string): string {
  const files = SCHEMA_SOURCES.flatMap((source) =>
    statSync(path.join(root, source)).isDirectory()
      ? (readdirSync(path.join(root, source), { recursive: true }) as string[])
          .map((f) => `${source}/${f.replace(/\\/g, '/')}`)
          .filter((f) => statSync(path.join(root, f)).isFile())
      : [source],
  ).sort();
  const hash = createHash('sha256');
  for (const file of files) hash.update(`${file}\0${readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')}\0`);
  return hash.digest('hex');
}
