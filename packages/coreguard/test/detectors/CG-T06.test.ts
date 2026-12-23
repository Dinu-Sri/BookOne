import { randomUUID } from 'node:crypto';
import { corrupt, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-T06: a tax invoice has a number in the gazette's form, used once, and a date of supply (migration 110). */
type Doc = { doc: string; number: string | null; date?: string; supplied?: string | null; at?: string; type?: string; kind?: string };
const plant = (h: Harness, c: Company, docs: Doc[]) =>
  corrupt(
    h,
    docs
      .map(
        (d) => `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,invoice_kind,issue_date,delivery_date,tax_invoice_number,created_at)
      VALUES ('${randomUUID()}','${c.tenant}','${c.customer}','${c.invoice.tx}','${d.type ?? 'sales_invoice'}','${d.doc}','open','${d.kind ?? 'tax_invoice'}','${d.date ?? '2026-07-05'}',
        ${d.supplied === null ? 'NULL' : `'${d.supplied ?? '2026-07-05'}'`},${d.number === null ? 'NULL' : `'${d.number}'`},'${d.at ?? '2026-07-05'}');`,
      )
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
]);
