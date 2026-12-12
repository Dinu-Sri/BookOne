import { defineCheck, s } from '../define';

const WORDS: Record<string, string> = {
  entry_without_person: 'An entry was added from an AI suggestion that no person confirmed',
  rule_without_person: 'A saved reconciliation rule works without a person having saved it',
};

/**
 * The reconciliation agent only suggests (docs/AI_AGENTS_DESIGN.md sections 5 and 7). An agent is not a user, so the records it
 * can never make show up as a person's action missing: an entry added from its suggestion with no person confirming it, or a
 * rule it proposed working without a person saving it. Guard G24 (migration 088) and the rules' CHECK refuse both.
 */
export const CG_X01 = defineCheck({
  id: 'CG-X01',
  revision: 1,
  title: 'Entry or rule made from an AI suggestion without a person',
  explain:
    'An entry was added to the books from an AI suggestion that no person confirmed, or a rule the AI proposed is working without a person having saved it. The AI may only suggest.',
  remediation:
    'Open the reconciliation and look at the case history. Reverse the entry if nobody meant to add it, and retire the rule; then check the database logs for writes made with the guards switched off.',
  area: 'agents',
  severity: 'critical',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT 'entry_without_person' AS kind, c.id AS row_id, c.created_transaction_id AS other_id
  FROM bank_reconciliation_cases c
 WHERE c.tenant_id = $1 AND c.ai_run_id IS NOT NULL AND c.created_transaction_id IS NOT NULL
   AND (c.confirmed_by IS NULL OR c.state <> 'confirmed')
UNION ALL
SELECT 'rule_without_person', r.id, r.ai_run_id
  FROM bank_reconciliation_rules r
 WHERE r.tenant_id = $1 AND r.status = 'active' AND r.decided_by IS NULL`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), id: s(row.row_id) },
    message: `${WORDS[s(row.kind)] ?? s(row.kind)} (${s(row.row_id)}).`,
  }),
});
