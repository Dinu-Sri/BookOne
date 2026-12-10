/** Guard G16 (migration 077): the withholding tax register (docs/WITHHOLDING_TAX_DESIGN.md, rule IT-06). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/077_withholding_tax.sql');
const T = 'd0000000-0000-0000-0000-000000000001';
const U = 'd0000000-0000-0000-0000-000000000003';
const P = 'd0000000-0000-0000-0000-000000000004';
const BANK = 'd0000000-0000-0000-0000-000000000005';
const WHT = 'd0000000-0000-0000-0000-000000000006';
const BILL = 'd0000000-0000-0000-0000-000000000007';
const IRD = 'd0000000-0000-0000-0000-000000000008';
const PAY = (n: number) => `d1000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

let n = 0;
/** A new deduction on its own payment; returns its id. */
async function deduction(h: Harness, values: Partial<Record<string, string>> = {}): Promise<string> {
  n += 1;
  const id = `d2000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  await corrupt(h, `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${PAY(n)}','${T}','${U}',142500,'${BANK}','2026-05-05');`);
  const row = { deducted_on: '2026-05-05', month: '2026-05', gross_amount: '150000.00', rate_bp: '500', amount: '7500.00', certificate_number: `WHT-202605-${n}`, ...values };
  const cols = Object.keys(row);
  await must(
    h,
    'admin',
    `INSERT INTO withholding_deductions(id,tenant_id,payment_transaction_id,party_id,document_id,account_id,${cols.join(',')})
     VALUES ('${id}','${T}','${PAY(n)}','${P}','${BILL}','${WHT}',${cols.map((c) => `'${row[c as keyof typeof row]}'`).join(',')})`,
  );
  return id;
}
const remit = (id: string, on = '2026-06-15') =>
  `UPDATE withholding_deductions SET remittance_transaction_id = '${IRD}', remitted_on = '${on}', remittance_reference = 'IRD-1' WHERE id = '${id}'`;

describe.skipIf(!runPostgres)('G16 the withholding tax register', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('withholding077'); // runs 077 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Pixel Lanka');
       INSERT INTO parties(id,tenant_id,name) VALUES ('${P}','${T}','SUP-002');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${BANK}','${T}','1100','Bank','asset','debit'),
         ('${WHT}','${T}','2180','Withholding tax payable','liability','credit');
       INSERT INTO business_documents(id,tenant_id,document_type,total,balance_due) VALUES ('${BILL}','${T}','purchase',150000,0);`,
    );
    await corrupt(h, `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${IRD}','${T}','${U}',7500,'${BANK}','2026-06-15');`);
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('adds its checks when the schema push made the table first, as production starts do', async () => {
    expect(await h.exec('admin', 'ALTER TABLE withholding_deductions DROP CONSTRAINT withholding_amounts_ck, DROP CONSTRAINT withholding_dates_ck')).toBeNull();
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
    await expect(deduction(h, { amount: '0' })).rejects.toThrow(/withholding_amounts_ck/);
    await expect(deduction(h, { month: '2026-06' })).rejects.toThrow(/withholding_dates_ck/);
  });

  it('a supplier keeps a rate between 0 and 50 % and a threshold of 0 or more', async () => {
    expect(await h.exec('admin', `UPDATE parties SET wht_rate_bp = 500, wht_threshold = 100000 WHERE id = '${P}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE parties SET wht_rate_bp = 0 WHERE id = '${P}'`)).toMatch(/parties_wht_ck/);
    expect(await h.exec('admin', `UPDATE parties SET wht_threshold = -1 WHERE id = '${P}'`)).toMatch(/parties_wht_ck/);
  });

  it('a new deduction is not yet paid to the IRD', async () => {
    await expect(deduction(h, { remitted_on: '2026-06-15' })).rejects.toThrow(/COREGUARD G16/);
    expect(await deduction(h)).toMatch(/^d2/);
  });

  it('refuses tax of nothing, more than the payment, or a month that is not the date’s', async () => {
    await expect(deduction(h, { amount: '0' })).rejects.toThrow(/withholding_amounts_ck/);
    await expect(deduction(h, { amount: '200000.00' })).rejects.toThrow(/withholding_amounts_ck/);
    await expect(deduction(h, { month: '2026-06' })).rejects.toThrow(/withholding_dates_ck/);
  });

  it('is never deleted', async () => {
    const id = await deduction(h);
    expect(await h.exec('admin', `DELETE FROM withholding_deductions WHERE id = '${id}'`)).toMatch(/COREGUARD G16/);
  });

  it('what was kept never changes', async () => {
    const id = await deduction(h);
    for (const set of ["amount = 5000", "gross_amount = 140000", "rate_bp = 250", "deducted_on = '2026-05-06'", "certificate_number = 'X'", `account_id = '${BANK}'`]) {
      expect(await h.exec('admin', `UPDATE withholding_deductions SET ${set} WHERE id = '${id}'`), set).toMatch(/COREGUARD G16/);
    }
  });

  it('is paid to the IRD once, on or after the day it was kept, and stays paid', async () => {
    const early = await deduction(h);
    expect(await h.exec('admin', remit(early, '2026-05-01'))).toMatch(/COREGUARD G16: tax is paid to the IRD on or after/);
    const id = await deduction(h);
    expect(await h.exec('admin', remit(id))).toBeNull();
    expect(await h.exec('admin', `UPDATE withholding_deductions SET remitted_on = '2026-06-16' WHERE id = '${id}'`)).toMatch(/COREGUARD G16: tax paid to the IRD stays paid/);
    expect(await h.exec('admin', `UPDATE withholding_deductions SET remittance_transaction_id = NULL, remitted_on = NULL WHERE id = '${id}'`)).toMatch(
      /COREGUARD G16/,
    );
  });

  it('the same payment has one deduction', async () => {
    await deduction(h);
    expect(
      await h.exec(
        'admin',
        `INSERT INTO withholding_deductions(tenant_id,payment_transaction_id,party_id,document_id,account_id,deducted_on,month,gross_amount,rate_bp,amount,certificate_number)
         VALUES ('${T}','${PAY(n)}','${P}','${BILL}','${WHT}','2026-05-05','2026-05',150000,500,7500,'WHT-dup')`,
      ),
    ).toMatch(/withholding_payment_uq/);
  });
});
