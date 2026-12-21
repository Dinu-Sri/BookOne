import { randomUUID } from 'node:crypto';
import type { Company } from '../clean-company';
import { detector } from '../detector';
import { liveReferrer, plant } from '../partner-fixtures';
import type { Harness } from '../pg-harness';

/**
 * CG-R11: a referred company's welcome discount follows its terms (20 % for 3 months), is never given for more months,
 * and is not left off an invoice issued while months were left (migration 105; design 9.2).
 */
let ref = '';

/** Company c attributed to a new referrer two days ago, with a subscription. */
async function attributed(h: Harness, c: Company): Promise<{ sub: string; attribution: string }> {
  const r = await liveReferrer(h);
  const sub = randomUUID();
  const attribution = randomUUID();
  await plant(
    h,
    `INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${sub}','${c.tenant}','active');
     INSERT INTO referral_attributions(id,tenant_id,partner_id,source,terms_id,rate_bp,status,started_at,reason,evidence,created_by,approved_by)
     SELECT '${attribution}','${c.tenant}','${r.id}','manual',id,1500,'pending',now() - interval '2 days','Planted','Planted','operator-1','operator-2'
       FROM programme_terms WHERE role = 'referrer' AND version = 1;`,
  );
  return { sub, attribution };
}

let n = 0;
/** A monthly BookOne invoice for 7,500 licence, with the given discount (0 for none); planted. Returns its id. */
async function invoice(h: Harness, c: Company, w: { sub: string; attribution: string }, discount: number, line: string = randomUUID()): Promise<string> {
  const id = randomUUID();
  const doc = randomUUID();
  const net = 7500 - discount;
  const start = `'2027-01-01'::date + ${n++ * 40}`;
  const disc = discount ? `${discount},'referral_welcome',1,'${w.attribution}'` : '0,NULL,NULL,NULL';
  await plant(
    h,
    `INSERT INTO business_documents(id,tenant_id,party_id,document_type,document_number,status,posted_at,total) VALUES ('${doc}','${c.tenant}','${c.customer}','sales_invoice','BO-${doc.slice(0, 6)}','open',now(),${net});
     INSERT INTO platform_invoices(id,subscription_id,tenant_id,billing_tenant_id,document_id,document_number,kind,billing_period,period_start,period_end,issue_date,due_date,subtotal,tax_total,total)
     VALUES ('${id}','${w.sub}','${c.tenant}','${c.tenant}','${doc}','BO-${doc.slice(0, 6)}','subscription','month',${start},${start} + 30,'2026-12-01','2026-12-08',${net},0,${net});
     INSERT INTO platform_invoice_lines(id,invoice_id,product_code,related_tenant_id,description,quantity,unit_price,amount,sort_order,discount,discount_kind,discount_months,discount_attribution_id)
     VALUES ('${line}','${id}','licence','${c.tenant}','Licence',1,7500,${net},0,${disc});`,
  );
  return id;
}

detector('CG-R11', [
  {
    name: 'accepts three discounted months, then full price',
    plant: async (h, c) => {
      const w = await attributed(h, c);
      for (let i = 0; i < 3; i++) await invoice(h, c, w, 1500);
      await invoice(h, c, w, 0);
    },
    expect: () => [],
  },
  {
    name: 'finds a discount that differs from the terms, by how much',
    plant: async (h, c) => {
      const w = await attributed(h, c);
      ref = randomUUID();
      await invoice(h, c, w, 1000, ref);
    },
    expect: () => [{ subject: { kind: 'wrong', ref }, difference: '-50000', severity: 'high' }],
  },
  {
    name: 'finds more months of discount than the terms give',
    plant: async (h, c) => {
      const w = await attributed(h, c);
      for (let i = 0; i < 4; i++) await invoice(h, c, w, 1500);
    },
    expect: (c) => [{ subject: { kind: 'too_many', ref: c.tenant }, difference: null }],
  },
  {
    name: 'finds an invoice issued without the discount the company was due',
    plant: async (h, c) => {
      const w = await attributed(h, c);
      ref = await invoice(h, c, w, 0);
    },
    expect: () => [{ subject: { kind: 'missing', ref }, difference: '150000' }],
  },
]);
