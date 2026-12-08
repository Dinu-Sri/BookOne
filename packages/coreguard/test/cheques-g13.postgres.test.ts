/** Guard G13 (migration 074): the cheque register (docs/CHEQUE_MANAGEMENT_DESIGN.md, rule HW-03). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { corrupt, must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/074_cheques.sql');
const T = 'c0000000-0000-0000-0000-000000000001';
const T2 = 'c0000000-0000-0000-0000-000000000002';
const U = 'c0000000-0000-0000-0000-000000000003';
const P = 'c0000000-0000-0000-0000-000000000004';
const BANK = 'c0000000-0000-0000-0000-000000000005';
const RCPT = 'c0000000-0000-0000-0000-000000000006';
const DISH = 'c0000000-0000-0000-0000-000000000007';
const RTN = 'c0000000-0000-0000-0000-000000000008';

let n = 0;
/** A new pending cheque; returns its id. */
async function cheque(h: Harness, values: Partial<Record<string, string>> = {}): Promise<string> {
  n += 1;
  const id = `c1000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const row = { cheque_number: `10000${n}`, bank_name: "People's Bank", cheque_date: '2026-05-10', amount: '864940.00', status: 'pending', ...values };
  const cols = Object.keys(row);
  await must(
    h,
    'admin',
    `INSERT INTO cheques(id,tenant_id,party_id,direction,received_on,${cols.join(',')})
     VALUES ('${id}','${T}','${P}','received','2026-04-20',${cols.map((c) => `'${String(row[c as keyof typeof row]).replace(/'/g, "''")}'`).join(',')})`,
  );
  return id;
}
const deposit = (id: string, on = '2026-05-10') =>
  `UPDATE cheques SET status = 'deposited', deposited_on = '${on}', deposit_account_id = '${BANK}', receipt_transaction_ids = ARRAY['${RCPT}']::uuid[] WHERE id = '${id}'`;
const dishonour = (id: string, on = '2026-05-13') =>
  `UPDATE cheques SET status = 'dishonoured', dishonoured_on = '${on}', dishonour_reason = 'Insufficient funds', dishonour_transaction_id = '${DISH}', returned_document_id = '${RTN}' WHERE id = '${id}'`;

describe.skipIf(!runPostgres)('G13 the cheque register', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness('cheques074'); // runs 074 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Gampaha Hardware'),('${T2}','Another company');
       INSERT INTO parties(id,tenant_id,name) VALUES ('${P}','${T}','CUS-001');
       INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${BANK}','${T}','1100','Bank','asset','debit');
       INSERT INTO business_documents(id,tenant_id,document_type,total,balance_due) VALUES ('${RTN}','${T}','returned_cheque',864940,864940);`,
    );
    // Only the ids matter here; a receipt without its journal would trip G07, so they are planted as maintenance.
    await corrupt(
      h,
      `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES
         ('${RCPT}','${T}','${U}',864940,'${BANK}','2026-05-10'),('${DISH}','${T}','${U}',864940,'${BANK}','2026-05-13');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
  });

  it('a new cheque starts pending', async () => {
    await expect(cheque(h, { status: 'deposited' })).rejects.toThrow(/COREGUARD G13/);
    expect(await cheque(h)).toMatch(/^c1/);
  });

  it('refuses an amount of nothing or less', async () => {
    await expect(cheque(h, { amount: '0' })).rejects.toThrow(/amount|check/i);
  });

  it('a cheque is never deleted, it is cancelled', async () => {
    const id = await cheque(h);
    expect(await h.exec('admin', `DELETE FROM cheques WHERE id = '${id}'`)).toMatch(/COREGUARD G13/);
  });

  it('what is written on the cheque never changes', async () => {
    const id = await cheque(h);
    for (const set of ["amount = 1", "cheque_number = '9'", "bank_name = 'Other'", "cheque_date = '2026-06-01'", `party_id = '${U}'`, "direction = 'issued'"]) {
      expect(await h.exec('admin', `UPDATE cheques SET ${set} WHERE id = '${id}'`), set).toMatch(/COREGUARD G13/);
    }
    expect(await h.exec('admin', `UPDATE cheques SET note = 'Kept in the safe' WHERE id = '${id}'`)).toBeNull();
  });

  it('a post-dated cheque is not deposited before its date', async () => {
    const id = await cheque(h);
    expect(await h.exec('admin', deposit(id, '2026-05-09'))).toMatch(/COREGUARD G13.*before the date/);
  });

  it('a deposit needs the account, the date and its receipts', async () => {
    const id = await cheque(h);
    expect(await h.exec('admin', `UPDATE cheques SET status = 'deposited', deposited_on = '2026-05-10', deposit_account_id = '${BANK}' WHERE id = '${id}'`)).toMatch(
      /COREGUARD G13/,
    );
    expect(await h.exec('admin', deposit(id))).toBeNull();
  });

  it('only pending → deposited → dishonoured, and pending → cancelled', async () => {
    const a = await cheque(h);
    expect(await h.exec('admin', dishonour(a))).toMatch(/COREGUARD G13/);
    expect(await h.exec('admin', `UPDATE cheques SET status = 'cancelled', cancelled_on = '2026-04-25', cancel_reason = 'Replaced' WHERE id = '${a}'`)).toBeNull();
    expect(await h.exec('admin', deposit(a))).toMatch(/COREGUARD G13/);

    const b = await cheque(h);
    expect(await h.exec('admin', deposit(b))).toBeNull();
    expect(await h.exec('admin', `UPDATE cheques SET status = 'cancelled', cancelled_on = '2026-05-11', cancel_reason = 'x' WHERE id = '${b}'`)).toMatch(
      /COREGUARD G13/,
    );
    expect(await h.exec('admin', `UPDATE cheques SET status = 'dishonoured', dishonoured_on = '2026-05-13' WHERE id = '${b}'`)).toMatch(/COREGUARD G13/);
    expect(await h.exec('admin', dishonour(b, '2026-05-09'))).toMatch(/COREGUARD G13/);
    expect(await h.exec('admin', dishonour(b))).toBeNull();
    expect(await h.exec('admin', `UPDATE cheques SET status = 'deposited' WHERE id = '${b}'`)).toMatch(/COREGUARD G13.*final/);
    expect(await h.exec('admin', `UPDATE cheques SET receipt_transaction_ids = ARRAY[]::uuid[] WHERE id = '${b}'`)).toMatch(/COREGUARD G13/);
  });

  it('the same cheque is not in the register twice, unless the first was cancelled', async () => {
    await cheque(h, { cheque_number: '456789', bank_name: "People's Bank Gampaha" });
    await expect(cheque(h, { cheque_number: '456789', bank_name: "people's bank gampaha " })).rejects.toThrow(/cg_cheques_same_cheque/);
    const other = await cheque(h, { cheque_number: '777', bank_name: 'HNB' });
    await must(h, 'admin', `UPDATE cheques SET status = 'cancelled', cancelled_on = '2026-04-21', cancel_reason = 'Wrong amount' WHERE id = '${other}'`);
    expect(await cheque(h, { cheque_number: '777', bank_name: 'HNB' })).toMatch(/^c1/);
  });

  it('a login outside the company sees none of these cheques', async () => {
    expect(Number(await h.scalar('admin', 'SELECT count(*) FROM cheques'))).toBeGreaterThan(0);
    expect(await h.scalar('app', 'SELECT count(*) FROM cheques')).toBe('0');
    expect(await h.exec('app', `INSERT INTO cheques(tenant_id,party_id,direction,received_on,cheque_number,bank_name,cheque_date,amount) VALUES ('${T2}','${P}','received','2026-04-20','1','B','2026-04-20',5)`)).toMatch(
      /row-level security/,
    );
  });

  it('authorised maintenance can still clean up', async () => {
    expect(await h.exec('maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; DELETE FROM cheques; COMMIT;`)).toBeNull();
  });
});
