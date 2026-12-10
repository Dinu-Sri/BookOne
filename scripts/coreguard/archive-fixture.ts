import type postgres from 'postgres';

/**
 * Test helpers for the company backup round trip (packages/auth/test/archive-modules-postgres.test.ts).
 * Pilot database only: the admin login stands in for the maintenance login, as in the CoreGuard CI workflow.
 */
export function useAdminForRestore(adminUrl: string): void {
  process.env.MAINTENANCE_DATABASE_URL = adminUrl;
}

/** Write fixture rows the guards would refuse from the app (history, signed acceptances), as a restore does. */
export async function asArchiveRestore<T>(sql: postgres.Sql, tenantId: string | null, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`SET LOCAL bookone.ledger_maintenance = 'archive_restore'`;
    if (tenantId) await tx`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
    return fn(tx);
  })) as T;
}
