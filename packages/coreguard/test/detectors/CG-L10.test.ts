import { corrupt, postingSql, type Posting } from '../clean-company';
import { detector } from '../detector';

let planted: Posting;

detector('CG-L10', [
  {
    name: 'finds an entry written into January after January was closed',
    plant: async (h, c) => {
      const p = postingSql(c, '2026-01-31', [['1100', 'debit', '5'], ['4000', 'credit', '5']]);
      planted = p.posting;
      await corrupt(h, p.sql);
    },
    expect: () => [{ subject: { journalEntryId: planted.entry, period: '2026-01' }, difference: null }],
  },
]);
