/** Set-up and clean-up for apps/web/e2e/coreguard-marketplace.spec.ts, on pilot companies only (test database). */
import type postgres from 'postgres';

type Person = { name: string; email: string; authId: string };

/** An active partner with a verified bank account; its owner also owns the company that issues its invoices. */
export async function makeSeller(
  sql: postgres.Sql,
  i: { partnerId: string; name: string; owner: Person; companyId: string; nicEnc: string; nicHash: string; accountEnc: string; accountHash: string },
) {
  const { partnerId, owner } = i;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO partner_orgs (id, kind, legal_name, nic_enc, nic_hash, email, phone, address, created_by)
             VALUES (${partnerId}, 'individual', ${i.name}, ${i.nicEnc}, ${i.nicHash}, ${owner.email}, '0771234567', 'Colombo 03', ${owner.authId})`;
    await tx`INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by) VALUES (${partnerId}, ${owner.authId}, ${owner.email}, 'owner', ${owner.authId})`;
    await tx`UPDATE partner_orgs SET status = 'active' WHERE id = ${partnerId}`;
    await tx`INSERT INTO partner_terms_acceptances (partner_id, terms_id, text_hash, accepted_by)
             SELECT ${partnerId}, id, text_hash, ${owner.authId} FROM programme_terms t WHERE t.role = 'partner' AND t.version = (SELECT max(version) FROM programme_terms x WHERE x.role = 'partner')`;
    const papers: Record<string, string> = {};
    for (const kind of ['nic', 'bank_proof']) {
      const [doc] = await tx`INSERT INTO partner_documents (partner_id, kind, storage_key, file_name, content_type, size_bytes, uploaded_by)
               VALUES (${partnerId}, ${kind}, ${`partners/${partnerId}/documents/${partnerId}-${kind}.pdf`}, ${`${kind}.pdf`}, 'application/pdf', 1000, ${owner.authId}) RETURNING id`;
      await tx`UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${doc!.id}`;
      papers[kind] = String(doc!.id);
    }
    const [account] = await tx`INSERT INTO partner_payout_accounts (partner_id, bank_name, branch, account_name, account_no_enc, account_no_hash, account_last4, proof_document_id, created_by)
             VALUES (${partnerId}, 'Bank of Ceylon', 'Colombo Fort', ${i.name}, ${i.accountEnc}, ${i.accountHash}, '4567', ${papers.bank_proof!}, ${owner.authId}) RETURNING id`;
    await tx`UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'operator-e2e' WHERE id = ${account!.id}`;
    const [user] = await tx`INSERT INTO users (tenant_id, active_tenant_id, email, name, password_hash, role)
             VALUES (${i.companyId}, ${i.companyId}, ${owner.email}, ${owner.name}, 'better-auth-managed', 'admin') RETURNING id`;
    await tx`INSERT INTO tenant_memberships (tenant_id, user_id, role, primary_role_id, status)
             VALUES (${i.companyId}, ${user!.id}, 'owner', (SELECT id FROM tenant_roles WHERE tenant_id = ${i.companyId} AND slug = 'owner' LIMIT 1), 'active')`;
  });
}

/** As if the partner's paid orders and refunds were last month's: their fees are due. */
export async function moveOrdersToLastMonth(sql: postgres.Sql, partnerId: string) {
  await sql.begin(async (tx) => {
    await tx`SELECT set_config('bookone.ledger_maintenance', 'coreguard_corruption', true)`;
    const last = tx`(date_trunc('month', now() AT TIME ZONE 'Asia/Colombo') - interval '1 day')::date`;
    const mine = tx`SELECT c.id FROM service_charges c JOIN service_orders o ON o.id = c.order_id WHERE o.partner_id = ${partnerId}`;
    await tx`UPDATE service_charges SET paid_on = ${last} WHERE id IN (${mine}) AND paid_on IS NOT NULL`;
    await tx`UPDATE service_refunds SET refunded_on = ${last} WHERE charge_id IN (${mine})`;
  });
}

/** Everything the marketplace left, with the maintenance reason the pilot's clean-up uses. Documents in the books stay. */
export async function cleanMarket(sql: postgres.Sql, partnerId: string) {
  await sql.begin(async (tx) => {
    await tx`SELECT set_config('bookone.ledger_maintenance', 'coreguard_cleanup', true)`;
    const list = async (q: postgres.PendingQuery<{ id: string }[]>) => (await q).map((r) => r.id);
    const orders = await list(tx<{ id: string }[]>`SELECT id FROM service_orders WHERE partner_id = ${partnerId}`);
    const charges = await list(tx<{ id: string }[]>`SELECT id FROM service_charges WHERE order_id = ANY (${orders}::uuid[])`);
    const fees = await list(tx<{ id: string }[]>`SELECT id FROM platform_fee_statements WHERE partner_id = ${partnerId}`);
    for (const table of ['platform_fee_events', 'platform_fee_payments', 'platform_fee_lines']) await tx`DELETE FROM ${tx(table)} WHERE statement_id = ANY (${fees}::uuid[])`;
    await tx`DELETE FROM platform_fee_statements WHERE id = ANY (${fees}::uuid[])`;
    for (const table of ['service_refunds', 'service_payments']) await tx`DELETE FROM ${tx(table)} WHERE charge_id = ANY (${charges}::uuid[])`;
    for (const table of ['service_files', 'service_messages', 'service_reviews', 'service_disputes', 'service_order_events', 'service_charges', 'service_quotes'])
      await tx`DELETE FROM ${tx(table)} WHERE order_id = ANY (${orders}::uuid[])`;
    await tx`DELETE FROM service_orders WHERE id = ANY (${orders}::uuid[])`;
    await tx`UPDATE service_listings SET status = 'removed' WHERE partner_id = ${partnerId}`;
  });
}
