import { defineCheck, s } from '../define';

export const CG_S03 = defineCheck({
  id: 'CG-S03',
  revision: 1,
  title: 'Closed month without a fingerprint, or a closed month changed',
  explain: 'A closed month has no recorded closing balances, or its balances no longer match what was recorded when it was closed.',
  remediation: 'Compare the stored and current trial balance for that month; find the entry dated in it that was written after the close.',
  area: 'statements',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'full',
  sql: `SELECT 'no_fingerprint' AS kind, pl.id AS lock_id, pl.period, NULL::text AS stored_hash, NULL::text AS actual_hash
  FROM period_locks pl
 WHERE pl.tenant_id = $1 AND pl.status = 'locked' AND pl.voided_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM coreguard.period_fingerprints f WHERE f.lock_id = pl.id AND f.superseded_at IS NULL)
UNION ALL
SELECT 'changed', pl.id, pl.period, f.tb_hash, x.tb_hash
  FROM period_locks pl
  JOIN coreguard.period_fingerprints f ON f.lock_id = pl.id AND f.superseded_at IS NULL
 CROSS JOIN LATERAL coreguard.tb_through_period(pl.tenant_id, pl.period) x
 WHERE pl.tenant_id = $1 AND pl.status = 'locked' AND pl.voided_at IS NULL AND x.tb_hash <> f.tb_hash`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.lock_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), lockId: s(row.lock_id), period: s(row.period) },
    message:
      s(row.kind) === 'changed'
        ? `Closed month ${s(row.period)} changed after it was closed (fingerprint ${s(row.stored_hash).slice(0, 12)} → ${s(row.actual_hash).slice(0, 12)}).`
        : `Closed month ${s(row.period)} has no closing fingerprint.`,
  }),
});
