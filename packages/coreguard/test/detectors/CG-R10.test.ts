import { randomUUID } from 'node:crypto';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

/** CG-R10: nothing is posted while a company is read-only or suspended (migration 090; design 6.10). */
const setStatus = (status: string, reason: string | null, tenant: string) =>
  `UPDATE tenants SET status = '${status}', access_reason = ${reason ? `'${reason}'` : 'NULL'} WHERE id = '${tenant}'`;

const entryId = randomUUID();
const txId = randomUUID();

detector('CG-R10', [
  {
    name: 'accepts postings made while the company was active, before and after a read-only spell',
    plant: async (h, c) => {
      await must(h, 'admin', setStatus('read_only', 'billing', c.tenant));
      await must(h, 'admin', setStatus('active', null, c.tenant));
      await must(
        h,
        'app',
        `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}';
         INSERT INTO business_documents(tenant_id,document_type,status,document_number) VALUES ('${c.tenant}','quotation','draft','Q-AFTER'); COMMIT;`,
      );
    },
    expect: () => [],
  },
  {
    name: 'finds a document created while the company was read-only',
    plant: async (h, c) => {
      await must(h, 'admin', setStatus('read_only', 'billing', c.tenant));
      await corrupt(h, `INSERT INTO business_documents(tenant_id,document_type,status,document_number) VALUES ('${c.tenant}','quotation','draft','Q-RO');`);
      await must(h, 'admin', setStatus('active', null, c.tenant));
    },
    expect: () => [{ subject: { kind: 'document', ref: 'Q-RO', state: 'read_only' }, difference: null, severity: 'critical' }],
  },
  {
    name: 'finds a journal entry created while the company was suspended, even if it is still suspended',
    plant: async (h, c) => {
      await must(h, 'admin', setStatus('suspended', 'operator', c.tenant));
      await corrupt(
        h,
        `INSERT INTO transactions(id,tenant_id,user_id,amount,payment_account_id,date) VALUES ('${txId}','${c.tenant}','${c.user}',10,'${c.accounts['1100']}','2026-03-01');
         INSERT INTO journal_entries(id,tenant_id,user_id,transaction_id,entry_date) VALUES ('${entryId}','${c.tenant}','${c.user}','${txId}','2026-03-01');`,
      );
    },
    expect: () => [{ subject: { kind: 'journal_entry', ref: entryId, state: 'suspended' }, difference: null }],
  },
]);
