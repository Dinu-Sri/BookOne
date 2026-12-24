/** Set-up and clean-up for apps/web/e2e/coreguard-resellers.spec.ts and coreguard-reseller-daily.spec.ts, on pilot companies only (test database). */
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

type Person = { name: string; email: string; authId: string };

/** A sign-in with a password (its hash) and, when given, an authenticator (its encrypted key). */
export async function makeSignIn(sql: postgres.Sql, p: Person, passwordHash: string, authenticator?: { id: string; secretEnc: string }) {
  await sql`INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (${p.authId}, ${p.name}, ${p.email}, TRUE, now(), now())`;
  await sql`INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
            VALUES (gen_random_uuid(), ${p.authId}, ${p.authId}, 'credential', ${passwordHash}, now(), now())`;
  if (!authenticator) return;
  await sql`INSERT INTO auth_user_mfa (id, user_id, secret_enc) VALUES (${authenticator.id}, ${p.authId}, ${authenticator.secretEnc})`;
  await sql`UPDATE auth_user_mfa SET status = 'active', enabled_at = now() WHERE id = ${authenticator.id}`;
}

/** An active partner with checked papers and a live reseller role. */
export async function makeReseller(sql: postgres.Sql, input: { partnerId: string; name: string; owner: Person; nicEnc: string; nicHash: string }) {
  const { partnerId, owner } = input;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${input.name}, ${input.nicEnc}, ${input.nicHash}, ${owner.email}, '0771234567', 'Colombo 03', ${owner.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${owner.authId}, ${owner.email}, 'owner', ${owner.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${owner.authId} FROM programme_terms t
              WHERE t.role IN ('partner', 'reseller') AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = t.role)`;
    const [doc] = await tx`INSERT INTO partner_documents (partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
             VALUES (${partnerId}, 'nic', ${`partners/${partnerId}/documents/${partnerId}.pdf`}, 'x.pdf', 'application/pdf', 1000, ${owner.authId}) RETURNING id`;
    await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${doc!.id}`;
    await tx`INSERT INTO partner_roles (partner_id, role) VALUES (${partnerId}, 'reseller')`;
    await tx`UPDATE partner_roles SET status = 'active', decided_by = 'operator-e2e', terms_id = (SELECT id FROM programme_terms WHERE role = 'reseller' ORDER BY version DESC LIMIT 1)
              WHERE partner_id = ${partnerId} AND role = 'reseller'`;
  });
}

/** Puts away the companies a run of coreguard-reseller-daily.spec.ts made. */
export async function closeResellerCompanies(sql: postgres.Sql, partnerId: string) {
  const ids = (await sql<{ id: string }[]>`SELECT e.tenant_id AS id FROM reseller_client_events e JOIN reseller_links l ON l.id = e.link_id WHERE l.partner_id = ${partnerId}
                                           UNION SELECT tenant_id FROM reseller_links WHERE partner_id = ${partnerId}`).map((r) => r.id);
  await sql`UPDATE tenants SET status = 'archived', voided_at = now() WHERE id = ANY (${ids}::uuid[]) AND voided_at IS NULL`;
}
