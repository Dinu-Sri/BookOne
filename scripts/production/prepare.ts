/**
 * Prepares the production database before the web app starts (service `prepare` of docker/docker-compose.prod.yml):
 * makes the logins, hands the tables to bookone_owner once, and updates the schema as bookone_owner. The web app starts only
 * when this ends well, and never holds the superuser's or the owner's password.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { schemaFingerprint } from './fingerprint';
import { LOGIN_PASSWORDS, loginStatements, passwordProblems } from './logins';

const ROOT = path.resolve(__dirname, '../..');

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

const COMPARE = ['packages/db', 'scripts/push-additive.ts'] as const;
const MIGRATE = ['.', 'scripts/init-db.ts'] as const;

function updateSchema(as: string, url: string, appUrl: string, steps: readonly (readonly [string, string])[] = [COMPARE, MIGRATE]) {
  for (const [dir, file] of steps) {
    console.log(`Schema update as ${as}: ${path.basename(file)}`);
    const run = spawnSync('pnpm', ['--dir', dir, 'exec', 'tsx', file], {
      cwd: ROOT,
      stdio: 'inherit',
      // PGOPTIONS is read by push-additive only: its hundreds of catalog queries take a sixth of the time in the written join order.
      env: { ...process.env, DATABASE_URL: appUrl, MIGRATION_DATABASE_URL: url, PGOPTIONS: '-c jit=off -c join_collapse_limit=1' },
    });
    if (run.status !== 0) throw new Error(`${file} failed as ${as}. The new version does not start; the message is above.`);
  }
}

async function main() {
  const database = need('DB_NAME');
  const host = process.env.DB_HOST?.trim() || 'postgres';
  const admin = need('DB_USER');
  const passwords = Object.fromEntries(Object.entries(LOGIN_PASSWORDS).map(([login, name]) => [login, need(name)]));
  const bad = passwordProblems({ ...passwords, [`${admin} (the superuser)`]: need('DB_PASSWORD') });
  if (bad.length) throw new Error(bad.join('\n'));
  const url = (login: string, password: string) => `postgres://${login}:${password}@${host}:5432/${encodeURIComponent(database)}`;
  const adminUrl = url(encodeURIComponent(admin), need('DB_PASSWORD'));
  const appUrl = url('bookone_app', passwords.bookone_app!);
  const statements = loginStatements(readFileSync(path.join(ROOT, 'scripts/coreguard/create-db-logins.sql'), 'utf8'), database, passwords);

  const sql = postgres(adminUrl, { max: 1, connect_timeout: 30, onnotice: () => {} });
  try {
    // datacl is empty until section 3 has run in this database: a new one, or one just restored from a backup.
    const [state] = await sql`
      SELECT coalesce((SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = to_regclass('public.tenants')), '') AS owner,
             d.datacl IS NULL AS fresh, coalesce(shobj_description(d.oid, 'pg_database'), '') AS note
        FROM pg_database d WHERE d.datname = current_database()`;
    const handOver = state!.owner !== 'bookone_owner' || state!.fresh;
    // The login groups of section 1 and 2 come with migration 060, so a new database gets its schema first.
    if (state!.owner !== 'bookone_owner') updateSchema(admin, adminUrl, appUrl);
    await sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL lock_timeout = '60s'`);
      await tx.unsafe(statements.roles);
      // Hundreds of "already exists, skipping" lines would hide a real message in the log.
      await tx.unsafe('ALTER ROLE bookone_owner SET client_min_messages = warning');
      if (handOver) await tx.unsafe(statements.rights);
    });
    console.log(handOver ? 'Logins made and tables handed to bookone_owner.' : 'Logins are up to date.');

    // The app is closed while this runs. Comparing every table takes minutes, so a version that changes nothing in the schema
    // skips that step; the migrations always run, and CoreGuard keeps their record. The note is on the database itself and is
    // not part of a backup: a restored database always gets both steps.
    const note = `BookOne schema ${schemaFingerprint(ROOT)}`;
    const same = !handOver && state!.note === note;
    if (same) console.log('The schema has not changed since the last update.');
    updateSchema('bookone_owner', url('bookone_owner', passwords.bookone_owner!), appUrl, same ? [MIGRATE] : [COMPARE, MIGRATE]);
    if (!same) await sql.unsafe(`COMMENT ON DATABASE "${database.replace(/"/g, '""')}" IS '${note}'`);
  } finally {
    await sql.end({ timeout: 5 });
  }
  console.log('The database is ready.');
}

main().catch((error: unknown) => {
  // Messages of this file and of PostgreSQL; neither holds a password.
  console.error(`PREPARE FAILED: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
});
