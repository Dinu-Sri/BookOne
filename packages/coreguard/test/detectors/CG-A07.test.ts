import { must, postingSql } from '../clean-company';
import { detector } from '../detector';

let tx = '';

detector('CG-A07', [
  {
    name: 'finds money in with the amount and customer of an invoice of the day before',
    plant: async (h, c) => {
      const p = postingSql(c, '2026-02-04', [['1100', 'debit', '1180'], ['4000', 'credit', '1180']]);
      tx = p.posting.tx;
      await must(h, 'app', `BEGIN; ${p.sql} COMMIT;`);
      await must(h, 'admin', `SET session_replication_role = replica; UPDATE transactions SET party = 'Customer', amount = 1180 WHERE id = '${tx}'`);
    },
    expect: (c) => [{ subject: { transactionId: tx, documentId: c.docs.invoice }, difference: null }],
  },
  {
    name: 'does not report another customer or a later day',
    plant: async (h, c) => {
      const other = postingSql(c, '2026-02-04', [['1100', 'debit', '1180'], ['4000', 'credit', '1180']]);
      const late = postingSql(c, '2026-02-06', [['1100', 'debit', '1180'], ['4000', 'credit', '1180']]);
      await must(h, 'app', `BEGIN; ${other.sql} ${late.sql} COMMIT;`);
      await must(h, 'admin', `SET session_replication_role = replica; UPDATE transactions SET party = 'Someone', amount = 1180 WHERE id = '${other.posting.tx}';
        UPDATE transactions SET party = 'Customer', amount = 1180 WHERE id = '${late.posting.tx}'`);
    },
    expect: () => [],
  },
]);
