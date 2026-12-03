import { randomUUID } from 'node:crypto';
import { allocationSql } from '../allocation-sql';
import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';

const orphan = randomUUID();
let partReceipt = '';

detector('CG-A04', [
  {
    name: 'finds more allocated than the payment, the invoice and its paid amount',
    plant: (h, c) => corrupt(h, allocationSql(c, { payment: c.receipt.tx, invoice: c.invoice.tx, amount: 800 })),
    expect: (c) => [
      { subject: { rule: 'payment_exceeded', id: c.receipt.tx }, difference: '80000' },
      { subject: { rule: 'document_exceeded', id: c.docs.invoice }, difference: '2000' },
      { subject: { rule: 'paid_amount_below', id: c.docs.invoice }, difference: '80000' },
    ],
  },
  {
    name: 'finds a reversing allocation that does not mirror an allocation',
    plant: (h, c) => corrupt(h, allocationSql(c, { id: orphan, payment: c.receipt.tx, invoice: c.invoice.tx, amount: 300, reverses: c.allocation })),
    expect: () => [{ subject: { rule: 'bad_reversal', id: orphan }, difference: '30000' }],
  },
  {
    name: 'accepts a receipt allocated in parts, with one part undone; then finds one part too many',
    plant: async (h, c) => {
      const r = postingSql(c, '2026-03-01', [['1100', 'debit', '70'], ['1300', 'credit', '70']]);
      partReceipt = r.posting.tx;
      const first = randomUUID();
      const a = { payment: r.posting.tx, invoice: c.invoice.tx };
      await corrupt(
        h,
        `${r.sql} ${allocationSql(c, { ...a, id: first, amount: 40, key: 'test-part-00000001' })}
         ${allocationSql(c, { ...a, amount: 40, key: 'test-part-00000002', reverses: first })}
         ${allocationSql(c, { ...a, amount: 70, key: 'test-part-00000003' })}
         UPDATE business_documents SET paid_amount = 470, balance_due = 710 WHERE id = '${c.docs.invoice}';`,
      );
      const { findingsOf } = await import('../detector');
      const clean = await findingsOf(h, 'CG-A04', c.tenant);
      if (clean.length) throw new Error(JSON.stringify(clean, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
      await corrupt(h, `${allocationSql(c, { ...a, amount: 10, key: 'test-part-00000004' })} UPDATE business_documents SET paid_amount = 480, balance_due = 700 WHERE id = '${c.docs.invoice}';`);
    },
    expect: () => [{ subject: { rule: 'payment_exceeded', id: partReceipt }, difference: '1000' }],
  },
]);
