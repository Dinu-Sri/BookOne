/** Guard G29 (migration 110): tax invoice numbers as gazette 2481/22, Annexure I, 4.1 a. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f2900000-0000-0000-0000-000000000001';
const OTHER = 'f2900000-0000-0000-0000-000000000002';
const G29 = /COREGUARD G29/;
let n = 0;
const id = () => `f2910000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

describe.skipIf(!runPostgres)('G29 tax invoice numbers', () => {
  let h: Harness;
  const add = (number: string | null, date = '2026-07-15', o: { id?: string; tenant?: string } = {}) =>
    `INSERT INTO business_documents(id,tenant_id,document_type,status,invoice_kind,issue_date,tax_invoice_number)
     VALUES ('${o.id ?? id()}','${o.tenant ?? T}','sales_invoice','draft','tax_invoice','${date}',${number === null ? 'NULL' : `'${number}'`});`;
  const restored = (body: string) => must(h, 'maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'archive_restore'; ${body} COMMIT;`);

  beforeAll(async () => {
    h = await createHarness('taxnumber110');
    await must(h, 'admin', `INSERT INTO tenants(id,name) VALUES ('${T}','T'),('${OTHER}','O')`);
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('takes the numbers the gazette describes', async () => {
    for (const [number, date] of [
      ['26JUL_BR03_1', '2026-07-01'],
      ['26JUL_01_00125', '2026-07-31'],
      ['27JAN_1_7', '2027-01-01'],
      ['26DEC_ABCDEFGHIJKLMN9_12345678901234567', '2026-12-31'],
    ] as const) {
      expect(await h.exec('app', add(number, date)), number).toBeNull();
    }
  });

  it('refuses any other form, a code without a digit or over 15, and more than 40 characters', async () => {
    for (const bad of ['26JUL_01/2', '26JUL-BR03-2', '26jul_BR03_2', '26JUL_BR 03_2', '26JUL_BR-03_2', '26JUL_COL_2', '26JUL__2', '26JUL_BR03_', '26JUL_BR03_2A', '26JUL_ABCDEFGHIJKLMNO9_2', `26JUL_BR03_${'1'.repeat(30)}`, 'INV-1']) {
      expect(await h.exec('app', add(bad)), bad).toMatch(G29);
    }
  });

  it('holds the number to the month of the invoice', async () => {
    expect(await h.exec('app', add('26JUL_BR03_3', '2026-08-01'))).toMatch(G29);
    expect(await h.exec('app', add('26JUL_BR03_3', '2025-07-01'))).toMatch(G29);
  });

  it('gives a number once in a company, and a voided invoice keeps it', async () => {
    const doc = id();
    await must(h, 'app', add('26JUL_BR03_10', '2026-07-01', { id: doc }));
    await must(h, 'app', `UPDATE business_documents SET voided_at = now() WHERE id = '${doc}'`);
    expect(await h.exec('app', add('26JUL_BR03_10', '2026-07-02'))).toMatch(/cg_tax_invoice_number_uidx/);
    expect(await h.exec('app', add('26JUL_BR03_10', '2026-07-02', { tenant: OTHER }))).toBeNull();
  });

  it('never changes a number or its date once given; a draft gets its number when it is posted', async () => {
    const doc = id();
    await must(h, 'app', add(null, '2026-07-01', { id: doc }));
    await must(h, 'app', `UPDATE business_documents SET issue_date = '2026-07-20' WHERE id = '${doc}'`);
    await must(h, 'app', `UPDATE business_documents SET tax_invoice_number = '26JUL_BR03_20' WHERE id = '${doc}'`);
    for (const change of [`tax_invoice_number = '26JUL_BR03_21'`, 'tax_invoice_number = NULL', `issue_date = '2026-07-21'`]) {
      expect(await h.exec('app', `UPDATE business_documents SET ${change} WHERE id = '${doc}'`), change).toMatch(G29);
    }
    expect(await h.exec('app', `UPDATE business_documents SET status = 'open', tax_invoice_number = '26JUL_BR03_20' WHERE id = '${doc}'`)).toBeNull();
  });

  it('leaves numbers issued in the old form alone, and lets a backup bring them back', async () => {
    const doc = id();
    await restored(add('26JUL_01/1', '2026-07-01', { id: doc }));
    await restored(add('26JUL_01/1', '2026-07-01'));
    expect(await h.exec('app', `UPDATE business_documents SET status = 'paid', issue_date = '2026-07-01' WHERE id = '${doc}'`)).toBeNull();
    expect(await h.exec('app', `UPDATE business_documents SET tax_invoice_number = '26JUL_01_1' WHERE id = '${doc}'`)).toMatch(G29);
  });
});
