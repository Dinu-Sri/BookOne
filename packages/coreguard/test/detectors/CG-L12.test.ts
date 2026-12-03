import { must } from '../clean-company';
import { detector } from '../detector';

detector('CG-L12', [
  {
    name: 'finds a transaction that no audit row was written with',
    plant: (h, c) => must(h, 'admin', `DELETE FROM audit_log WHERE record_id = '${c.capital.tx}'`),
    expect: (c) => [{ subject: { transactionId: c.capital.tx }, difference: null }],
  },
  {
    name: 'does not judge transactions from before the posting service',
    plant: (h, c) =>
      must(h, 'admin', `DELETE FROM audit_log WHERE record_id = '${c.capital.tx}';
        UPDATE coreguard.migration_runs SET created_at = now() + interval '1 hour' WHERE file = '064_coreguard_operations.sql'`),
    expect: () => [],
    restore: (h) => must(h, 'admin', `UPDATE coreguard.migration_runs SET created_at = '2020-01-01' WHERE file = '064_coreguard_operations.sql'`),
  },
]);
