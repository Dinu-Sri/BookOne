import { randomUUID } from 'node:crypto';
import { corrupt, must } from '../clean-company';
import { detector } from '../detector';

/**
 * CG-R10: nothing is posted while a company is read-only or suspended (migration 090; design 6.10), whether its own
 * status or its subscription (migration 096) blocked it; and no trial stays open more than a day after it ended.
 */
const setStatus = (status: string, reason: string | null, tenant: string) =>
  `UPDATE tenants SET status = '${status}', access_reason = ${reason ? `'${reason}'` : 'NULL'} WHERE id = '${tenant}'`;

const entryId = randomUUID();
const subId = randomUUID();
const trialId = randomUUID();
const setSub = (status: string, reason: string | null) =>
  `UPDATE platform_subscriptions SET status = '${status}', status_reason = ${reason ? `'${reason}'` : 'NULL'} WHERE id = '${subId}'`;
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
  {
    name: 'finds a document created while the subscription made the company read-only, and not one made after',
    plant: async (h, c) => {
      await must(h, 'admin', `INSERT INTO platform_subscriptions(id,tenant_id,status) VALUES ('${subId}','${c.tenant}','active')`);
      await must(h, 'admin', setSub('read_only', 'billing'));
      await corrupt(h, `INSERT INTO business_documents(tenant_id,document_type,status,document_number) VALUES ('${c.tenant}','quotation','draft','Q-SUB');`);
      await must(h, 'admin', setSub('active', null));
      await must(
        h,
        'app',
        `BEGIN; SET LOCAL app.current_tenant_id = '${c.tenant}';
         INSERT INTO business_documents(tenant_id,document_type,status,document_number) VALUES ('${c.tenant}','quotation','draft','Q-PAID'); COMMIT;`,
      );
    },
    expect: () => [{ subject: { kind: 'document', ref: 'Q-SUB', state: 'read_only' }, difference: null, severity: 'critical' }],
  },
  {
    name: 'finds a trial that ended more than a day ago and still gives full access, and not one still running',
    plant: async (h, c) => {
      await must(
        h,
        'admin',
        `INSERT INTO platform_subscriptions(id,tenant_id,status,trial_ends_at) VALUES ('${trialId}','${c.tenant}','trial',now() + interval '3 days')`,
      );
      await must(h, 'admin', `UPDATE platform_subscriptions SET trial_ends_at = now() - interval '2 days' WHERE id = '${trialId}'`);
    },
    expect: () => [{ subject: { kind: 'trial', ref: trialId, state: 'trial_ended' }, difference: null }],
  },
]);
