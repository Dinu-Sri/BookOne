import { defineCheck, s } from '../define';

/**
 * The AI's own record and its money limit (docs/AI_AGENTS_DESIGN.md sections 7 and 9). A run that finished normally has its
 * steps recorded; and once a company's runs this month have cost its monthly limit, no further run starts until the next month
 * or a higher limit (the limit as Control Room and Company → AI Settings set it: the owner's if lower, else the super admin's for
 * the company, else the plan's, else the default, LKR 5,000).
 */
export const CG_X03 = defineCheck({
  id: 'CG-X03',
  revision: 1,
  title: 'AI run without steps, or run after the monthly AI limit',
  explain:
    "An AI run finished without any record of what it did, or an AI run started after this month's AI limit for the company was already used up.",
  remediation: 'Look at the run in Control Room → AI. Check that the server records steps, and that the limit stops runs; tell BookOne support.',
  area: 'agents',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH lim AS (
  SELECT t.id AS tenant_id,
         CASE WHEN a.owner_budget_lkr IS NOT NULL AND a.owner_budget_lkr < p.lim THEN a.owner_budget_lkr ELSE p.lim END AS limit_lkr
    FROM tenants t
    LEFT JOIN ai_settings a ON a.tenant_id = t.id
    CROSS JOIN LATERAL (
      SELECT coalesce(a.platform_budget_lkr,
                      (SELECT (ps.plan_budgets ->> coalesce(t.plan, 'starter'))::numeric FROM platform_ai_settings ps WHERE ps.id = 1),
                      (SELECT (ps.plan_budgets ->> 'default')::numeric FROM platform_ai_settings ps WHERE ps.id = 1),
                      5000) AS lim
    ) p
   WHERE t.id = $1
),
runs AS (
  SELECT r.id, r.status, r.steps, r.started_at, r.finished_at, r.cost_lkr,
         to_char(r.started_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM') AS month
    FROM ai_runs r WHERE r.tenant_id = $1
)
SELECT 'no_steps' AS kind, x.id AS row_id, NULL::numeric AS spent, NULL::numeric AS limit_lkr
  FROM runs x
 WHERE x.status = 'done' AND x.steps = 0 AND NOT EXISTS (SELECT 1 FROM ai_steps st WHERE st.run_id = x.id)
UNION ALL
SELECT 'over_limit', x.id, b.spent, l.limit_lkr
  FROM runs x
  CROSS JOIN lim l
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(y.cost_lkr), 0) AS spent FROM runs y
     WHERE y.month = x.month AND y.finished_at IS NOT NULL AND y.finished_at < x.started_at
  ) b
 WHERE b.spent > 0 AND b.spent >= l.limit_lkr`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => ({
    subject: { kind: s(row.kind), run: s(row.row_id) },
    message:
      s(row.kind) === 'no_steps'
        ? `AI run ${s(row.row_id)} finished with no steps recorded.`
        : `AI run ${s(row.row_id)} started after LKR ${s(row.spent)} of the LKR ${s(row.limit_lkr)} monthly limit was used.`,
  }),
});
