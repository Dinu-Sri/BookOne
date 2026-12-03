import { must, postingSql } from '../clean-company';
import { detector } from '../detector';

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let entry = '';

detector('CG-L11', [
  {
    name: 'finds an entry dated 40 days ahead, not one dated 20 days ahead',
    plant: async (h, c) => {
      const far = postingSql(c, day(40), [['1100', 'debit', '5'], ['4000', 'credit', '5']]);
      const near = postingSql(c, day(20), [['1100', 'debit', '5'], ['4000', 'credit', '5']]);
      entry = far.posting.entry;
      await must(h, 'app', `BEGIN; ${far.sql} ${near.sql} COMMIT;`);
    },
    expect: () => [{ subject: { entryId: entry, entryDate: day(40) }, difference: null }],
  },
]);
