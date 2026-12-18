import { sql, type SQL } from 'drizzle-orm';

/**
 * Subscriptions for new companies (P0b, docs/PARTNER_PROGRAMME_DESIGN.md 6.3, 6.6, 6.11). The rules live in the database
 * (migration 096: `platform_start_trial`, `platform_attach_extra_company`, `platform_move_subscription`); these calls run
 * them on the platform login inside the transaction that creates the company. Before migration 096 is installed (a test
 * database built by schema push) they do nothing.
 */
type Executor = { execute: (query: SQL) => Promise<unknown> };

let installed: boolean | undefined;
let missingUntil = 0;

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
}

async function billingInstalled(exec: Executor): Promise<boolean> {
  if (installed) return true;
  if (Date.now() < missingUntil) return false;
  const rows = rowsOf(await exec.execute(sql`SELECT to_regprocedure('public.platform_start_trial(uuid,uuid)') IS NOT NULL AS ok`));
  if (rows[0]?.ok === true) {
    installed = true;
    return true;
  }
  missingUntil = Date.now() + 60_000;
  return false;
}

async function idOf(exec: Executor, query: SQL): Promise<string | null> {
  const value = rowsOf(await exec.execute(query))[0]?.id;
  return typeof value === 'string' ? value : null;
}

/** A new customer's first company starts a free trial (idempotent). Returns the subscription id. */
export async function startTrialSubscription(exec: Executor, tenantId: string, actorUserId: string | null): Promise<string | null> {
  if (!(await billingInstalled(exec))) return null;
  return idOf(exec, sql`SELECT public.platform_start_trial(${tenantId}::uuid, ${actorUserId}::uuid)::text AS id`);
}

/** A company made from another goes on that company's subscription as an extra company (or starts its own trial). */
export async function attachExtraCompany(
  exec: Executor,
  fromTenantId: string,
  newTenantId: string,
  actorUserId: string | null,
): Promise<string | null> {
  if (!(await billingInstalled(exec))) return null;
  return idOf(exec, sql`SELECT public.platform_attach_extra_company(${fromTenantId}::uuid, ${newTenantId}::uuid, ${actorUserId}::uuid)::text AS id`);
}

/** A sole proprietorship that becomes a company hands its subscription (or extra-company place) to the new company. */
export async function moveSubscription(
  exec: Executor,
  fromTenantId: string,
  toTenantId: string,
  actorUserId: string | null,
): Promise<string | null> {
  if (!(await billingInstalled(exec))) return null;
  return idOf(exec, sql`SELECT public.platform_move_subscription(${fromTenantId}::uuid, ${toTenantId}::uuid, ${actorUserId}::uuid)::text AS id`);
}
