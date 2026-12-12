import { defineCheck, s } from '../define';

/**
 * An AI suggestion becomes a match only when a person confirms it in the workbench (docs/AI_AGENTS_DESIGN.md section 7): a
 * confirmed AI case names the person, and one confirmed while its run was still running has the workbench's record of a person
 * confirming it (bank_reconciliation_events for the case).
 */
export const CG_X02 = defineCheck({
  id: 'CG-X02',
  revision: 1,
  title: 'AI suggestion confirmed without a person',
  explain:
    'A reconciliation match suggested by the AI is marked confirmed, but no person confirmed it, or it was confirmed while the AI was still running with no record of anyone confirming it in the workbench.',
  remediation: 'Open the reconciliation, undo the match and confirm it again if it is right. Check the database logs for that time.',
  area: 'agents',
  severity: 'high',
  scope: 'tenant',
  cadence: 'incremental',
  sql: `SELECT CASE WHEN c.confirmed_by IS NULL THEN 'no_person' ELSE 'during_run' END AS kind, c.id AS row_id, c.ai_run_id
  FROM bank_reconciliation_cases c
  JOIN ai_runs r ON r.id = c.ai_run_id
 WHERE c.tenant_id = $1 AND c.state = 'confirmed' AND c.voided_at IS NULL
   AND (c.confirmed_by IS NULL
        OR (c.confirmed_at IS NOT NULL AND c.confirmed_at >= r.started_at AND c.confirmed_at <= coalesce(r.finished_at, now())
            AND NOT EXISTS (SELECT 1 FROM bank_reconciliation_events e WHERE e.case_id = c.id AND e.user_id = c.confirmed_by)))`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), id: s(row.row_id), run: s(row.ai_run_id) },
    message:
      s(row.kind) === 'no_person'
        ? `AI suggestion ${s(row.row_id)} is confirmed with no person named.`
        : `AI suggestion ${s(row.row_id)} was confirmed while its run was running, with no workbench record of who confirmed it.`,
  }),
});
