import { defineCheck, s } from '../define';

export const CG_L06 = defineCheck({
  id: 'CG-L06',
  revision: 1,
  title: 'Reference across companies',
  explain: 'A record of one company points to an account, entry, customer or supplier of another company.',
  remediation: 'Find out which program wrote it. Do not edit the rows; reverse and repost through the app.',
  area: 'ledger',
  severity: 'critical',
  scope: 'platform',
  cadence: 'full',
  sql: `SELECT kind, tenant_id, row_id FROM coreguard.cross_company_refs()`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), tenantId: s(row.tenant_id), id: s(row.row_id) },
    message: `${s(row.kind).replace('_', ' to ')} of row ${s(row.row_id)} belongs to another company.`,
  }),
});
