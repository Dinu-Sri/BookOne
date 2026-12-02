import { corrupt, must, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';
import type { Harness } from '../pg-harness';

const locks = new Map<string, string>();
const rememberLock = async (h: Harness, c: Company) => {
  locks.set(c.tenant, await h.scalar('admin', `SELECT id FROM period_locks WHERE tenant_id = '${c.tenant}'`));
};

detector('CG-S03', [
  {
    name: 'finds a closed month whose balances changed',
    plant: async (h, c) => {
      await rememberLock(h, c);
      await corrupt(h, postingSql(c, '2026-01-31', [['1100', 'debit', '5'], ['4000', 'credit', '5']]).sql);
    },
    expect: (c) => [{ subject: { kind: 'changed', lockId: locks.get(c.tenant), period: '2026-01' }, difference: null }],
  },
  {
    name: 'finds a closed month without a fingerprint',
    plant: async (h, c) => {
      await rememberLock(h, c);
      await must(h, 'admin', `DELETE FROM coreguard.period_fingerprints WHERE tenant_id = '${c.tenant}'`);
    },
    expect: (c) => [{ subject: { kind: 'no_fingerprint', lockId: locks.get(c.tenant), period: '2026-01' }, difference: null }],
  },
]);
