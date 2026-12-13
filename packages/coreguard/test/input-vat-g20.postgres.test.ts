/** Guard G20 (migration 083): input VAT apportionment keeps its record (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md section 7). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/083_input_vat_apportionment.sql');
const T = 'f2000000-0000-0000-0000-000000000001';
const OTHER = 'f2000000-0000-0000-0000-000000000002';
const U = 'f2000000-0000-0000-0000-000000000003';
const BANK = 'f2000000-0000-0000-0000-000000000004';
const BANK_X = 'f2000000-0000-0000-0000-000000000005';
const RENT = 'f2000000-0000-0000-0000-000000000006';
const RENT_X = 'f2000000-0000-0000-0000-000000000007';
const G20 = /COREGUARD G20/;

let n = 0;
const id = () => `f2100000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

/** A balanced entry (Dr rent / Cr bank), as every transaction needs one (G07). */
const txSql = (tx: string, tenant: string, reverses?: string) => {
  const [bank, rent] = tenant === T ? [BANK, RENT] : [BANK_X, RENT_X];
  const entry = id();
  const [dr, cr] = reverses ? [bank, rent] : [rent, bank];
  return `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date,reverses_transaction_id) VALUES ('${tx}','${tenant}','${U}',236000,'${bank}','2026-04-10',${reverses ? `'${reverses}'` : 'NULL'});
    INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${entry}','${tenant}','${U}','${tx}','2026-04-10');
    INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${tenant}','${entry}','${dr}','debit',236000),('${tenant}','${entry}','${cr}','credit',236000);`;
};

async function purchase(h: Harness, use: 'taxable' | 'exempt' | 'common', tenant = T): Promise<{ doc: string; tx: string }> {
  const doc = id();
  const tx = id();
  await must(
    h,
    'admin',
    `BEGIN; ${txSql(tx, tenant)}
     INSERT INTO business_documents(id,tenant_id,transaction_id,document_type,status,posted_at,tax_total,total,input_vat_use)
       VALUES ('${doc}','${tenant}','${tx}','cash_purchase','paid',now(),36000,236000,'${use}'); COMMIT;`,
  );
  return { doc, tx };
}

const row = (p: { doc: string; tx: string }, o: { use?: string; basis?: string; num?: string; den?: string; vat?: string; claimable?: string; blocked?: string; tenant?: string; reversed?: string; id?: string } = {}) =>
  `INSERT INTO input_vat_apportionments(id,tenant_id,document_id,transaction_id,month,use,basis,ratio_num,ratio_den,vat_amount,claimable,blocked,claimable_net,blocked_net,reversed_transaction_id)
   VALUES ('${o.id ?? id()}','${o.tenant ?? T}','${p.doc}','${p.tx}','2026-04','${o.use ?? 'common'}','${o.basis ?? 'month_to_date'}',${o.num ?? '8500000'},${o.den ?? '39989280'},
     ${o.vat ?? '36000'},${o.claimable ?? '7652.05'},${o.blocked ?? '28347.95'},42511.39,157488.61,${o.reversed ? `'${o.reversed}'` : 'NULL'})`;

const trueUp = (o: { entitlement?: string; adjustment?: string; claimed?: string; taxable?: string; total?: string } = {}) =>
  `INSERT INTO input_vat_true_ups(tenant_id,year_start,year_end,taxable_supplies,total_supplies,common_vat,claimed,entitlement,adjustment,adjustment_account_code)
   VALUES ('${T}','2026-04-01','2027-03-31',${o.taxable ?? '400000'},${o.total ?? '1000000'},100000,${o.claimed ?? '30000'},${o.entitlement ?? '40000'},${o.adjustment ?? '10000'},'6970')`;

describe.skipIf(!runPostgres)('G20 input VAT apportionment', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('inputvat083'); // runs 083 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Fresh'),('${OTHER}','Someone else');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ('${BANK}','${T}','1100','Bank','asset','debit','bank'),
         ('${BANK_X}','${OTHER}','1100','Bank','asset','debit','bank'),
         ('${RENT}','${T}','6100','Rent','expense','debit',NULL),('${RENT_X}','${OTHER}','6100','Rent','expense','debit',NULL);`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('records a shared cost at the half-up share of its ratio (GC-011 April rent)', async () => {
    expect(await h.exec('admin', row(await purchase(h, 'common')))).toBeNull();
  });

  it('refuses a claim that is not the share the ratio gives', async () => {
    expect(await h.exec('admin', row(await purchase(h, 'common'), { claimable: '7652.06', blocked: '28347.94' }))).toMatch(G20);
  });

  it('refuses claimed and not claimed VAT that do not add up, and a ratio above 1', async () => {
    expect(await h.exec('admin', row(await purchase(h, 'common'), { blocked: '28347.00' }))).toMatch(G20);
    expect(await h.exec('admin', row(await purchase(h, 'common'), { num: '3', den: '2' }))).toMatch(G20);
  });

  it('exempt claims nothing; de-minimis claims all', async () => {
    expect(await h.exec('admin', row(await purchase(h, 'exempt'), { use: 'exempt', basis: 'none', num: '0', den: '1', claimable: '0', blocked: '36000' }))).toBeNull();
    expect(await h.exec('admin', row(await purchase(h, 'exempt'), { use: 'exempt', basis: 'none', num: '0', den: '1' }))).toMatch(G20);
    expect(await h.exec('admin', row(await purchase(h, 'common'), { basis: 'de_minimis', num: '1', den: '1', claimable: '36000', blocked: '0' }))).toBeNull();
  });

  it("names a document of the same use and the company's own entry", async () => {
    expect(await h.exec('admin', row(await purchase(h, 'taxable')))).toMatch(G20);
    expect(await h.exec('admin', row(await purchase(h, 'common', OTHER)))).toMatch(G20);
  });

  it('is never deleted or changed; its undo is recorded once', async () => {
    const p = await purchase(h, 'common');
    const rowId = id();
    await must(h, 'admin', row(p, { id: rowId }));
    const undo = id();
    await must(h, 'admin', `BEGIN; ${txSql(undo, T, p.tx)} COMMIT;`);
    expect(await h.exec('admin', `UPDATE input_vat_apportionments SET claimable = 0, blocked = 36000 WHERE id = '${rowId}'`)).toMatch(G20);
    expect(await h.exec('admin', `DELETE FROM input_vat_apportionments WHERE id = '${rowId}'`)).toMatch(G20);
    expect(await h.exec('admin', `UPDATE input_vat_apportionments SET reversed_transaction_id = '${undo}' WHERE id = '${rowId}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE input_vat_apportionments SET reversed_transaction_id = '${p.tx}' WHERE id = '${rowId}'`)).toMatch(G20);
    expect(await h.exec('admin', row(await purchase(h, 'common'), { reversed: undo }))).toMatch(G20);
  });

  it('what a posted purchase VAT is for cannot change', async () => {
    const p = await purchase(h, 'taxable');
    expect(await h.exec('admin', `UPDATE business_documents SET input_vat_use = 'exempt' WHERE id = '${p.doc}'`)).toMatch(G20);
    const draft = id();
    await must(h, 'admin', `INSERT INTO business_documents(id,tenant_id,document_type,status) VALUES ('${draft}','${T}','vendor_bill','draft')`);
    expect(await h.exec('admin', `UPDATE business_documents SET input_vat_use = 'common' WHERE id = '${draft}'`)).toBeNull();
  });

  it('a year-end adjustment is the year share less what was claimed, kept as posted', async () => {
    expect(await h.exec('admin', trueUp())).toBeNull();
    expect(await h.exec('admin', trueUp({ entitlement: '40000.01', adjustment: '10000.01' }))).toMatch(G20);
    expect(await h.exec('admin', trueUp({ adjustment: '9000' }))).toMatch(G20);
    expect(await h.exec('admin', trueUp({ taxable: '0', total: '0', entitlement: '0', adjustment: '-30000' }))).toMatch(G20);
    expect(await h.exec('admin', `DELETE FROM input_vat_true_ups WHERE tenant_id = '${T}'`)).toMatch(G20);
    expect(await h.exec('admin', `UPDATE input_vat_true_ups SET claimed = 0 WHERE tenant_id = '${T}'`)).toMatch(G20);
  });
});
