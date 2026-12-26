import { defineCheck, s } from '../define';
import { centsOf, lkr } from '../../money';
import { AP_BILL_TYPES, AP_CREDIT_TYPES } from '../../constants';
import { vatSql } from './shared';

export const CG_T02 = defineCheck({
  id: 'CG-T02',
  revision: 3,
  title: 'Input VAT differs from the purchase documents',
  explain: 'The input VAT posted in a month is not the VAT claimed on the purchase documents and gateway or courier payouts of that month (their VAT less any part that could not be claimed and was added to the cost), so the VAT return would be wrong.',
  remediation: 'Compare the VAT account of that month with its purchase documents; look for a VAT entry made by hand.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `${vatSql('vat_input', [...AP_BILL_TYPES, 'cash_purchase'], AP_CREDIT_TYPES)}`,
  subjectKey: (row) => s(row.month),
  toFinding: (row) => ({
    subject: { month: s(row.month) },
    differenceCents: centsOf(row.difference) ?? undefined,
    message: `Input VAT ${s(row.month)}: ledger ${lkr(row.gl)} ≠ documents ${lkr(row.documents)}.`,
  }),
});
