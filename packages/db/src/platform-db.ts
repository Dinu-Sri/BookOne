import 'server-only';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { withAmbientTransactions } from './ambient-transaction';
import * as schema from './schema';

/**
 * CoreGuard platform connection (guide Step 12): the login `bookone_platform`, which passes row-level security.
 *
 * Only for code that must work across companies or before a company is known: Control Room, sign-in lookups and creating
 * companies. Every file that calls platformDb() or platformSql() is listed in docs/coreguard/PLATFORM_DB_ALLOWLIST.md (gate CI-12).
 * Company data belongs in withTenantContext() and db().
 *
 * Uses PLATFORM_DATABASE_URL, or DATABASE_URL on a stack that has no separate logins yet.
 * It is another connection: inside db().transaction() it would not see the uncommitted rows and could wait for them forever.
 */
const globalForPlatform = globalThis as unknown as {
  platformDb: ReturnType<typeof drizzle<typeof schema>> | undefined;
  platformClient: ReturnType<typeof postgres> | undefined;
};

export function platformDatabaseUrl(): string | undefined {
  return process.env.PLATFORM_DATABASE_URL?.trim() || process.env.DATABASE_URL;
}

/** Raw postgres.js client on the platform login. */
export function platformSql(): ReturnType<typeof postgres> {
  if (!globalForPlatform.platformClient) {
    const url = platformDatabaseUrl();
    if (!url) throw new Error('DATABASE_URL is not set. Cannot connect to database.');
    globalForPlatform.platformClient = postgres(url, { max: 5, idle_timeout: 20, connect_timeout: 10 });
  }
  return globalForPlatform.platformClient;
}

/** Drizzle on the platform login. Inside platformDb().transaction(cb), db() is that transaction. */
export function platformDb() {
  if (!globalForPlatform.platformDb) globalForPlatform.platformDb = drizzle(platformSql(), { schema });
  return withAmbientTransactions(globalForPlatform.platformDb);
}

/** Close the platform pool (tests). */
export async function closePlatformDb(): Promise<void> {
  const client = globalForPlatform.platformClient;
  globalForPlatform.platformClient = undefined;
  globalForPlatform.platformDb = undefined;
  if (client) await client.end({ timeout: 5 });
}
