import { must, type Company } from '../clean-company';
import { detector } from '../detector';

const set = (doc: 'invoice' | 'bill', values: string) => (h: Parameters<typeof must>[0], c: Company) =>
  must(h, 'app', `UPDATE business_documents SET ${values} WHERE id = '${c.docs[doc]}'`);
const found = (doc: 'invoice' | 'bill', rule: string, difference: string) => (c: Company) => [
  { subject: { documentId: c.docs[doc], documentNumber: doc === 'invoice' ? 'INV-1' : 'IMP-1', rule }, difference },
];

detector('CG-A03', [
  { name: 'finds paid + due ≠ total', plant: set('invoice', 'balance_due = 770'), expect: found('invoice', 'paid_plus_due', '-1000') },
  {
    name: 'finds lines that do not add up to the subtotal before the header discount',
    plant: (h, c) => must(h, 'app', `UPDATE business_document_lines SET line_total = 1051 WHERE id = '${c.invoiceLine}'`),
    expect: found('invoice', 'lines_vs_subtotal', '100'),
  },
  { name: 'finds a total that leaves out part of the freight', plant: set('bill', 'freight_amount = 60'), expect: found('bill', 'total', '-1000') },
  { name: 'finds a total that leaves out all of the freight', plant: set('bill', 'total = 450, balance_due = 450'), expect: found('bill', 'total', '-5000') },
  { name: 'finds a negative invoice balance', plant: set('invoice', 'paid_amount = 1200, balance_due = -20'), expect: found('invoice', 'negative_due', '-2000') },
]);
