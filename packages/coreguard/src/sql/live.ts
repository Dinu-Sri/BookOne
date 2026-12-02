/** The shared live-rows CTE (guide Step 3): the only definition of "a line that counts". $1 = tenant id. */
export const LIVE_LINES_CTE = `live_lines AS (
  SELECT jl.*, je.entry_date, je.transaction_id
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.journal_entry_id
    JOIN transactions t     ON t.id = je.transaction_id
   WHERE jl.tenant_id = $1 AND je.tenant_id = $1 AND t.tenant_id = $1
     AND jl.voided_at IS NULL AND je.voided_at IS NULL AND t.voided_at IS NULL
)`;

export const WITH_LIVE_LINES = `WITH ${LIVE_LINES_CTE}`;
