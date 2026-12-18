import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { activeTransaction, withAmbientTransactions, withoutAmbientTransaction } from './ambient-transaction';
import { adaptReservedForDrizzle, type ReservedSql } from './reserved-client';
import * as schema from './schema';

export { adaptReservedForDrizzle } from './reserved-client';

type ScopedTenantDb = {
  tenantId: string;
  sql: ReservedSql;
  db: ReturnType<typeof drizzle<typeof schema>>;
  /** The company's access state when this context opened (migration 090). Undefined only before 090 is installed. */
  accessState?: 'full' | 'read_only' | 'suspended';
};

const tenantAls = new AsyncLocalStorage<ScopedTenantDb>();

const globalForDb = globalThis as unknown as {
  db: ReturnType<typeof drizzle<typeof schema>> | undefined;
  client: ReturnType<typeof postgres> | undefined;
};

function getConnectionUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Cannot connect to database.');
  }
  return url;
}

function createDb() {
  const connectionString = getConnectionUrl();
  const client = postgres(connectionString, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  return { client, db: drizzle(client, { schema }) };
}

function getDb() {
  if (!globalForDb.db || !globalForDb.client) {
    const { db, client } = createDb();
    globalForDb.db = db;
    globalForDb.client = client;
  }
  return { db: globalForDb.db, client: globalForDb.client };
}

export function db() {
  return activeTransaction<DbClient>() ?? withAmbientTransactions(tenantAls.getStore()?.db ?? getDb().db);
}

export function pgClient() {
  return tenantAls.getStore()?.sql ?? getDb().client;
}

export function currentTenantScopeId(): string | undefined {
  return tenantAls.getStore()?.tenantId;
}

/** The access state of the company whose context is open, as the database gave it when the context opened. */
export function currentTenantAccessState(): 'full' | 'read_only' | 'suspended' | undefined {
  return tenantAls.getStore()?.accessState;
}

export async function reservePgClient() {
  return getDb().client.reserve();
}

export function drizzleOn(client: ScopedTenantDb['sql']) {
  return drizzle(adaptReservedForDrizzle(client, getDb().client), { schema });
}

export function runWithTenantDb<T>(scope: ScopedTenantDb, fn: () => Promise<T>): Promise<T> {
  // A new tenant connection never inherits another connection's ambient transaction.
  return tenantAls.run(scope, () => withoutAmbientTransaction(fn));
}

export type DbClient = ReturnType<typeof getDb>['db'];
