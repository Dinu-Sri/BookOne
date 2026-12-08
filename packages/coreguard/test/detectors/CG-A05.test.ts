import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

const returned = randomUUID();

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
  {
    name: 'reads a returned cheque from its receivable line only: the bank line is the cheque going back out (revision 2)',
    plant: async (h, c) => {
      const good = postingSql(c, '2026-02-13', [['1300', 'debit', '400'], ['1100', 'credit', '400']]);
      const short = postingSql(c, '2026-02-13', [['1300', 'debit', '300'], ['1100', 'credit', '300']]);
      const doc = (id: string, tx: string, n: string) =>
        `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,total,balance_due)
         VALUES ('${id}','${c.tenant}','${c.customer}','${tx}','returned_cheque','${n}','open',now(),400,400,400);`;
      await corrupt(h, `${good.sql} ${short.sql} ${doc(randomUUID(), good.posting.tx, 'CHQ-RTN-0001')} ${doc(returned, short.posting.tx, 'CHQ-RTN-0002')}`);
    },
    expect: () => [{ subject: { kind: 'amount_differs', documentId: returned, number: 'CHQ-RTN-0002' }, difference: '-10000' }],
  },
]);
