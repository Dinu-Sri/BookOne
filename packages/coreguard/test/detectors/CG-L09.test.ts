import { corrupt, must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';

const MIRROR: Array<[string, string, string]> = [['1100', 'credit', '400'], ['1300', 'debit', '400']];
const reversal = (c: Company, lines = MIRROR) => postingSql(c, '2026-03-01', lines, { reverses: c.receipt.tx });
let tx = '';

detector('CG-L09', [
  {
    name: 'finds a reversal whose original does not point back',
    plant: async (h, c) => {
      const r = reversal(c);
      tx = r.posting.tx;
      await must(h, 'app', `BEGIN; ${r.sql} COMMIT;`);
    },
    expect: (c) => [{ subject: { kind: 'link_not_symmetric', reversalId: tx, originalId: c.receipt.tx }, difference: null }],
  },
  {
    name: 'a correct pair is not a finding',
    plant: async (h, c) => {
      const r = reversal(c);
      await must(h, 'app', `BEGIN; ${r.sql} UPDATE transactions SET reversed_by_transaction_id = '${r.posting.tx}' WHERE id = '${c.receipt.tx}'; COMMIT;`);
    },
    expect: () => [],
  },
  {
    name: 'finds a reversal whose lines do not mirror the original',
    plant: async (h, c) => {
      const r = reversal(c, [['1100', 'credit', '390'], ['1300', 'debit', '390']]);
      tx = r.posting.tx;
      await must(h, 'app', `BEGIN; ${r.sql} UPDATE transactions SET reversed_by_transaction_id = '${tx}' WHERE id = '${c.receipt.tx}'; COMMIT;`);
    },
    expect: (c) => [{ subject: { kind: 'lines_not_mirrored', reversalId: tx, originalId: c.receipt.tx }, difference: null }],
  },
  {
    name: 'finds a second reversal of the same entry',
    plant: async (h, c) => {
      const one = reversal(c);
      const two = reversal(c);
      tx = two.posting.tx;
      await must(h, 'app', `BEGIN; ${one.sql} UPDATE transactions SET reversed_by_transaction_id = '${one.posting.tx}' WHERE id = '${c.receipt.tx}'; COMMIT;`);
      await corrupt(h, two.sql);
    },
    expect: (c) => [
      { subject: { kind: 'link_not_symmetric', reversalId: tx, originalId: c.receipt.tx }, difference: null },
      { subject: { kind: 'reversed_twice', reversalId: '', originalId: c.receipt.tx }, difference: null },
    ],
  },
]);
