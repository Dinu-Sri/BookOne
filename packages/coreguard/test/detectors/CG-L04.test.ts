import { corrupt } from '../clean-company';
import { detector } from '../detector';

const LONE = 'e4000000-0000-0000-0000-000000000001';

detector('CG-L04', [
  {
    name: 'finds a transaction without a journal entry',
    plant: (h, c) =>
      corrupt(
        h,
        `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date)
           VALUES ('${LONE}','${c.tenant}','${c.user}',100,'${c.accounts['1100']}','2026-03-01');`,
      ),
    expect: () => [{ subject: { kind: 'entry_count', transactionId: LONE }, difference: null, message: /has 0 live journal entries/ }],
  },
  {
    name: 'finds a live entry on a voided transaction',
    plant: (h, c) => corrupt(h, `UPDATE transactions SET voided_at = now() WHERE id = '${c.receipt.tx}';`),
    expect: (c) => [{ subject: { kind: 'orphan_entry', transactionId: c.receipt.tx, journalEntryId: c.receipt.entry }, difference: null }],
  },
]);
