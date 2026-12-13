/** Shared planting for the input VAT apportionment detectors (CG-T02 revision 2, CG-T04, CG-T05; migration 083). */
import { randomUUID } from 'node:crypto';
import { must, postingSql, type Company } from '../clean-company';
import type { Harness } from '../pg-harness';

export async function vatAccounts(h: Harness, c: Company): Promise<Company> {
  const vat = randomUUID();
  const rent = randomUUID();
  const adj = randomUUID();
  await must(
    h,
    'admin',
    `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES
       ('${vat}','${c.tenant}','2300','Input VAT','liability','credit','vat_input'),
       ('${rent}','${c.tenant}','6100','Rent','expense','debit',NULL),
       ('${adj}','${c.tenant}','6970','Input VAT adjustment','expense','debit',NULL)`,
  );
  return { ...c, accounts: { ...c.accounts, 2300: vat, 6100: rent, 6970: adj } };
}

/**
 * A rent bill of 100 + VAT 18 whose VAT is shared at a fixed 40 %: claims 7.20, blocks 10.80 into the cost. `claimInEntry`
 * is what the entry debits to input VAT (7.20 when right); `row: false` posts no apportionment row.
 */
export async function commonBill(h: Harness, c: Company, opts: { claimInEntry?: string; row?: boolean } = {}): Promise<{ doc: string; tx: string }> {
  const claim = opts.claimInEntry ?? '7.20';
  const cost = (118 - Number(claim)).toFixed(2);
  const p = postingSql(c, '2026-03-05', [['6100', 'debit', cost], ['2300', 'debit', claim], ['2100', 'credit', '118']]);
  const doc = randomUUID();
  const row =
    opts.row === false
      ? ''
      : `INSERT INTO input_vat_apportionments(tenant_id,document_id,transaction_id,month,use,basis,ratio_num,ratio_den,vat_amount,claimable,blocked,claimable_net,blocked_net)
           VALUES ('${c.tenant}','${doc}','${p.posting.tx}','2026-03','common','fixed',4000,10000,18,7.20,10.80,40,60);`;
  await must(
    h,
    'app',
    `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}'; ${p.sql}
     INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,status,posted_at,tax_total,total,input_vat_use)
       VALUES ('${doc}','${c.tenant}','${c.supplier}','${p.posting.tx}','vendor_bill','open',now(),18,118,'common');
     ${row} COMMIT;`,
  );
  return { doc, tx: p.posting.tx };
}

/** Year-end adjustment for 2026: common VAT 18, claimed 7.20, actual ratio 50 % → entitlement 9.00, adjustment +1.80 (Dr 2300 / Cr 6970). */
export async function trueUp(h: Harness, c: Company, opts: { claimed?: string; entryVat?: string } = {}): Promise<void> {
  const claimed = opts.claimed ?? '7.20';
  const adjustment = (9 - Number(claimed)).toFixed(2);
  const entryVat = opts.entryVat ?? adjustment;
  const p = postingSql(c, '2026-12-31', [['2300', 'debit', entryVat], ['6970', 'credit', entryVat]]);
  await must(
    h,
    'app',
    `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}'; ${p.sql}
     INSERT INTO input_vat_true_ups(tenant_id,year_start,year_end,taxable_supplies,total_supplies,common_vat,claimed,entitlement,adjustment,adjustment_account_code,transaction_id)
       VALUES ('${c.tenant}','2026-01-01','2026-12-31',500,1000,18,${claimed},9,${adjustment},'6970','${p.posting.tx}'); COMMIT;`,
  );
}
