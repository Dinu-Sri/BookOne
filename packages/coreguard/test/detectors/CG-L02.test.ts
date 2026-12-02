import { corrupt, postingSql, type Posting } from '../clean-company';
import { detector } from '../detector';

let planted: Posting;

detector('CG-L02', [
  {
    name: 'finds an entry without a credit line',
    plant: async (h, c) => {
      const p = postingSql(c, '2026-03-01', [['1100', 'debit', '100']]);
      planted = p.posting;
      await corrupt(h, p.sql);
    },
    expect: () => [{ subject: { kind: 'missing_side', journalEntryId: planted.entry }, difference: null, message: /1 debit and 0 credit/ }],
  },
  {
    name: 'finds live lines on a voided entry',
    plant: (h, c) => corrupt(h, `UPDATE journal_entries SET voided_at = now() WHERE id = '${c.receipt.entry}';`),
    expect: (c) =>
      c.receipt.lines.map((line) => ({ subject: { kind: 'orphan_line', journalEntryId: c.receipt.entry, journalLineId: line }, difference: null })),
  },
]);
