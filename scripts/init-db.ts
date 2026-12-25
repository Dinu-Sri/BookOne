/**
 * Production startup: apply SQL migrations only.
 * Demo / bootstrap seed is NOT run here (use packages/db seed scripts manually if needed).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

// The schema updates run on the owner login when the stack has one (guide Step 12); the app itself uses DATABASE_URL.
const DATABASE_URL = process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('ERROR: DATABASE_URL is not set.');
  process.exit(1);
}

function productVersion(): string | null {
  for (const candidate of ['/app/VERSION', join(process.cwd(), 'VERSION')]) {
    try {
      if (existsSync(candidate)) return readFileSync(candidate, 'utf-8').trim() || null;
    } catch {
      // try the next location
    }
  }
  return null;
}

async function init() {
  console.log('--- SQL migrations only (no seed) ---');

  const sql = postgres(DATABASE_URL!, { max: 1 });
  // CoreGuard (guide Step 2): every file's outcome is recorded per boot in coreguard.migration_runs.
  const bootId = randomUUID();
  const version = productVersion();
  const record = async (file: string, outcome: 'applied' | 'skipped' | 'failed', message: string | null) => {
    try {
      await sql`INSERT INTO coreguard.migration_runs (boot_id, file, outcome, message, product_version)
                VALUES (${bootId}, ${file}, ${outcome}, ${message}, ${version})`;
    } catch {
      // The table does not exist until 060 has run.
    }
  };
  const dockerMigrationDir = '/app/packages/db/migrations';
  const migrationDir = existsSync(dockerMigrationDir)
    ? dockerMigrationDir
    : join(process.cwd(), 'packages/db/migrations');

  for (const file of readdirSync(migrationDir).filter((name) => name.endsWith('.sql')).sort()) {
    try {
      const migrationSql = readFileSync(join(migrationDir, file), 'utf-8');
      await sql.unsafe(migrationSql);
      console.log(`Applied ${file}.`);
      await record(file, 'applied', null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (
        msg.includes('already exists') ||
        msg.includes('already a policy') ||
        msg.includes('duplicate') ||
        msg.includes('does not exist')
      ) {
        console.log(`${file} skipped:`, msg.split('\n')[0]);
        await record(file, 'skipped', msg.split('\n')[0] ?? null);
      } else {
        console.error(`${file} FAILED:`, msg);
        await record(file, 'failed', msg);
        await sql.end();
        process.exit(1);
      }
    }
  }
  // The checks must read every table. 060 grants the right on the tables of its moment only, so a table a later file adds
  // was unreadable until the next start, and the checks that read it failed for every company.
  try {
    await sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO coreguard_reader`;
    await sql`GRANT SELECT ON ALL TABLES IN SCHEMA coreguard TO coreguard_reader, coreguard_writer`;
  } catch (e) {
    console.warn('Could not let the CoreGuard checks read every table:', e instanceof Error ? e.message : 'unknown error');
  }
  // CG-P03 judges the login the web app uses. Only its name is stored.
  try {
    const login = decodeURIComponent(new URL(process.env.DATABASE_URL || DATABASE_URL!).username);
    await sql`INSERT INTO coreguard.app_logins (kind, login_role) VALUES ('web', ${login})
              ON CONFLICT (kind) DO UPDATE SET login_role = EXCLUDED.login_role, seen_at = now()`;
  } catch (e) {
    console.warn('Could not record the web login for CG-P03:', e instanceof Error ? e.message : 'unknown error');
  }
  await sql.end();

  console.log('Migrations complete (no seed data).');
  process.exit(0);
}

init();
