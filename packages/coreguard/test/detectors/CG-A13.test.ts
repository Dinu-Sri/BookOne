import { randomUUID } from 'node:crypto';
import { corrupt, postingSql, type Company } from '../clean-company';
import { detector } from '../detector';

/** CG-A13: the cheque register agrees with the books (docs/CHEQUE_MANAGEMENT_DESIGN.md). Cheques are planted as maintenance (past G13). */
type Cheque = { id?: string; status: string; amount: number; receipts?: string[]; dishonour?: string; returned?: string };

const chequeSql = (c: Company, q: Cheque) => {
  const id = q.id ?? randomUUID();
  const receipts = q.receipts?.length ? `ARRAY[${q.receipts.map((r) => `'${r}'`).join(',')}]::uuid[]` : 'NULL';
  return `SELECT set_config('app.current_tenant_id','${c.tenant}',true); INSERT INTO cheques(id,tenant_id,party_id,cheque_number,bank_name,cheque_date,received_on,amount,status,deposit_account_id,deposited_on,receipt_transaction_ids,
     dishonoured_on,dishonour_transaction_id,returned_document_id)
   VALUES ('${id}','${c.tenant}','${c.customer}','${id.slice(0, 8)}','BOC','2026-02-10','2026-02-01',${q.amount},'${q.status}',
     ${q.receipts ? `'${c.accounts['1100']}'` : 'NULL'},${q.receipts ? "'2026-02-10'" : 'NULL'},${receipts},
     ${q.dishonour ? "'2026-02-13'" : 'NULL'},${q.dishonour ? `'${q.dishonour}'` : 'NULL'},${q.returned ? `'${q.returned}'` : 'NULL'});`;
};
const returnedSql = (c: Company, id: string, tx: string, total: number, party = c.customer) =>
  `INSERT INTO business_documents(id,tenant_id,party_id,transaction_id,document_type,document_number,status,posted_at,subtotal,total,balance_due)
   VALUES ('${id}','${c.tenant}','${party}','${tx}','returned_cheque','CHQ-RTN-${id.slice(0, 4)}','open',now(),${total},${total},${total});`;

const ids = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID(), e: randomUUID() };

detector('CG-A13', [
  {
    name: 'finds a deposited cheque whose receipts do not add up to it; accepts one that does',
    plant: async (h, c) => {
      await corrupt(h, `${chequeSql(c, { status: 'deposited', amount: 400, receipts: [c.receipt.tx] })}
        ${chequeSql(c, { id: ids.a, status: 'deposited', amount: 450, receipts: [c.receipt.tx] })}`);
    },
    expect: () => [{ subject: { rule: 'receipts_do_not_match', chequeId: ids.a }, difference: '5000', severity: 'high' }],
  },
  {
    name: 'finds a deposited cheque whose receipt was voided',
    plant: async (h, c) => {
      await corrupt(h, `${chequeSql(c, { id: ids.b, status: 'deposited', amount: 400, receipts: [c.receipt.tx] })}
        UPDATE transactions SET voided_at = now() WHERE id = '${c.receipt.tx}';`);
    },
    expect: () => [{ subject: { rule: 'receipts_do_not_match', chequeId: ids.b }, difference: '40000', severity: 'high' }],
  },
  {
    name: 'finds a returned cheque whose entry or returned-cheque item is not for the cheque; accepts a right one',
    plant: async (h, c) => {
      const good = postingSql(c, '2026-02-13', [['1300', 'debit', '400'], ['1100', 'credit', '400']]);
      const short = postingSql(c, '2026-02-13', [['1300', 'debit', '300'], ['1100', 'credit', '300']]);
      const goodDoc = randomUUID();
      const otherParty = randomUUID();
      await corrupt(
        h,
        `${good.sql} ${short.sql}
         ${returnedSql(c, goodDoc, good.posting.tx, 400)}
         ${returnedSql(c, ids.d, short.posting.tx, 400, c.supplier)}
         ${chequeSql(c, { status: 'dishonoured', amount: 400, receipts: [c.receipt.tx], dishonour: good.posting.tx, returned: goodDoc })}
         ${chequeSql(c, { id: ids.c, status: 'dishonoured', amount: 400, receipts: [c.receipt.tx], dishonour: short.posting.tx, returned: ids.d })}`,
      );
      void otherParty;
    },
    expect: () => [
      { subject: { rule: 'dishonour_does_not_match', chequeId: ids.c }, difference: '10000', severity: 'high' },
      { subject: { rule: 'returned_item_does_not_match', chequeId: ids.c }, difference: null, severity: 'high' },
    ],
  },
  {
    name: 'finds a pending cheque that already has entries',
    plant: async (h, c) => {
      await corrupt(h, chequeSql(c, { id: ids.e, status: 'pending', amount: 400, receipts: [c.receipt.tx] }));
    },
    expect: () => [{ subject: { rule: 'entries_on_open_cheque', chequeId: ids.e }, difference: null, severity: 'high' }],
  },
]);
