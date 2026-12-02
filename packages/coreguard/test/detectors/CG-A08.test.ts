import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

const other = randomUUID();

detector('CG-A08', [
  {
    name: 'finds a receipt booked on another customer, which the control total cannot show',
    plant: async (h, c) => {
      await must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${other}','${c.tenant}','Other customer')`);
      await corrupt(h, `UPDATE journal_lines SET party_id = '${other}' WHERE journal_entry_id = '${c.receipt.entry}' AND party_id IS NOT NULL;`);
    },
    expect: (c) => [
      { subject: { role: 'ar', partyId: c.customer, party: 'Customer' }, difference: '40000' },
      { subject: { role: 'ar', partyId: other, party: 'Other customer' }, difference: '-40000' },
    ],
  },
  {
    name: 'finds an advance in the ledger that the advances list does not have',
    plant: (h, c) => must(h, 'app', `BEGIN; ${postingSql(c, '2026-03-01', [['1100', 'debit', '30'], ['2400', 'credit', '30']]).sql} COMMIT;`),
    expect: (c) => [{ subject: { role: 'customer_advance', partyId: c.customer, party: 'Customer' }, difference: '3000' }],
  },
  {
    name: 'reads the customer of an old line from its document, and follows a merged customer; then finds a changed balance',
    plant: async (h, c) => {
      const kept = randomUUID();
      await corrupt(h, `UPDATE journal_lines SET party_id = NULL WHERE journal_entry_id IN ('${c.invoice.entry}','${c.receipt.entry}');`);
      await must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${kept}','${c.tenant}','Kept customer');
        UPDATE parties SET merged_into_id = '${kept}' WHERE id = '${c.customer}';
        UPDATE business_documents SET party_id = '${kept}' WHERE party_id = '${c.customer}';`);
      await corrupt(h, `UPDATE business_documents SET balance_due = balance_due - 1 WHERE id = '${c.docs.bill}';`);
    },
    expect: (c) => [{ subject: { role: 'ap', partyId: c.supplier, party: 'Supplier' }, difference: '100' }],
  },
]);
