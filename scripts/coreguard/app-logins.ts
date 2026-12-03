/**
 * Creates the Step 12 logins on a disposable test database by running section 6 of create-db-logins.sql, the same
 * statements the owner runs. The test roles have their own names, so a shared PostgreSQL server's real logins are never touched.
 *
 *   npx tsx scripts/coreguard/app-logins.ts   (DATABASE_URL = the test database's superuser; prints the new URLs)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { assertDisposableDatabaseUrl } from './allowlist';

const TEST_PASSWORD = 'cg-test-only-not-a-secret';
const NAMES = { owner: 'cg_web_owner', app: 'cg_web_app', platform: 'cg_web_platform' } as const;

export type AppLogins = { names: typeof NAMES; ownerUrl: string; appUrl: string; platformUrl: string };

/** Section 6 of the owner's script, ready for a test database. */
export function stepTwelveSql(database: string): string {
  const file = readFileSync(path.join(__dirname, 'create-db-logins.sql'), 'utf8').replace(/\r\n/g, '\n');
  const section = /\n-- 6\. [\s\S]*?(?=\n-- 7\. )/.exec(file)?.[0];
  if (!section) throw new Error('create-db-logins.sql has no section 6.');
  return section
    .replace(/CREATE ROLE (bookone_\w+)\s+LOGIN ([^;]*);/g, (_, role: string, options: string) => {
      const group = /IN ROLE (\w+)/.exec(options)?.[1];
      const plain = options.replace(/\s*IN ROLE \w+/, '');
      return `DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF; END $r$;
ALTER ROLE ${role} LOGIN ${plain};${group ? `\nGRANT ${group} TO ${role};` : ''}`;
    })
    .replace(/<password>/g, TEST_PASSWORD)
    .replace(/<DB_NAME>/g, `"${database.replace(/"/g, '""')}"`)
    .replace(/^.*\bTO bookone_maintenance;$/m, '')
    .replace(/\bbookone_(owner|app|platform)\b(?!_)/g, (_, kind: keyof typeof NAMES) => NAMES[kind]);
}

export async function createAppLogins(adminUrl: string): Promise<AppLogins> {
  const url = assertDisposableDatabaseUrl(adminUrl);
  const sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      // Roles belong to the whole server: two test runs must not create them at the same time.
      await tx`SELECT pg_advisory_xact_lock(hashtext('coreguard-app-logins'))`;
      await tx.unsafe(stepTwelveSql(decodeURIComponent(url.pathname.slice(1))));
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
  return loginsFor(adminUrl);
}

/** For a test: the logins pnpm coreguard:pilot has made already, or new ones when the test runs alone. Making them locks every table. */
export async function ensureAppLogins(adminUrl: string): Promise<AppLogins> {
  return process.env.COREGUARD_ADMIN_DATABASE_URL ? loginsFor(adminUrl) : createAppLogins(adminUrl);
}

function loginsFor(adminUrl: string): AppLogins {
  const as = (name: string) => {
    const u = new URL(adminUrl);
    u.username = name;
    u.password = TEST_PASSWORD;
    return u.toString();
  };
  return { names: NAMES, ownerUrl: as(NAMES.owner), appUrl: as(NAMES.app), platformUrl: as(NAMES.platform) };
}

/** The settings for tests that run the real actions on the restricted login. */
export const testEnv = (adminUrl: string, logins: AppLogins): Record<string, string> => ({
  DATABASE_URL: logins.appUrl,
  PLATFORM_DATABASE_URL: logins.platformUrl,
  COREGUARD_ADMIN_DATABASE_URL: adminUrl,
  MAINTENANCE_DATABASE_URL: adminUrl,
  COREGUARD_PILOT: '1',
});

if (/app-logins\.ts$/.test(process.argv[1] ?? '')) {
  createAppLogins(process.env.DATABASE_URL ?? '')
    .then((l) => console.log(`DATABASE_URL=${l.appUrl}\nPLATFORM_DATABASE_URL=${l.platformUrl}\nMIGRATION_DATABASE_URL=${l.ownerUrl}`))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
