import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AR_CREDIT_TYPES, AR_INVOICE_TYPES } from '../../constants';
import { vatSql } from './shared';

export const CG_T01 = defineCheck({
  id: 'CG-T01',
  revision: 2,
  title: 'Output VAT differs from the sales documents',
  explain: 'The output VAT posted in a month is not the VAT on the sales documents of that month, so the VAT return would be wrong.',
  remediation: 'Compare the VAT account of that month with its sales documents; look for a VAT entry made by hand.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `${vatSql('vat_output', AR_INVOICE_TYPES, AR_CREDIT_TYPES)}`,
  subjectKey: (row) => s(row.month),
  toFinding: (row) => ({
    subject: { month: s(row.month) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Output VAT ${s(row.month)}: ledger ${lkr(row.gl)} ≠ documents ${lkr(row.documents)}.`,
  }),
});
