import { must, postingSql, corrupt, type Company, type Posting } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

/** CG-D05: a move between departments that changed an account, written past guard G33 (migration 118). */
let posted: Posting;
type Lines = Parameters<typeof postingSql>[2];

/** Posted as an ordinary entry; then its source says it was a move, which is what the guard would have refused. */
async function plantMove(h: Harness, c: Company, lines: Lines) {
  const made = postingSql(c, '2026-04-20', lines);
  posted = made.posting;
  await must(h, 'app', `BEGIN; ${made.sql} COMMIT;`);
  await corrupt(h, `UPDATE transactions SET source_kind = 'department_move', source_id = '${posted.tx}' WHERE id = '${posted.tx}';`);
}

detector('CG-D05', [
  { name: 'accepts a move that puts back what it takes out', plant: (h, c) => plantMove(h, c, [['4000', 'debit', '250.00'], ['4000', 'credit', '250.00']]), expect: () => [] },
  {
    name: 'finds a move from one account to another',
    plant: (h, c) => plantMove(h, c, [['5000', 'debit', '250.00'], ['4000', 'credit', '250.00']]),
    expect: () => [
      { subject: { journalEntryId: posted.entry, account: '4000' }, difference: '-25000', message: /changed account 4000 by/ },
      { subject: { journalEntryId: posted.entry, account: '5000' }, difference: '25000', message: /changed account 5000 by/ },
    ],
  },
  {
    name: 'finds a move on a balance sheet account',
    plant: (h, c) => plantMove(h, c, [['1100', 'debit', '250.00'], ['1100', 'credit', '250.00']]),
    expect: () => [{ subject: { journalEntryId: posted.entry, account: '1100' }, difference: '0', message: /account 1100, which is not income/ }],
  },
]);
