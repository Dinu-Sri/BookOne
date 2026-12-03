import { must } from '../clean-company';
import { detector } from '../detector';

let last = '';

detector('CG-L13', [
  {
    name: 'finds an entry that was changed with the triggers off',
    plant: (h, c) => must(h, 'admin', `SET session_replication_role = replica; UPDATE journal_lines SET amount = 5001 WHERE journal_entry_id = '${c.capital.entry}'`),
    expect: (c) => [{ subject: { entryId: c.capital.entry, problem: 'entry changed after commit' }, difference: null }],
  },
  {
    name: 'finds a broken chain link',
    plant: async (h, c) => {
      last = await h.scalar('admin', `SELECT journal_entry_id FROM coreguard.ledger_chain WHERE tenant_id = '${c.tenant}' ORDER BY seq DESC LIMIT 1`);
      await must(h, 'admin', `UPDATE coreguard.ledger_chain SET chain_hash = repeat('a', 64) WHERE journal_entry_id = '${last}'`);
    },
    expect: () => [{ subject: { entryId: last, problem: 'chain link broken' }, difference: null }],
  },
]);
