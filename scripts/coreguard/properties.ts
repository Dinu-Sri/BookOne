/**
 * Guide Step 10: the property tests on a disposable PostgreSQL, 200 runs per property unless COREGUARD_PROPERTY_RUNS says otherwise.
 *
 *   pnpm coreguard:properties [-t "properties P05"]
 *
 * DATABASE_URL must be a local test database. COREGUARD_PROPERTY_SEED repeats a failure, COREGUARD_PROPERTY_SHRINK=1 makes it smaller.
 */
import { spawnSync } from 'node:child_process';
import { assertDisposableDatabaseUrl } from './allowlist';
import { createAppLogins, testEnv } from './app-logins';

const win = process.platform === 'win32';
function run(command: string, args: string[], env: Record<string, string>): void {
  const result = spawnSync(command, win ? args.map((a) => (a.includes(' ') || a.includes('|') ? `"${a}"` : a)) : args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    shell: win,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function main(): Promise<void> {
  const admin = process.env.DATABASE_URL ?? '';
  assertDisposableDatabaseUrl(admin);
  run('pnpm', ['--dir', 'packages/db', 'exec', 'tsx', 'scripts/push-additive.ts'], {});
  run('npx', ['tsx', 'scripts/init-db.ts'], {});
  const logins = await createAppLogins(admin);
  run('pnpm', ['--filter', '@bookone/auth', 'exec', 'vitest', 'run', 'test/coreguard-properties-postgres.test.ts', ...process.argv.slice(2)], testEnv(admin, logins));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
