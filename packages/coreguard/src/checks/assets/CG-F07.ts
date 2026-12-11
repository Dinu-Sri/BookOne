import { defineCheck, s } from '../define';

const WORDS: Record<string, string> = {
  undecided: 'was closed with this asset not counted or not decided',
  write_off_not_posted: 'was closed with a write-off for this asset that was never posted',
  write_off_not_approved: 'is not approved yet, but this asset was already written off from it',
  verified_without_round: 'is marked verified with no approved verification round that day',
};

/**
 * A verification round is approved only when every asset is counted and decided, its write-offs are posted when it closes and
 * not before, and an asset is marked verified only by an approved round (docs/ASSETS_MODULE_DESIGN.md sections 10 and 13.6).
 * Guard G19 stops new cases; this finds rows changed by maintenance or older data.
 */
export const CG_F07 = defineCheck({
  id: 'CG-F07',
  revision: 1,
  title: 'Asset verification round not finished properly',
  explain:
    'A closed verification round has an asset that was not counted or decided, or a write-off that was never posted; an asset was written off from a round that is not approved; or an asset shows a verification date that no approved round gave it.',
  remediation:
    'Open Fixed assets → Verification and the round named. A missing write-off is posted from Disposals (kind written off) with the round number in the reason; a wrong verification date is corrected by verifying the asset in a new round.',
  area: 'subledgers',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH r AS (SELECT * FROM asset_verification_rounds WHERE tenant_id = $1),
     i AS (SELECT i.*, r.number, r.status, r.closed_on FROM asset_verification_items i JOIN r ON r.id = i.round_id WHERE i.tenant_id = $1)
SELECT 'undecided' AS rule, i.number AS round, COALESCE(i.tag, i.scanned_text) AS asset
  FROM i
 WHERE i.status = 'closed' AND ((i.asset_id IS NOT NULL AND i.result IS NULL) OR i.decision IS NULL)
UNION ALL
SELECT 'write_off_not_posted', i.number, i.tag
  FROM i
 WHERE i.status = 'closed' AND i.decision = 'write_off'
   AND NOT EXISTS (SELECT 1 FROM asset_disposals d
                    WHERE d.tenant_id = $1 AND d.asset_id = i.asset_id AND d.kind = 'write_off'
                      AND d.transaction_id = i.transaction_id AND d.disposed_on <= i.closed_on)
UNION ALL
SELECT 'write_off_not_approved', i.number, i.tag
  FROM i
 WHERE i.status <> 'closed' AND i.transaction_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM asset_disposals d WHERE d.tenant_id = $1 AND d.transaction_id = i.transaction_id)
UNION ALL
SELECT 'verified_without_round', '', a.tag
  FROM assets a
 WHERE a.tenant_id = $1 AND a.last_verified_on IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM i
                    WHERE i.asset_id = a.id AND i.status = 'closed' AND i.closed_on = a.last_verified_on
                      AND i.decision IN ('confirmed', 'update_location', 'leave', 'under_repair', 'keep_using'))`,
  subjectKey: (row) => `${s(row.rule)}:${s(row.round)}:${s(row.asset)}`,
  toFinding: (row) => ({
    subject: { rule: s(row.rule), round: s(row.round), asset: s(row.asset) },
    message:
      s(row.rule) === 'verified_without_round'
        ? `Asset ${s(row.asset)} ${WORDS.verified_without_round}.`
        : `Round ${s(row.round)} ${WORDS[s(row.rule)]} (${s(row.asset)}).`,
  }),
});
