import { randomUUID } from 'node:crypto';
import { allocationSql } from '../allocation-sql';
import { corrupt, must, postingSql } from '../clean-company';
import { detector } from '../detector';

const parent = randomUUID();
const refunds = [randomUUID(), randomUUID()];
const allocation = randomUUID();
const third = { reason: 'parent_company', reference: 'REM-1' };
const addParent = (h: Parameters<typeof must>[0], tenant: string) => must(h, 'admin', `INSERT INTO parties(id,tenant_id,name) VALUES ('${parent}','${tenant}','Parent') ON CONFLICT DO NOTHING`);

detector('CG-A12', [
  {
    name: 'finds a refund of a third-party receipt to the customer; accepts the payer, and an approved exception',
    plant: async (h, c) => {
      await addParent(h, c.tenant);
      const r = [postingSql(c, '2026-03-01', [['1300', 'debit', '20'], ['1100', 'credit', '20']]), postingSql(c, '2026-03-01', [['1300', 'debit', '30'], ['1100', 'credit', '30']]), postingSql(c, '2026-03-01', [['1300', 'debit', '50'], ['1100', 'credit', '50']])];
      const credit = (await h.scalar('admin', `SELECT transaction_id FROM business_documents WHERE id = '${c.docs.creditNote}'`))!;
      await corrupt(
        h,
        `UPDATE settlement_allocations SET payer_party_id = '${parent}', third_party = '1', third_party_reason = 'parent_company', third_party_reference = 'REM-1' WHERE id = '${c.allocation}';
         ${r.map((x) => x.sql).join(' ')}
         ${allocationSql(c, { id: refunds[0], payment: r[0]!.posting.tx, invoice: credit, amount: 20, key: 'test-refund-000001' })}
         ${allocationSql(c, { payment: r[1]!.posting.tx, invoice: credit, amount: 30, key: 'test-refund-000002', payer: parent, third })}
         ${allocationSql(c, { id: refunds[1], payment: r[2]!.posting.tx, invoice: credit, amount: 50, key: 'test-refund-000003', attachment: randomUUID() })}
         INSERT INTO audit_log(tenant_id,user_id,action,table_name,record_id) VALUES ('${c.tenant}','${c.user}','APPROVE_THIRD_PARTY_REFUND','settlement_allocations','${refunds[1]}');
         UPDATE business_documents SET source_document_id = '${c.docs.invoice}', paid_amount = 100, balance_due = 0 WHERE id = '${c.docs.creditNote}';`,
      );
    },
    expect: () => [{ subject: { rule: 'refund_not_to_payer', id: refunds[0]! }, difference: '2000', severity: 'high' }],
  },
  {
    name: 'finds a missing attachment only where the company requires one',
    plant: async (h, c) => {
      await addParent(h, c.tenant);
      const mark = `UPDATE settlement_allocations SET payer_party_id = '${parent}', third_party = '1', third_party_reason = 'parent_company', third_party_reference = 'REM-1'`;
      await corrupt(h, `${mark}, id = '${allocation}' WHERE id = '${c.allocation}';`);
      const { findingsOf } = await import('../detector');
      if ((await findingsOf(h, 'CG-A12', c.tenant)).length) throw new Error('not required here');
      await must(h, 'admin', `INSERT INTO company_profiles(tenant_id,business_sector) VALUES ('${c.tenant}','gems_jewellery')`);
    },
    expect: () => [{ subject: { rule: 'attachment_missing', id: allocation }, difference: null, severity: 'warning' }],
  },
  {
    name: 'finds an invoice marked as paid without money or allocation; accepts an applied hire deposit',
    plant: async (h, c) => {
      const d = postingSql(c, '2026-03-01', [['2400', 'debit', '80'], ['1300', 'credit', '80']]);
      await corrupt(h, `${d.sql} UPDATE transactions SET invoice_ref = 'INV-1' WHERE id = '${d.posting.tx}';
        UPDATE business_documents SET paid_amount = 480, balance_due = 700 WHERE id = '${c.docs.invoice}';`);
      const { findingsOf } = await import('../detector');
      if ((await findingsOf(h, 'CG-A12', c.tenant)).length) throw new Error('a deposit settles the invoice');
      await corrupt(h, `UPDATE business_documents SET paid_amount = 1180, balance_due = 0 WHERE id = '${c.docs.invoice}';`);
    },
    expect: (c) => [{ subject: { rule: 'settled_without_money', id: c.docs.invoice }, difference: '70000', severity: 'high' }],
  },
]);
