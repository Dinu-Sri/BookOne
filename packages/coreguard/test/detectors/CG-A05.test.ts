import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

detector('CG-A05', [
  {
    name: 'finds an invoice whose receivable line is not its total',
    plant: (h, c) => corrupt(h, `UPDATE business_documents SET total = 1181 WHERE id = '${c.docs.invoice}';`),
    expect: (c) => [{ subject: { kind: 'amount_differs', documentId: c.docs.invoice, number: 'INV-1' }, difference: '-100' }],
  },
  {
    name: 'finds a posted bill without a journal',
    plant: (h, c) => must(h, 'admin', `UPDATE business_documents SET transaction_id = NULL WHERE id = '${c.docs.bill}'`),
    expect: (c) => [{ subject: { kind: 'no_journal', documentId: c.docs.bill, number: 'IMP-1' }, difference: null }],
  },
  {
    name: 'reads a cash sale from its money line',
    plant: async (h, c) => {
      await corrupt(h, `UPDATE journal_lines SET account_id = '${c.accounts['1100']}' WHERE journal_entry_id = '${c.invoice.entry}' AND account_id = '${c.accounts['1300']}';`);
    },
    expect: () => [],
  },
]);
