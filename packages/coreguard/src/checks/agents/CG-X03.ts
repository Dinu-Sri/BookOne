import { defineCheck, s } from '../define';

/**
 * The AI's own record and what it costs (docs/AI_AGENTS_DESIGN.md sections 7 and 9; docs/PARTNER_PROGRAMME_DESIGN.md 6.7).
 * A run that finished normally has its steps recorded. Revision 2 (migration 098) checks AI credits in place of the old LKR
 * budgets: once a company has credits, no run starts with none left; every finished run that cost something is charged;
 * what is used of a lot, and covered of a charge, is the sum of its draws; and no charge is left owing while unused credits
 * could pay it. The owner's monthly limit (Company → AI Settings) still stops runs once this month's runs have cost it.
 */
export const CG_X03 = defineCheck({
  id: 'CG-X03',
  revision: 2,
  title: 'AI run without steps, without credits, or not charged',
  explain:
    "An AI run finished without any record of what it did; or started when the company had no AI credits left, or after the owner's monthly AI limit was used; or finished without being charged; or the company's AI credits do not add up.",
  remediation:
    'Look at the run in Control Room → AI and the company\'s credits in Control Room → Companies → AI credits. Check that the server records steps, charges each finished run and stops runs when the credits or the owner\'s limit are used up; tell BookOne support.',
  area: 'agents',
  severity: 'warning',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH runs AS (
  SELECT r.id, r.status, r.steps, r.started_at, r.finished_at, r.cost_lkr,
         to_char(r.started_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM') AS month
    FROM ai_runs r WHERE r.tenant_id = $1
),
first_lot AS (
  SELECT min(created_at) AS at FROM ai_credit_lots WHERE tenant_id = $1
),
cap AS (
  SELECT owner_budget_lkr AS limit_lkr FROM ai_settings WHERE tenant_id = $1 AND owner_budget_lkr IS NOT NULL
)
SELECT 'no_steps' AS kind, x.id AS row_id, NULL::numeric AS amount, NULL::numeric AS limit_lkr
  FROM runs x
 WHERE x.status = 'done' AND x.steps = 0 AND NOT EXISTS (SELECT 1 FROM ai_steps st WHERE st.run_id = x.id)
UNION ALL
SELECT 'over_limit', x.id, b.spent, c.limit_lkr
  FROM runs x
  CROSS JOIN cap c
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(y.cost_lkr), 0) AS spent FROM runs y
     WHERE y.month = x.month AND y.finished_at IS NOT NULL AND y.finished_at < x.started_at
  ) b
 WHERE b.spent > 0 AND b.spent >= c.limit_lkr
UNION ALL
SELECT 'no_credits', x.id, bal.available, NULL
  FROM runs x
  CROSS JOIN first_lot f
  CROSS JOIN LATERAL (
    SELECT (SELECT coalesce(sum(l.credits), 0) FROM ai_credit_lots l
             WHERE l.tenant_id = $1 AND l.created_at <= x.started_at AND l.valid_from <= x.started_at AND l.expires_at > x.started_at)
         - (SELECT coalesce(sum(d.credits), 0) FROM ai_credit_draws d JOIN ai_credit_lots l ON l.id = d.lot_id
             WHERE d.tenant_id = $1 AND d.created_at < x.started_at AND l.valid_from <= x.started_at AND l.expires_at > x.started_at)
         - (SELECT coalesce(sum(u.credits), 0) FROM ai_credit_usage u WHERE u.tenant_id = $1 AND u.created_at < x.started_at)
         + (SELECT coalesce(sum(d.credits), 0) FROM ai_credit_draws d WHERE d.tenant_id = $1 AND d.created_at < x.started_at)
           AS available
  ) bal
 WHERE f.at IS NOT NULL AND x.started_at >= f.at AND bal.available <= 0
UNION ALL
SELECT 'unmetered', x.id, x.cost_lkr, NULL
  FROM runs x
  CROSS JOIN first_lot f
 WHERE f.at IS NOT NULL AND x.status <> 'running' AND x.cost_lkr > 0 AND x.finished_at >= f.at
   AND x.finished_at < now() - interval '1 hour'
   AND NOT EXISTS (SELECT 1 FROM ai_credit_usage u WHERE u.run_id = x.id)
UNION ALL
SELECT 'lot_mismatch', l.id, l.used, NULL
  FROM ai_credit_lots l
 WHERE l.tenant_id = $1 AND l.used <> (SELECT coalesce(sum(d.credits), 0) FROM ai_credit_draws d WHERE d.lot_id = l.id)
UNION ALL
SELECT 'usage_mismatch', u.run_id, u.covered, NULL
  FROM ai_credit_usage u
 WHERE u.tenant_id = $1
   AND (u.covered <> (SELECT coalesce(sum(d.credits), 0) FROM ai_credit_draws d WHERE d.usage_id = u.id)
        OR u.credits <> round(u.cost_lkr * u.markup, 2))
UNION ALL
SELECT 'unsettled', u.run_id, u.credits - u.covered, NULL
  FROM ai_credit_usage u
 WHERE u.tenant_id = $1 AND u.covered < u.credits AND u.created_at < now() - interval '1 hour'
   AND EXISTS (SELECT 1 FROM ai_credit_lots l
                WHERE l.tenant_id = $1 AND l.used < l.credits AND l.valid_from <= now() AND l.expires_at > now())`,
  subjectKey: (row) => `${s(row.kind)}:${s(row.row_id)}`,
  toFinding: (row) => {
    const kind = s(row.kind);
    const id = s(row.row_id);
    const message =
      kind === 'no_steps'
        ? `AI run ${id} finished with no steps recorded.`
        : kind === 'over_limit'
          ? `AI run ${id} started after LKR ${s(row.amount)} of the owner's LKR ${s(row.limit_lkr)} monthly limit was used.`
          : kind === 'no_credits'
            ? `AI run ${id} started when the company had ${s(row.amount)} AI credits.`
            : kind === 'unmetered'
              ? `AI run ${id} cost LKR ${s(row.amount)} and was never charged in AI credits.`
              : kind === 'lot_mismatch'
                ? `AI credits ${id} show ${s(row.amount)} used, which is not the sum of their draws.`
                : kind === 'usage_mismatch'
                  ? `The AI credits charged for run ${id} do not match its cost or its draws.`
                  : `AI run ${id} still owes ${s(row.amount)} credits while the company has unused credits.`;
    return { subject: { kind, run: id }, message };
  },
});
