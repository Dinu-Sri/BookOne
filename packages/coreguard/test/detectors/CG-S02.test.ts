import { corrupt } from '../clean-company';
import { detector } from '../detector';

detector('CG-S02', [
  {
    name: 'finds cash that moved in another month than its transaction says',
    plant: (h, c) => corrupt(h, `UPDATE journal_entries SET entry_date = '2026-03-10' WHERE id = '${c.receipt.entry}';`),
    expect: (c) => [
      { subject: { accountId: c.accounts['1100'], account: '1100', month: '2026-02' }, difference: '-40000' },
      { subject: { accountId: c.accounts['1100'], account: '1100', month: '2026-03' }, difference: '40000' },
    ],
  },
]);
