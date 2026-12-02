import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

detector('CG-S01', [
  {
    name: 'finds a balance on an account of an unmapped type, and the gap it leaves in the balance sheet',
    plant: (h, c) => must(h, 'admin', `UPDATE accounts SET type = 'income' WHERE id = '${c.accounts['3000']}'`),
    expect: () => [
      { subject: { kind: 'unmapped_type', accountCode: '3000' }, difference: '-500000' },
      { subject: { kind: 'equation' }, difference: '500000' },
    ],
  },
  {
    name: 'finds a balance sheet out by one cent',
    plant: (h, c) => corrupt(h, postingSql(c, '2026-03-01', [['1100', 'debit', '100'], ['4000', 'credit', '99.99']]).sql),
    expect: () => [{ subject: { kind: 'equation' }, difference: '1' }],
  },
]);
