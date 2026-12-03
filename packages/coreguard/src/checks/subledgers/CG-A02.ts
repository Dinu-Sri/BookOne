import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { controlSql } from './shared';

export const CG_A02 = defineCheck({
  id: 'CG-A02',
  revision: 2, // a receipt or payment may have a part that is not allocated yet
  title: 'Accounts payable control ≠ open supplier documents',
  explain: 'What the company owes suppliers in the ledger does not match the open balances of posted bills and supplier credits.',
  remediation: 'Compare the AP control account with the AP aging; look for bills paid or changed without a journal.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: controlSql('ap'),
  subjectKey: () => 'ap:control_vs_documents',
  toFinding: (row) => ({
    subject: { control: 'ap', kind: s(row.kind) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `AP control ${lkr(row.gl)} ≠ open supplier documents ${lkr(row.documents)}.`,
  }),
});
