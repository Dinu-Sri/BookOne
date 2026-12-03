import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { controlSql } from './shared';

export const CG_A01 = defineCheck({
  id: 'CG-A01',
  revision: 2, // a receipt or payment may have a part that is not allocated yet
  title: 'Accounts receivable control ≠ open customer documents',
  explain: 'What customers owe in the ledger does not match the open balances of posted sales invoices and credit notes.',
  remediation: 'Compare the AR control account with the AR aging; look for invoices paid or changed without a journal, and AR posted without a document.',
  area: 'subledgers',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: controlSql('ar'),
  subjectKey: (row) => `ar:${s(row.kind)}`,
  toFinding: (row) => ({
    subject: { control: 'ar', kind: s(row.kind) },
    differenceCents: centsOf(row.difference) ?? undefined,
    severity: s(row.kind) === 'ar_without_document' ? 'warning' : undefined,
    message:
      s(row.kind) === 'ar_without_document'
        ? `${lkr(row.gl)} on the AR control account was posted without a sales document or payment allocation (Simple Entry, opening balance or similar).`
        : `AR control ${lkr(row.gl)} ≠ open customer documents ${lkr(row.documents)}.`,
  }),
});
