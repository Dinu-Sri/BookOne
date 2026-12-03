import { must } from '../clean-company';
import { detector } from '../detector';

const row = (age: string) => `INSERT INTO coreguard.bypass_log(reason,table_name,operation,created_at) VALUES ('archive_restore','journal_lines','INSERT',now() - interval '${age}')`;
const clear = { restore: (h: Parameters<typeof must>[0]) => must(h, 'admin', 'DELETE FROM coreguard.bypass_log') };

detector('CG-P04', [
  {
    name: 'finds maintenance use in the last 24 hours',
    plant: (h) => must(h, 'admin', `${row('2 hours')}; ${row('1 hour')}`),
    expect: () => [{ subject: { reason: 'archive_restore' }, difference: null, message: /2 statements/ }],
    ...clear,
  },
  { name: 'does not report older use', plant: (h) => must(h, 'admin', row('25 hours')), expect: () => [], ...clear },
]);
