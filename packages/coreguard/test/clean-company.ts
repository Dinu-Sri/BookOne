/**
 * A small correct company for the detector tests, posted through the guards with the ordinary app login.
 * Amounts (LKR) are worked out by hand; no BookOne code is used.
 *
 *   Jan  capital      Dr bank 5,000 / Cr equity 5,000; January is then closed
 *   Feb  invoice      Dr AR 1,180 / Cr sales 1,000 / Cr VAT 180    (lines 1,050 − discount 50 + VAT 180)
 *   Feb  receipt      Dr bank 400 / Cr AR 400, allocated to the invoice (paid 400, due 780)
 *   Feb  credit note  Dr sales 100 / Cr AR 100 (not applied, 100 open)   → AR control 680 = 780 − 100
 *   Feb  import bill  Dr inventory 500 / Cr AP 500 (goods 450 + freight 50)
 *   Feb  cost of sale Dr COGS 50 / Cr inventory 50 (the lot cost)
 *   Stock: +10 at L1, 4 moved L1 → L2, −1 at L2 → on hand 6 and 3; FIFO lots 6 of 10 and 3 of 4
 */
import { randomUUID } from 'node:crypto';
import type { Harness, Role } from './pg-harness';

type Line = [account: string, side: string, amount: string, brand?: string | null];
export type Posting = { tx: string; entry: string; lines: string[] };

export type Company = {
  tenant: string;
  user: string;
  accounts: Record<string, string>;
  customer: string;
  supplier: string;
  capital: Posting;
  invoice: Posting;
  receipt: Posting;
  docs: { invoice: string; creditNote: string; bill: string };
  invoiceLine: string;
  allocation: string;
  product: string;
  L1: string;
  L2: string;
  lot1: string;
  lot2: string;
};

export async function must(h: Harness, role: Role, text: string): Promise<void> {
  const error = await h.exec(role, text);
  if (error) throw new Error(`${role}: ${error}\n${text}`);
}

/** Plant a defect: one transaction on the maintenance login in corruption mode (guide Step 3, item 3). */
export const corrupt = (h: Harness, body: string) =>
  must(h, 'maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; ${body} COMMIT;`);

export function postingSql(
  c: Pick<Company, 'tenant' | 'user' | 'accounts' | 'customer' | 'supplier'>,
  date: string,
  lines: Line[],
  opts: { reverses?: string; createdAt?: string } = {},
): { sql: string; posting: Posting } {
  const posting: Posting = { tx: randomUUID(), entry: randomUUID(), lines: lines.map(() => randomUUID()) };
  const party = (code: string) => (code === '1300' || code === '2400' ? `'${c.customer}'` : code === '2100' ? `'${c.supplier}'` : 'NULL');
  const at = opts.createdAt ? `'${opts.createdAt}'` : 'now()';
  const sql = `
    INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,reverses_transaction_id,created_at)
      VALUES ('${posting.tx}','${c.tenant}','${c.user}',100,'${c.accounts['1100']}','${date}',${opts.reverses ? `'${opts.reverses}'` : 'NULL'},${at});
    INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date,created_at)
      VALUES ('${posting.entry}','${c.tenant}','${c.user}','${posting.tx}','${date}',${at});
    INSERT INTO audit_log(tenant_id,user_id,action,table_name,record_id,created_at) VALUES ('${c.tenant}','${c.user}','CREATE','transactions','${posting.tx}',${at});
    INSERT INTO journal_lines(id,tenant_id,journal_entry_id,account_id,side,amount,party_id,created_at,brand_id) VALUES ${lines
      .map(([code, side, amount, brand], i) => `('${posting.lines[i]}','${c.tenant}','${posting.entry}','${c.accounts[code]}','${side}',${amount},${party(code)},${at},${brand ? `'${brand}'` : 'NULL'})`)
      .join(',')};`;
  return { sql, posting };
}

const CHART: Array<[code: string, type: string, side: string, role: string | null]> = [
  ['1100', 'asset', 'debit', 'bank'],
  ['1300', 'asset', 'debit', 'ar'],
  ['2100', 'liability', 'credit', 'ap'],
  ['2200', 'liability', 'credit', 'vat_output'],
  ['2400', 'liability', 'credit', 'customer_advance'],
  ['3000', 'equity', 'credit', 'equity'],
  ['4000', 'revenue', 'credit', 'sales'],
  ['5000', 'expense', 'debit', 'cogs'],
  ['5100', 'asset', 'debit', 'inventory'],
];

export async function seedCleanCompany(h: Harness): Promise<Company> {
  const id = randomUUID;
  const accounts: Record<string, string> = {};
  for (const [code] of CHART) accounts[code] = id();
  const base = { tenant: id(), user: id(), accounts, customer: id(), supplier: id() };
  const capital = postingSql(base, '2026-01-05', [['1100', 'debit', '5000'], ['3000', 'credit', '5000']]);
  const invoice = postingSql(base, '2026-02-03', [['1300', 'debit', '1180'], ['4000', 'credit', '1000'], ['2200', 'credit', '180']]);
  const receipt = postingSql(base, '2026-02-10', [['1100', 'debit', '400'], ['1300', 'credit', '400']]);
  const creditNote = postingSql(base, '2026-02-12', [['4000', 'debit', '100'], ['1300', 'credit', '100']]);
  const bill = postingSql(base, '2026-02-15', [['5100', 'debit', '500'], ['2100', 'credit', '500']]);
  const cogs = postingSql(base, '2026-02-17', [['5000', 'debit', '50'], ['5100', 'credit', '50']]);
  const c: Company = {
    ...base,
    capital: capital.posting,
    invoice: invoice.posting,
    receipt: receipt.posting,
    docs: { invoice: id(), creditNote: id(), bill: id() },
    invoiceLine: id(),
    allocation: id(),
    product: id(),
    L1: id(),
    L2: id(),
    lot1: id(),
    lot2: id(),
  };
  const t = c.tenant;

  await must(
    h,
    'admin',
    `INSERT INTO users VALUES ('${c.user}');
     INSERT INTO tenants(id,name,modules) VALUES ('${t}','Clean company','{"inventory":true}');
     INSERT INTO parties(id,tenant_id,name) VALUES ('${c.customer}','${t}','Customer'),('${c.supplier}','${t}','Supplier');
     INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ${CHART.map(
       ([code, type, side, role]) => `('${accounts[code]}','${t}','${code}','${code}','${type}','${side}',${role ? `'${role}'` : 'NULL'})`,
     ).join(',')};
     INSERT INTO inventory_settings(tenant_id,costing_method) VALUES ('${t}','fifo');`,
  );
  await must(h, 'app', `BEGIN; ${capital.sql} COMMIT;`);
  await must(
    h,
    'app',
    `BEGIN; SELECT set_config('app.current_tenant_id','${t}',true); SELECT coreguard.lock_period('${t}','2026-01','${c.user}','month end'); COMMIT;`,
  );

  type Amounts = { subtotal: number; discount?: number; tax?: number; freight?: number; total: number; paid?: number; due: number };
  const doc = (docId: string, tx: string, type: string, number: string, a: Amounts) =>
    `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,discount_total,tax_total,
       freight_amount,duty_amount,other_charges,total,paid_amount,balance_due)
     VALUES ('${docId}','${t}','${type === 'import_purchase' ? c.supplier : c.customer}','${tx}','${type}','${number}','open',now(),${a.subtotal},${a.discount ?? 0},${a.tax ?? 0},
       ${a.freight ?? 0},0,0,${a.total},${a.paid ?? 0},${a.due});`;
  const docLine = (lineId: string, docId: string, total: number) =>
    `INSERT INTO business_document_lines(id,tenant_id,document_id,line_total) VALUES ('${lineId}','${t}','${docId}',${total});`;
  await must(
    h,
    'app',
    `BEGIN; ${invoice.sql} ${receipt.sql}
     INSERT INTO settlement_allocations(id,tenant_id,payment_transaction_id,invoice_transaction_id,allocated_amount,operation_key,payer_party_id,debtor_party_id)
       VALUES ('${c.allocation}','${t}','${receipt.posting.tx}','${invoice.posting.tx}',400,'clean-allocation-0001','${c.customer}','${c.customer}');
     ${doc(c.docs.invoice, invoice.posting.tx, 'sales_invoice', 'INV-1', { subtotal: 1000, discount: 50, tax: 180, total: 1180, paid: 400, due: 780 })}
     ${docLine(c.invoiceLine, c.docs.invoice, 1050)}
     ${creditNote.sql}
     ${doc(c.docs.creditNote, creditNote.posting.tx, 'sales_return', 'CN-1', { subtotal: 100, total: 100, due: 100 })}
     ${docLine(id(), c.docs.creditNote, 100)}
     ${bill.sql}
     ${doc(c.docs.bill, bill.posting.tx, 'import_purchase', 'IMP-1', { subtotal: 450, freight: 50, total: 500, due: 500 })}
     ${docLine(id(), c.docs.bill, 450)}
     ${cogs.sql}
     INSERT INTO inventory_products(id,tenant_id,sku,unit_cost) VALUES ('${c.product}','${t}','P-1',50);
     INSERT INTO inventory_movements(tenant_id,movement_type,product_id,quantity,from_location_id,to_location_id,movement_date,unit_cost) VALUES
       ('${t}','purchase','${c.product}',10,NULL,'${c.L1}','2026-02-15',50),
       ('${t}','transfer','${c.product}',4,'${c.L1}','${c.L2}','2026-02-16',50),
       ('${t}','sale','${c.product}',-1,'${c.L2}',NULL,'2026-02-17',50);
     INSERT INTO inventory_stock_levels(tenant_id,product_id,location_id,qty_on_hand) VALUES
       ('${t}','${c.product}','${c.L1}',6),('${t}','${c.product}','${c.L2}',3);
     INSERT INTO inventory_cost_layers(id,tenant_id,product_id,location_id,qty_received,qty_remaining,unit_cost,received_on) VALUES
       ('${c.lot1}','${t}','${c.product}','${c.L1}',10,6,50,'2026-02-15'),('${c.lot2}','${t}','${c.product}','${c.L2}',4,3,50,'2026-02-15');
     COMMIT;`,
  );
  return c;
}
