/**
 * Referral fixtures for detector tests (migration 103): a live referrer, made through the registry rules as Control Room
 * approves one, and an attributed company with a paid BookOne invoice, planted past the guards on the maintenance path.
 */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from './clean-company';
import type { Harness } from './pg-harness';

const ENC = 'v1.aXYxMjM0NTY3OA.dGFnMTIzNDU2Nzg5MA.Y2lwaGVydGV4dA';
export const hex64 = () => (randomUUID() + randomUUID()).replace(/-/g, '').slice(0, 64);

/** Runs a body as the platform login on the maintenance path (the guards stand aside; row-level security does not apply). */
export const plant = (h: Harness, body: string) => must(h, 'admin', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; ${body} COMMIT;`);

export async function liveReferrer(h: Harness, o: { email?: string; nic?: string } = {}): Promise<{ id: string; owner: string }> {
  const owner = randomUUID();
  const id = randomUUID();
  const doc = randomUUID();
  const mfa = randomUUID();
  const terms = `(SELECT id FROM programme_terms WHERE role = 'referrer' AND version = 1)`;
  await must(
    h,
    'admin',
    `INSERT INTO auth_users(id,name,email) VALUES ('${owner}','P','${o.email ?? `${owner}@bookone.test`}');
     INSERT INTO auth_user_mfa(id,user_id,secret_enc) VALUES ('${mfa}','${owner}','${ENC}');
     UPDATE auth_user_mfa SET status = 'active', enabled_at = now(), last_step = 1 WHERE id = '${mfa}';
     INSERT INTO partner_orgs(id,kind,legal_name,nic_enc,nic_hash,email,phone,address,created_by)
     VALUES ('${id}','individual','Kasun Perera','${ENC}','${o.nic ?? hex64()}','k@bookone.test','0771234567','Colombo','${owner}');
     INSERT INTO partner_members(partner_id,user_id,email,hub_role,added_by) VALUES ('${id}','${owner}','o@bookone.test','owner','${owner}');
     UPDATE partner_orgs SET status = 'active' WHERE id = '${id}';
     INSERT INTO partner_terms_acceptances(partner_id,terms_id,text_hash,accepted_by)
       SELECT '${id}', id, text_hash, '${owner}' FROM programme_terms WHERE version = 1 AND role IN ('referrer', 'partner');
     INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
     VALUES ('${doc}','${id}','nic','partners/${id}/documents/${doc}.pdf','x.pdf','application/pdf',1000,'${owner}');
     UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${doc}';
     INSERT INTO partner_roles(partner_id,role) VALUES ('${id}','referrer');
     UPDATE partner_roles SET status = 'active', terms_id = ${terms}, decided_by = 'operator-1' WHERE partner_id = '${id}';`,
  );
  return { id, owner };
}

export type ReferralWorld = { partner: string; attribution: string; invoice: string; payment: string };

/**
 * The company attributed to a live referrer 30 days ago (locked), with a BookOne invoice of LKR 1,000 licence + 180 VAT
 * paid in full 5 days ago: commission due LKR 150.00 at 15%. No accrual is written; the case adds what it needs.
 */
export async function referralWorld(h: Harness, c: Company): Promise<ReferralWorld> {
  const r = await liveReferrer(h);
  const sub = randomUUID();
  const invoice = randomUUID();
  const payment = randomUUID();
  const attribution = randomUUID();
  await plant(
    h,
    `INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${sub}','${c.tenant}','active');
     INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
     VALUES ('${invoice}','${sub}','${c.tenant}','${c.tenant}','${c.docs.invoice}','BO-${invoice.slice(0, 6)}','subscription','month',(now() AT TIME ZONE 'Asia/Colombo')::date - 20,(now() AT TIME ZONE 'Asia/Colombo')::date + 10,(now() AT TIME ZONE 'Asia/Colombo')::date - 20,(now() AT TIME ZONE 'Asia/Colombo')::date - 13,1000,180,1180);
     INSERT INTO platform_invoice_lines(invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order)
     VALUES ('${invoice}','licence','${c.tenant}','licence',1,1000,1000,0);
     INSERT INTO platform_payments(id,invoice_id,tenant_id,billing_tenant_id,kind,method,amount,received_on,cleared_on)
     VALUES ('${payment}','${invoice}','${c.tenant}','${c.tenant}','payment','bank_transfer',1180,(now() AT TIME ZONE 'Asia/Colombo')::date - 6,(now() AT TIME ZONE 'Asia/Colombo')::date - 5);
     INSERT INTO referral_attributions(id,tenant_id,partner_id,source,terms_id,rate_bp,status,started_at,locked_at,reason,evidence,created_by,approved_by)
     SELECT '${attribution}','${c.tenant}','${r.id}','manual',id,1500,'active',now() - interval '30 days',now() - interval '5 days','Planted','Planted','operator-1','operator-2'
       FROM programme_terms WHERE role = 'referrer' AND version = 1;`,
  );
  return { partner: r.id, attribution, invoice, payment };
}

/** An accrual for a payment (planted, so it may be wrong on purpose). */
export const accrueSql = (w: ReferralWorld, amount: string, payment = w.payment) =>
  `INSERT INTO partner_commission_entries(id,partner_id,kind,attribution_id,payment_id,basis,rate_bp,amount,release_on,created_by)
   VALUES ('${randomUUID()}','${w.partner}','accrue','${w.attribution}','${payment}',1000,1500,${amount},(now() AT TIME ZONE 'Asia/Colombo')::date + 40,'job');`;

// ---------- Payouts (migration 104) ----------

export type PayoutWorld = { partner: string; owner: string; account: string; party: string; bill: string; wht: string };

/**
 * A live referrer with a verified payout account (usable today), its supplier party in company c (the billing company in
 * these tests), a payable balance from an approved adjustment, and a posted commission bill of the same amount.
 */
export async function payoutWorld(h: Harness, c: Company, balance = '20000.00'): Promise<PayoutWorld> {
  const r = await liveReferrer(h);
  const proof = randomUUID();
  const account = randomUUID();
  const party = randomUUID();
  const bill = randomUUID();
  const wht = randomUUID();
  await must(
    h,
    'admin',
    `INSERT INTO partner_documents(id,partner_id,kind,storage_key,file_name,content_type,size_bytes,uploaded_by)
     VALUES ('${proof}','${r.id}','bank_proof','partners/${r.id}/documents/${proof}.pdf','b.pdf','application/pdf',1000,'${r.owner}');
     UPDATE partner_documents SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${proof}';
     INSERT INTO partner_payout_accounts(id,partner_id,bank_name,branch,account_name,account_no_enc,account_no_hash,account_last4,proof_document_id,created_by)
     VALUES ('${account}','${r.id}','Bank of Ceylon','Colombo','Kasun Perera','${ENC}','${hex64()}','4321','${proof}','${r.owner}');
     UPDATE partner_payout_accounts SET status = 'verified', reviewed_by = 'operator-1' WHERE id = '${account}';
     INSERT INTO parties(id,tenant_id,name) VALUES ('${party}','${c.tenant}','Kasun Perera (partner)');
     INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${wht}','${c.tenant}','2180','Withholding tax payable','liability','credit');
     INSERT INTO partner_billing_parties(partner_id,billing_tenant_id,party_id,created_by) VALUES ('${r.id}','${c.tenant}','${party}','operator-1');
     INSERT INTO partner_commission_entries(partner_id,kind,amount,reason,created_by,approved_by)
     VALUES ('${r.id}','adjust',${balance},'Opening balance','operator-1','operator-2');`,
  );
  const p = postingSql(c, '2026-12-01', [['6050' in c.accounts ? '6050' : '5000', 'debit', balance], ['2100', 'credit', balance]]);
  await must(
    h,
    'app',
    `BEGIN; ${p.sql}
     INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,total,paid_amount,balance_due)
     VALUES ('${bill}','${c.tenant}','${party}','${p.posting.tx}','purchase','PCB-${bill.slice(0, 6)}','open',now(),${balance},${balance},0,${balance});
     COMMIT;`,
  );
  return { partner: r.id, owner: r.owner, account, party, bill, wht };
}

/** A supplier payment in company c: Dr payables gross, Cr bank net, Cr withholding tax payable. Returns the transaction. */
export async function supplierPayment(h: Harness, c: Company, w: PayoutWorld, gross: number, withheld = 0, o: { reverses?: string } = {}): Promise<string> {
  const cc = { ...c, accounts: { ...c.accounts, '2180': w.wht } };
  const lines: Array<[string, 'debit' | 'credit', string]> = o.reverses
    ? [['1100', 'debit', String(gross - withheld)], ['2100', 'credit', String(gross)]]
    : [['2100', 'debit', String(gross)], ['1100', 'credit', String(gross - withheld)]];
  if (withheld) lines.push(o.reverses ? ['2180', 'debit', String(withheld)] : ['2180', 'credit', String(withheld)]);
  const p = postingSql(cc, '2026-12-20', lines, o.reverses ? { reverses: o.reverses } : {});
  await must(h, 'app', `BEGIN; ${p.sql} COMMIT;`);
  return p.posting.tx;
}

/** A payout run in company c with one line for the world, approved (by operator-1) and not yet paid. */
export async function approvedRun(h: Harness, c: Company, w: PayoutWorld, gross: number, withheld = 0): Promise<{ run: string; line: string }> {
  const run = randomUUID();
  const line = randomUUID();
  await must(
    h,
    'admin',
    `INSERT INTO partner_payout_runs(id,billing_tenant_id,pay_date,second_approval_above,created_by)
     VALUES ('${run}','${c.tenant}',(now() AT TIME ZONE 'Asia/Colombo')::date,1000000,'operator-1');
     INSERT INTO partner_payout_lines(id,run_id,partner_id,payout_account_id,party_id,gross,withholding,net)
     VALUES ('${line}','${run}','${w.partner}','${w.account}','${w.party}',${gross},${withheld},${gross - withheld});
     UPDATE partner_payout_runs SET total_gross = ${gross}, total_withholding = ${withheld}, total_net = ${gross - withheld} WHERE id = '${run}';
     UPDATE partner_payout_runs SET status = 'approved', approved_by = 'operator-1', approved_at = now() WHERE id = '${run}';`,
  );
  return { run, line };
}

/**
 * Pays an approved run's line through the guards: the supplier payment of the bill (with its withholding register row
 * when tax is kept), the line paid, the ledger's payout entry, and the run paid with the bank reference.
 */
export async function payLine(h: Harness, c: Company, w: PayoutWorld, r: { run: string; line: string }, gross: number, withheld = 0): Promise<string> {
  const tx = await supplierPayment(h, c, w, gross, withheld);
  const reg = withheld
    ? `INSERT INTO withholding_deductions(tenant_id,payment_transaction_id,party_id,document_id,account_id,deducted_on,month,gross_amount,rate_bp,amount,certificate_number)
       VALUES ('${c.tenant}','${tx}','${w.party}','${w.bill}','${w.wht}','2026-12-20','2026-12',${gross},${Math.round((withheld / gross) * 10000)},${withheld},'WHT-${tx.slice(0, 8)}');`
    : '';
  await must(
    h,
    'admin',
    `${reg}
     INSERT INTO partner_payout_line_payments(line_id,document_id,payment_transaction_id,gross,withholding)
     VALUES ('${r.line}','${w.bill}','${tx}',${gross},${withheld});
     UPDATE partner_payout_lines SET status = 'paid', paid_at = now() WHERE id = '${r.line}';
     INSERT INTO partner_commission_entries(partner_id,kind,payout_line_id,amount,created_by) VALUES ('${w.partner}','payout','${r.line}',${gross},'operator-1');
     UPDATE partner_payout_runs SET status = 'paid', bank_reference = 'BOC-123', paid_on = (now() AT TIME ZONE 'Asia/Colombo')::date, paid_by = 'operator-1', paid_at = now() WHERE id = '${r.run}';`,
  );
  return tx;
}
