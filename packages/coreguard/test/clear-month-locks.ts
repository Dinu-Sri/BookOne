/** Test clean-up: month locks can only be removed here (gate rules CI-7 and CI-9), never by the shared pilot clean-up. */
import type postgres from 'postgres';

export async function clearMonthLocks(sql: postgres.Sql, tenantId: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`SET LOCAL bookone.ledger_maintenance = 'coreguard_cleanup'`;
    await tx`DELETE FROM period_locks WHERE tenant_id = ${tenantId}`;
  });
}
