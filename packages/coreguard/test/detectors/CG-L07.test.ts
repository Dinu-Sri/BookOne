import { corrupt } from '../clean-company';
import { detector } from '../detector';

detector('CG-L07', [
  {
    name: 'finds a balanced entry flagged as not balanced',
    plant: (h, c) => corrupt(h, `UPDATE journal_entries SET is_balanced = '0' WHERE id = '${c.receipt.entry}';`),
    expect: (c) => [{ subject: { journalEntryId: c.receipt.entry }, difference: null }],
  },
]);
