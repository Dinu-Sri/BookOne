import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { activeTransaction, withAmbientTransactions, withoutAmbientTransaction } from './ambient-transaction';
import { adaptReservedForDrizzle, type ReservedSql } from './reserved-client';
import * as schema from './schema';

export { adaptReservedForDrizzle } from './reserved-client';

/** How many connections one web app holds for company work. */
export const POOL_MAX = 10;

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
    max: POOL_MAX,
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

/** Control Room → Server counts these; nothing decides by them. One object for every bundle of the web app. */
const poolUse = ((globalThis as { __bookonePoolUse?: { inUse: number; top: number; waitMs: number } }).__bookonePoolUse ??= { inUse: 0, top: 0, waitMs: 0 });

/** The most connections in use at one time and the longest wait for one, since the last call. */
export function takePoolUse(): { top: number; waitMs: number; max: number } {
  const out = { top: poolUse.top, waitMs: Math.round(poolUse.waitMs), max: POOL_MAX };
  poolUse.top = poolUse.inUse;
  poolUse.waitMs = 0;
  return out;
}

export async function reservePgClient() {
  const asked = performance.now();
  const client = await getDb().client.reserve();
  poolUse.waitMs = Math.max(poolUse.waitMs, performance.now() - asked);
  poolUse.inUse += 1;
  poolUse.top = Math.max(poolUse.top, poolUse.inUse);
  const release = client.release;
  let given = false;
  client.release = () => {
    if (!given) poolUse.inUse -= 1;
    given = true;
    release();
  };
  return client;
}

export function drizzleOn(client: ScopedTenantDb['sql']) {
  return drizzle(adaptReservedForDrizzle(client, getDb().client), { schema });
}

export function runWithTenantDb<T>(scope: ScopedTenantDb, fn: () => Promise<T>): Promise<T> {
  // A new tenant connection never inherits another connection's ambient transaction.
  return tenantAls.run(scope, () => withoutAmbientTransaction(fn));
}

export type DbClient = ReturnType<typeof getDb>['db'];
