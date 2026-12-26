import { randomUUID } from 'node:crypto';
import { corrupt, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-T06: a tax invoice has a number in the gazette's form, used once, and a date of supply (migration 110). */
type Doc = { doc: string; number: string | null; date?: string; supplied?: string | null; at?: string; type?: string; kind?: string; goods?: 'exempt' | 'standard'; tax?: number; shop?: boolean };
const plant = (h: Harness, c: Company, docs: Doc[]) =>
  corrupt(
    h,
    docs
      .map((d) => {
        const [doc, product] = [randomUUID(), randomUUID()];
        const goods = d.goods
          ? `INSERT INTO inventory_products(id,tenant_id,sku,tax_status) VALUES ('${product}','${c.tenant}','${d.doc}','${d.goods}');
             INSERT INTO business_document_lines(tenant_id,document_id,product_id,line_total) VALUES ('${c.tenant}','${doc}','${product}',100);`
          : '';
        const order = d.shop
          ? `WITH shop AS (INSERT INTO commerce_connections(tenant_id,name,kind) VALUES ('${c.tenant}','Shop','custom_api') RETURNING id)
             INSERT INTO commerce_orders(tenant_id,connection_id,external_id,status,total,document_id) SELECT '${c.tenant}',id,'${d.doc}','posted','100.00','${doc}' FROM shop;`
          : '';
        return `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,invoice_kind,issue_date,delivery_date,tax_invoice_number,created_at,subtotal,vat_rate,tax_total)
      VALUES ('${doc}','${c.tenant}','${c.customer}','${c.invoice.tx}','${d.type ?? 'sales_invoice'}','${d.doc}','open','${d.kind ?? 'tax_invoice'}','${d.date ?? '2026-07-05'}',
        ${d.supplied === null ? 'NULL' : `'${d.supplied ?? '2026-07-05'}'`},${d.number === null ? 'NULL' : `'${d.number}'`},'${d.at ?? '2026-07-05'}',${d.goods ? 100 : 0},${d.goods ? 18 : 0},${d.tax ?? 0}); ${goods}${order}`;
      })
      .join('\n'),
  );
const at = (document: string, problem: string) => ({ subject: { document, problem }, difference: null });

detector('CG-T06', [
  {
    name: 'accepts old numbers from before the change, new ones after it, and commercial invoices without one',
    plant: (h, c) =>
      plant(h, c, [
        { doc: 'A1', number: '26JUL_01/1', supplied: null, at: '2026-07-01' },
        { doc: 'A2', number: '26JUL_01_2', at: '2026-07-02' },
        { doc: 'A3', number: '26JUL_01_3', at: '2026-07-03', type: 'pos_sale' },
        { doc: 'A4', number: null, supplied: null, kind: 'commercial' },
      ]),
    expect: () => [],
  },
  { name: 'finds a tax invoice without a number', plant: (h, c) => plant(h, c, [{ doc: 'B1', number: null }]), expect: () => [at('B1', 'no_number')] },
  {
    name: 'finds a number of another form or another month',
    plant: (h, c) => plant(h, c, [{ doc: 'C1', number: '26JUL-01-1' }, { doc: 'C2', number: '26AUG_01_1' }]),
    expect: () => [at('C1', 'not_the_format'), at('C2', 'not_the_format')],
  },
  {
    name: 'finds an old number given after the change',
    plant: (h, c) => plant(h, c, [{ doc: 'D1', number: '26JUL_01_1', at: '2026-07-01' }, { doc: 'D2', number: '26JUL_01/2', at: '2026-07-02' }]),
    expect: () => [at('D2', 'old_format')],
  },
  {
    name: 'finds one number on two invoices',
    plant: (h, c) => plant(h, c, [{ doc: 'E1', number: '26JUL_01/1' }, { doc: 'E2', number: '26JUL_01/1' }]),
    expect: () => [at('E1', 'number_used_twice'), at('E2', 'number_used_twice')],
  },
  { name: 'finds a missing date of supply', plant: (h, c) => plant(h, c, [{ doc: 'F1', number: '26JUL_01_1', supplied: null }]), expect: () => [at('F1', 'no_date_of_supply')] },
  { name: 'finds exempt goods on a tax invoice', plant: (h, c) => plant(h, c, [{ doc: 'G1', number: '26JUL_01_1', goods: 'exempt' }]), expect: () => [at('G1', 'exempt_goods')] },
  {
    name: 'accepts a POS bill with exempt goods and no number, an old invoice with them, and goods made exempt after they were sold with VAT',
    plant: (h, c) =>
      plant(h, c, [
        { doc: 'H1', number: null, type: 'pos_sale', goods: 'exempt' },
        { doc: 'H2', number: '26JUL_01/1', goods: 'exempt', at: '2026-07-01' },
        { doc: 'H3', number: '26JUL_01_2', goods: 'exempt', tax: 18, at: '2026-07-02' },
      ]),
    expect: () => [],
  },
  { name: 'accepts a shop order with taxed and exempt goods and no number', plant: (h, c) => plant(h, c, [{ doc: 'J1', number: null, goods: 'exempt', tax: 9, shop: true }]), expect: () => [] },
  {
    name: 'finds a mixed invoice without a number that no shop order made, and a shop order without one when all its goods carry VAT',
    plant: (h, c) => plant(h, c, [{ doc: 'K1', number: null, goods: 'exempt', tax: 9 }, { doc: 'K2', number: null, goods: 'standard', tax: 18, shop: true }]),
    expect: () => [at('K1', 'no_number'), at('K2', 'no_number')],
  },
  { name: 'finds a POS tax invoice without a number when all its goods carry VAT', plant: (h, c) => plant(h, c, [{ doc: 'I1', number: null, type: 'pos_sale', goods: 'standard', tax: 18 }]), expect: () => [at('I1', 'no_number')] },
]);
