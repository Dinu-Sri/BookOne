import { defineCheck, s } from '../define';

/**
 * A company is never attributed to a partner its own people belong to, or one with its registration number, and never
 * to two partners at once (migration 103; docs/PARTNER_PROGRAMME_DESIGN.md 9.8). Guard G26 part 3 refuses these when the
 * attribution is made and when it locks; this check finds one that became true later (a partner member who joined the
 * company afterwards) or got past the guard. Phone, bank account and card matches come with payouts and fraud review.
 */
export const CG_R06 = defineCheck({
  id: 'CG-R06',
  revision: 1,
  title: 'Self-referral or two live attributions',
  explain:
    'The partner this company is attributed to shares a member or a registration number with the company, or the company is attributed to two partners at once.',
  remediation:
    "Review the attribution in Control Room → Partners → Attributions. Void it if it is a self-referral; hold the partner's commission while you look.",
  area: 'platform',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH live AS (
  SELECT a.* FROM referral_attributions a WHERE a.tenant_id = $1 AND a.status IN ('proposed', 'pending', 'active')
)
SELECT 'shared_member' AS kind, l.id::text AS ref FROM live l WHERE public.partner_shares_member(l.partner_id, $1)
UNION ALL
SELECT 'shared_registration', l.id::text FROM live l JOIN partner_orgs o ON o.id = l.partner_id
 WHERE l.company_reg_hash IS NOT NULL AND l.company_reg_hash IN (o.nic_hash, o.reg_no_hash)
UNION ALL
SELECT 'two_live', $1::text FROM live HAVING count(*) > 1`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.ref)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const message =
      kind === 'two_live'
        ? 'The company is attributed to more than one partner at once.'
        : kind === 'shared_member'
          ? 'A person in this company is also a member of the partner it is attributed to.'
          : 'The partner this company is attributed to has the company\'s registration number.';
    return { subject: { kind, ref: s(row.ref) }, message };
  },
});
