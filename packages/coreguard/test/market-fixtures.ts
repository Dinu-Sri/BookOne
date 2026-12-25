/** Marketplace fixtures (migration 120): a live service provider with its own company and a verified bank account, and live listings. */
import { randomUUID } from 'node:crypto';
import { must, type Company } from './clean-company';
import { hex64, plant } from './partner-fixtures';
import type { Harness } from './pg-harness';
import { clientCompany, liveSupportPartner, operator } from './support-fixtures';

const ENC = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';

export async function openMarket(h: Harness) {
  await must(h, 'admin', `UPDATE marketplace_settings SET is_open = true WHERE id = 1`);
}

/** A live provider: owner, agent and finance people, its own company (a given one, or a new one) and a verified bank account. */
export async function liveProvider(h: Harness, own?: Company) {
  const p = await liveSupportPartner(h);
  const proof = randomUUID();
  const account = randomUUID();
  const tenant = own?.tenant ?? (await clientCompany(h)).tenant;
  await plant(
    h,
    `INSERT INTO users(id,email) SELECT gen_random_uuid(), a.email FROM auth_users a WHERE a.id::text = '${p.owner}' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.email = a.email);
     INSERT INTO tenant_memberships(tenant_id,user_id,role) SELECT '${tenant}', u.id, 'owner' FROM users u JOIN auth_users a ON a.email = u.email WHERE a.id::text = '${p.owner}';`,
  );
  await must(
    h,
    'admin',
    `INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by) SELECT '${p.id}', id, text_hash, '${p.owner}' FROM programme_terms WHERE role = 'provider' AND version = 1;
     INSERT INTO partner_roles(partner_id,role) VALUES ('${p.id}','provider');
     UPDATE partner_roles SET status = 'active', decided_by = 'operator-1', terms_id = (SELECT id FROM programme_terms WHERE role = 'provider' AND version = 1) WHERE partner_id = '${p.id}' AND role = 'provider';
     INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
     VALUES ('${proof}','${p.id}','bank_proof','partners/${p.id}/documents/${proof}.pdf','b.pdf','application/pdf',1000,'${p.owner}');
     UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${proof}';
     INSERT INTO partner_payout_accounts(id,partner_id,bank_name,branch,account_name,account_no_enc,account_no_hash,account_last4,proof_document_id,created_by)
     VALUES ('${account}','${p.id}','Bank of Ceylon','Colombo','Provider','${ENC}','${hex64()}','4321','${proof}','${p.owner}');
     UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${account}';
     UPDATE partner_orgs SET own_tenant_id = '${tenant}' WHERE id = '${p.id}';`,
  );
  return { ...p, tenant, account };
}
export type Provider = Awaited<ReturnType<typeof liveProvider>>;

export type ListingOptions = { kind?: string; price?: string | null; category?: string; access?: string; warranty?: string; revisions?: number; days?: number };

export async function draftListing(h: Harness, p: Provider, o: ListingOptions = {}) {
  const listing = randomUUID();
  const version = randomUUID();
  const kind = o.kind ?? 'fixed';
  const price = o.price === undefined ? (kind === 'quote' ? null : '10000') : o.price;
  await must(
    h,
    'admin',
    `INSERT INTO service_listings(id,partner_id,category,created_by) VALUES ('${listing}','${p.id}','${o.category ?? 'it'}','${p.owner}');
     INSERT INTO service_listing_versions(id,listing_id,version,kind,title,summary,description,price,vat_rate_bp,delivery_days,revisions,cancellation,access_job,access_reason,warranty,created_by)
     VALUES ('${version}','${listing}',1,'${kind}','Network set-up','We set up your network','Router, cables and Wi-Fi.',${price ?? 'NULL'},company_vat_bp('${p.tenant}'),${o.days ?? 5},${o.revisions ?? 1},'flexible',
             ${o.access ? `'${o.access}','To see the invoices'` : 'NULL,NULL'},${o.warranty ? `'${o.warranty}'` : 'NULL'},'${p.owner}');`,
  );
  return { listing, version };
}

export async function liveListing(h: Harness, p: Provider, o: ListingOptions = {}) {
  const l = await draftListing(h, p, o);
  const op = await operator(h);
  await must(
    h,
    'admin',
    `UPDATE service_listing_versions SET status = 'in_review', submitted_by = '${p.owner}' WHERE id = '${l.version}';
     UPDATE service_listing_versions SET status = 'approved', reviewed_by = '${op.auth}' WHERE id = '${l.version}';`,
  );
  return { ...l, operator: op };
}

export const orderSql = (id: string, c: { tenant: string; owner: string }, l: { listing: string; version: string }) =>
  `INSERT INTO service_orders(id,tenant_id,partner_id,provider_tenant_id,listing_id,version_id,category,kind,status,customer_terms_id,fee_terms_id,fee_model,rate_bp,placed_by)
   SELECT '${id}','${c.tenant}',s.partner_id,o.own_tenant_id,s.id,'${l.version}',s.category,'x','requested',(SELECT id FROM programme_terms WHERE role = 'marketplace' AND version = 1),(service_terms_now(s.category)).id,'percent',0,'${c.owner}'
     FROM service_listings s JOIN partner_orgs o ON o.id = s.partner_id WHERE s.id = '${l.listing}'`;

export async function placeOrder(h: Harness, c: { tenant: string; owner: string }, l: { listing: string; version: string }) {
  const id = randomUUID();
  await must(h, 'admin', orderSql(id, c, l));
  return id;
}

export const chargeOf = async (h: Harness, order: string, seq = 1) => (await h.scalar('admin', `SELECT id FROM service_charges WHERE order_id = '${order}' AND seq = ${seq}`))!;

export const transferSql = (charge: string, p: Provider, amount: number | string, o: { by?: string; on?: string; account?: string } = {}) =>
  `INSERT INTO service_payments(charge_id,method,amount,payout_account_id,bank_reference,paid_on,confirmed_by)
   VALUES ('${charge}','bank_transfer',${amount},'${o.account ?? p.account}','BOC-1',${o.on ?? 'colombo_today()'},'${o.by ?? p.financeAuth}')`;
export const refundSql = (charge: string, p: Provider, amount: number | string, by = p.financeAuth) =>
  `INSERT INTO service_refunds(charge_id,amount,method,reference,refunded_on,confirmed_by) VALUES ('${charge}',${amount},'bank_transfer','RF-1',colombo_today(),'${by}')`;

/** An order paid in full by bank transfer. */
export async function paidOrder(h: Harness, c: { tenant: string; owner: string }, p: Provider, l: { listing: string; version: string }) {
  const order = await placeOrder(h, c, l);
  const charge = await chargeOf(h, order);
  await must(h, 'admin', transferSql(charge, p, (await h.scalar('admin', `SELECT total FROM service_charges WHERE id = '${charge}'`))!));
  return { order, charge };
}
