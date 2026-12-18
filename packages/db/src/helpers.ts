import { currentTenantAccessState, currentTenantScopeId, drizzleOn, pgClient, reservePgClient, runWithTenantDb } from './db';

const TENANT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function setTenantContext(tenantId: string): Promise<void> {
  await pgClient()`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
}

export async function clearTenantContext(): Promise<void> {
  await pgClient()`SELECT set_config('app.current_tenant_id', '', false)`;
}

/** A company's access state (docs/PARTNER_PROGRAMME_DESIGN.md 6.10; migration 090). */
export type TenantAccessState = 'full' | 'read_only' | 'suspended';

export type TenantContextOptions = {
  /**
   * Open a writable connection even when the company is read-only or suspended. Only for BookOne's own operators
   * changing the company's status or settings from Control Room. Postings are still refused by guard G26.
   */
  ignoreAccessState?: boolean;
};

/** Until migration 090 is installed, the access function is missing; don't ask again for a minute. */
let accessFunctionMissingUntil = 0;

function isMissingAccessFunction(error: unknown): boolean {
  return error instanceof Error && /tenant_access_state/.test(error.message) && /does not exist/.test(error.message);
}

function asAccessState(value: unknown): TenantAccessState {
  return value === 'read_only' || value === 'suspended' ? value : value === 'full' ? 'full' : 'suspended';
}

/**
 * The access gate's one decision for a company, read from the database (`public.tenant_access_state`).
 * Before migration 090 is installed every company is 'full', as it was.
 */
export async function tenantAccessState(tenantId: string): Promise<TenantAccessState> {
  const id = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!TENANT_UUID.test(id)) return 'suspended';
  if (currentTenantScopeId() === id) {
    const known = currentTenantAccessState();
    if (known) return known;
  }
  if (Date.now() < accessFunctionMissingUntil) return 'full';
  try {
    const rows = await pgClient()<{ state: string }[]>`SELECT public.tenant_access_state(${id}::uuid) AS state`;
    return asAccessState(rows[0]?.state);
  } catch (error) {
    if (isMissingAccessFunction(error)) {
      accessFunctionMissingUntil = Date.now() + 60_000;
      return 'full';
    }
    throw error;
  }
}

/**
 * Run `fn` on a connection scoped to one company (row-level security through `app.current_tenant_id`).
 *
 * The access gate (P0a): when the company is read-only or suspended, the connection is made read-only
 * (`default_transaction_read_only`), so any write through it fails, whichever screen, API, agent or job asked.
 * Guard G26 refuses postings in the database as well, whatever connection they come from.
 */
export async function withTenantContext<T>(tenantId: string, fn: () => Promise<T>, opts?: TenantContextOptions): Promise<T> {
  const id = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!TENANT_UUID.test(id)) {
    throw new Error('Tenant context is required.');
  }
  if (currentTenantScopeId() === id) {
    return fn();
  }

  const sql = await reservePgClient();
  try {
    let accessState: TenantAccessState | undefined;
    const ignore = Boolean(opts?.ignoreAccessState);
    if (Date.now() >= accessFunctionMissingUntil) {
      try {
        // One round trip: set the company, ask the gate, and make the connection read-only unless the company is full.
        const rows = await sql<{ state: string }[]>`
          SELECT state, tenant,
                 set_config('default_transaction_read_only', CASE WHEN state <> 'full' AND NOT ${ignore} THEN 'on' ELSE 'off' END, false) AS ro
            FROM (SELECT set_config('app.current_tenant_id', ${id}, false) AS tenant,
                         public.tenant_access_state(${id}::uuid) AS state) gate`;
        accessState = asAccessState(rows[0]?.state);
      } catch (error) {
        if (!isMissingAccessFunction(error)) throw error;
        accessFunctionMissingUntil = Date.now() + 60_000;
      }
    }
    if (!accessState) {
      await sql`SELECT set_config('app.current_tenant_id', ${id}, false)`;
    }
    return await runWithTenantDb({ tenantId: id, sql, db: drizzleOn(sql), accessState }, fn);
  } finally {
    try {
      await sql`SELECT set_config('app.current_tenant_id', '', false), set_config('default_transaction_read_only', 'off', false)`;
    } catch {
      // Connection may already be broken; still release it to the pool.
    }
    sql.release();
  }
}

export function tenantColumn() {
  // Re-export the helper so schema files can reference it
  return 'tenant_id';
}
