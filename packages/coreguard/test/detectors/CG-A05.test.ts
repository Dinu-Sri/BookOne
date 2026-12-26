import { randomUUID } from 'node:crypto';
import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

const returned = randomUUID();
const points = randomUUID();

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
  {
    name: 'reads a chargeback from its receivable line only: the other line is the clearing account of the gateway (revision 4)',
    plant: async (h, c) => {
      const clearing = randomUUID();
      await must(h, 'admin', `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side,control_role) VALUES ('${clearing}','${c.tenant}','1210','Gateway clearing','asset','debit','card_clearing')`);
      const p = postingSql({ ...c, accounts: { ...c.accounts, 1210: clearing } }, '2026-02-13', [['1300', 'debit', '400'], ['1210', 'credit', '400']]);
      await corrupt(h, `${p.sql} INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,total,balance_due)
         VALUES ('${randomUUID()}','${c.tenant}','${c.customer}','${p.posting.tx}','customer_debit_note','DN-C-0001','open',now(),400,400,400);`);
    },
    expect: () => [],
  },
  {
    name: 'reads loyalty points paying part of a POS sale as a tender (revision 3)',
    plant: async (h, c) => {
      await must(h, 'admin', `INSERT INTO accounts(id,tenant_id,code,name,type,normal_side) VALUES ('${points}','${c.tenant}','2430','Loyalty points liability','liability','credit')`);
      await corrupt(
        h,
        `UPDATE business_documents SET document_type = 'pos_sale' WHERE id = '${c.docs.invoice}';
         UPDATE journal_lines SET amount = 1130 WHERE journal_entry_id = '${c.invoice.entry}' AND account_id = '${c.accounts['1300']}';
         INSERT INTO journal_lines(tenant_id,journal_entry_id,account_id,side,amount) VALUES ('${c.tenant}','${c.invoice.entry}','${points}','debit',50);`,
      );
    },
    expect: () => [],
  },
]);
