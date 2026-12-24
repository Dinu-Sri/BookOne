/** Guard G30 (migration 111): no exempt goods on a tax invoice (gazette 2481/22, Annexure I, rule 4.2). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const T = 'f3000000-0000-0000-0000-000000000001';
const SOAP = 'f3000000-0000-0000-0000-0000000000a1';
const RICE = 'f3000000-0000-0000-0000-0000000000a2';
const G30 = /COREGUARD G30/;
let n = 0;
const id = () => `f3010000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;

describe.skipIf(!runPostgres)('G30 exempt goods on a tax invoice', () => {
  let h: Harness;
  const doc = async (number: string | null, type = 'sales_invoice') => {
    const made = id();
    await must(
      h,
      'maint',
      `BEGIN; SET LOCAL bookone.ledger_maintenance = 'archive_restore';
       INSERT INTO business_documents(id,tenant_id,document_type,status,invoice_kind,issue_date,tax_invoice_number)
       VALUES ('${made}','${T}','${type}','open','tax_invoice','2026-07-15',${number === null ? 'NULL' : `'${number}'`}); COMMIT;`,
    );
    return made;
  };
  const line = (document: string, product: string | null) =>
    `INSERT INTO business_document_lines(tenant_id,document_id,product_id,line_total) VALUES ('${T}','${document}',${product ? `'${product}'` : 'NULL'},100);`;

  beforeAll(async () => {
    h = await createHarness('taxgoods111', ['sentinel_tables.sql']);
    await must(
      h,
      'admin',
      `INSERT INTO tenants(id,name) VALUES ('${T}','T');
       INSERT INTO inventory_products(id,tenant_id,sku,tax_status) VALUES ('${SOAP}','${T}','SOAP','standard'),('${RICE}','${T}','RICE','exempt');`,
    );
  }, 120_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('takes goods with VAT and free-text lines', async () => {
    const d = await doc('26JUL_01_1');
    expect(await h.exec('app', line(d, SOAP) + line(d, null))).toBeNull();
  });

  it('refuses exempt goods, on an invoice and on a POS bill, and a line changed to them', async () => {
    expect(await h.exec('app', line(await doc('26JUL_01_2'), RICE))).toMatch(G30);
    expect(await h.exec('app', line(await doc('26JUL_01_3', 'pos_sale'), RICE))).toMatch(G30);
    const d = await doc('26JUL_01_4');
    await must(h, 'app', line(d, SOAP));
    expect(await h.exec('app', `UPDATE business_document_lines SET product_id = '${RICE}' WHERE document_id = '${d}'`)).toMatch(G30);
  });

  it('allows them where there is no tax invoice number: a draft, a mixed POS bill, a commercial invoice', async () => {
    expect(await h.exec('app', line(await doc(null), RICE))).toBeNull();
    expect(await h.exec('app', line(await doc(null, 'pos_sale'), RICE))).toBeNull();
  });

  it('leaves invoices numbered in the old form alone, and lets a backup bring any invoice back', async () => {
    expect(await h.exec('app', line(await doc('26JUL_01/1'), RICE))).toBeNull();
    const d = await doc('26JUL_01_5');
    expect(await h.exec('maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'archive_restore'; ${line(d, RICE)} COMMIT;`)).toBeNull();
  });
});
