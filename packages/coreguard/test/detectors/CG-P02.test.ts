import { must } from '../clean-company';
import { detector } from '../detector';

const boot = (n: number) => `00000000-0000-0000-0000-0000000000${n}`;
const row = (n: number, outcome: string) =>
  `INSERT INTO coreguard.migration_runs(boot_id,file,outcome,message) VALUES ('${boot(n)}','061_coreguard_indexes.sql','${outcome}','duplicate key')`;

detector('CG-P02', [
  {
    name: 'finds a failed migration on the latest start',
    plant: (h) => must(h, 'admin', row(21, 'failed')),
    expect: () => [{ subject: { bootId: boot(21), file: '061_coreguard_indexes.sql' }, difference: null, message: /duplicate key/ }],
    restore: (h) => must(h, 'admin', row(22, 'applied')),
  },
  {
    name: 'does not report a failure that a later start fixed',
    plant: (h) => must(h, 'admin', `${row(23, 'failed')}; ${row(24, 'applied')}`),
    expect: () => [],
  },
]);
