/**
 * The income and expense lines behind every report by brand, location or department: the reports and check CG-D01 read the same text
 * (docs/DEPARTMENTS_DESIGN.md section 12.1). A posted line is never filled in afterwards, so an old line without its own brand or location
 * takes the entry's, and a line without a brand takes its location's. The department is only ever the line's own.
 *
 * `tenant` is SQL: a parameter ($1) or a quoted, validated company id. Never text from a person.
 */
export const profitLinesSql = (tenant: string): string => `SELECT jl.id, jl.journal_entry_id, je.entry_date, jl.account_id, jl.side, jl.amount,
       COALESCE(jl.location_id, je.location_id, t.location_id) AS location_id,
       COALESCE(jl.brand_id, je.brand_id, t.brand_id, place.brand_id) AS brand_id,
       jl.department_id
  FROM journal_lines jl
  JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.tenant_id = jl.tenant_id AND je.voided_at IS NULL
  JOIN transactions t ON t.id = je.transaction_id AND t.voided_at IS NULL
  JOIN accounts a ON a.id = jl.account_id AND a.tenant_id = jl.tenant_id AND a.type IN ('revenue', 'income', 'expense')
  LEFT JOIN locations place ON place.id = COALESCE(jl.location_id, je.location_id, t.location_id) AND place.tenant_id = jl.tenant_id
 WHERE jl.tenant_id = ${tenant} AND jl.voided_at IS NULL`;
