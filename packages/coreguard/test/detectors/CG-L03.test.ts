import { corrupt, postingSql } from '../clean-company';
import { detector } from '../detector';

detector('CG-L03', [
  {
    name: 'finds a trial balance out by one cent',
    plant: (h, c) => corrupt(h, postingSql(c, '2026-03-01', [['1100', 'debit', '100'], ['4000', 'credit', '99.99']]).sql),
    expect: () => [{ subject: { report: 'trial_balance' }, difference: '1' }],
  },
]);
