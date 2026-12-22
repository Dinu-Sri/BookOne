/** Set-up and clean-up for apps/web/e2e/coreguard-resellers.spec.ts, on pilot companies only (test database). */
import type postgres from 'postgres';

/** Everything the resellers and the client's subscription left, with the maintenance reason the pilot's clean-up uses. */
export async function cleanResellers(sql: postgres.Sql, tenantId: string, billingId: string) {
  await sql.begin(async (tx) => {
    await tx`SELECT set_config('bookone.ledger_maintenance', 'coreguard_cleanup', true)`;
    const ids = (await tx<{ id: string }[]>`SELECT id FROM reseller_invoices WHERE billing_tenant_id = ${billingId}`).map((r) => r.id);
    for (const table of ['reseller_overdue_events', 'reseller_credits', 'reseller_payments', 'reseller_invoice_lines']) {
      await tx`DELETE FROM ${tx(table)} WHERE invoice_id = ANY (${ids}::uuid[])`;
    }
    await tx`DELETE FROM reseller_invoices WHERE id = ANY (${ids}::uuid[])`;
    await tx`DELETE FROM reseller_links WHERE tenant_id = ${tenantId}`;
    await tx`DELETE FROM platform_subscription_events WHERE tenant_id = ${tenantId}`;
    await tx`DELETE FROM platform_subscriptions WHERE tenant_id = ${tenantId}`;
  });
}

/** As if the reseller's link had started, and the client's trial had ended, before this month: the month is due. */
export async function startResellerMonth(sql: postgres.Sql, tenantId: string) {
  await sql.begin(async (tx) => {
    await tx`SELECT set_config('bookone.ledger_maintenance', 'coreguard_corruption', true)`;
    const first = tx`date_trunc('month', now() AT TIME ZONE 'Asia/Colombo') AT TIME ZONE 'Asia/Colombo'`;
    await tx`UPDATE reseller_links SET starts_on = (${first} AT TIME ZONE 'Asia/Colombo')::date, started_on = (${first} AT TIME ZONE 'Asia/Colombo')::date WHERE tenant_id = ${tenantId}`;
    await tx`UPDATE platform_subscriptions SET status = 'active', trial_ends_at = ${first} WHERE tenant_id = ${tenantId}`;
    await tx`UPDATE platform_subscription_events SET created_at = ${first} - interval '1 day' WHERE tenant_id = ${tenantId}`;
  });
}
