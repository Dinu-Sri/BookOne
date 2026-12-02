import { randomUUID } from 'node:crypto';
import { must, postingSql } from '../clean-company';
import { detector } from '../detector';

const source = randomUUID();

detector('CG-A11', [
  {
    name: 'finds a document posted twice while the database index was missing',
    plant: async (h, c) => {
      const one = postingSql(c, '2026-03-01', [['1100', 'debit', '5'], ['4000', 'credit', '5']]);
      const two = postingSql(c, '2026-03-02', [['1100', 'debit', '5'], ['4000', 'credit', '5']]);
      const stamp = `UPDATE transactions SET source_kind = 'business_document', source_id = '${source}'`;
      await must(h, 'admin', 'DROP INDEX cg_post_once_live');
      await must(h, 'maint', `BEGIN; SET LOCAL bookone.ledger_maintenance = 'coreguard_corruption'; ${one.sql} ${two.sql} ${stamp} WHERE id IN ('${one.posting.tx}','${two.posting.tx}'); COMMIT;`);
    },
    expect: () => [{ subject: { sourceKind: 'business_document', sourceId: source, postings: '2' }, difference: null }],
  },
]);
