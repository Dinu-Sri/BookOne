import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

const LATE = ['e1400000-0000-0000-0000-000000000001', 'e1400000-0000-0000-0000-000000000002'];

detector('CG-L14', [
  {
    name: 'finds an entry without a seal',
    plant: (h, c) => must(h, 'admin', `DELETE FROM coreguard.entry_seal WHERE journal_entry_id = '${c.receipt.entry}'`),
    expect: (c) => [{ subject: { kind: 'entry_unsealed', id: c.receipt.entry }, difference: null }],
  },
  {
    name: 'finds a transaction without a seal',
    plant: (h, c) => must(h, 'admin', `DELETE FROM coreguard.tx_seal WHERE transaction_id = '${c.receipt.tx}'`),
    expect: (c) => [{ subject: { kind: 'transaction_unsealed', id: c.receipt.tx }, difference: null }],
  },
  {
    name: 'finds lines added to an entry later',
    plant: (h, c) =>
      corrupt(
        h,
        `INSERT INTO journal_lines(id,tenant_id,journal_entry_id,account_id,side,amount) VALUES
          ('${LATE[0]}','${c.tenant}','${c.receipt.entry}','${c.accounts['1100']}','debit',1),
          ('${LATE[1]}','${c.tenant}','${c.receipt.entry}','${c.accounts['4000']}','credit',1);`,
      ),
    expect: () => LATE.map((id) => ({ subject: { kind: 'line_added_later', id }, difference: null })),
  },
  {
    name: 'does not judge rows older than the guards',
    plant: async (h, c) => {
      const p = postingSql(c, '2025-06-01', [['1100', 'debit', '5'], ['4000', 'credit', '5']], { createdAt: '2025-06-01T10:00:00Z' });
      await corrupt(h, p.sql);
      await must(
        h,
        'admin',
        `DELETE FROM coreguard.entry_seal WHERE journal_entry_id = '${p.posting.entry}';
         DELETE FROM coreguard.tx_seal WHERE transaction_id = '${p.posting.tx}'`,
      );
    },
    expect: () => [],
  },
  {
    name: 'still reports an unsealed entry when the boot history is empty (fails closed)',
    plant: (h, c) =>
      must(h, 'admin', `DELETE FROM coreguard.migration_runs; DELETE FROM coreguard.entry_seal WHERE journal_entry_id = '${c.receipt.entry}'`),
    expect: (c) => [{ subject: { kind: 'entry_unsealed', id: c.receipt.entry }, difference: null }],
  },
]);
