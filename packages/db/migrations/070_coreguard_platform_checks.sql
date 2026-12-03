-- 070_coreguard_platform_checks.sql — Step 11 (helpers for CG-L06 and CG-P03).

-- Which login the web app uses. Written at every start by scripts/init-db.ts from DATABASE_URL (the name only).
CREATE TABLE IF NOT EXISTS coreguard.app_logins (
  kind       text PRIMARY KEY,
  login_role text NOT NULL,
  seen_at    timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON coreguard.app_logins TO coreguard_reader, coreguard_writer;

-- References that cross companies. Row-level security hides them from the monitor login, so this reads as the owner.
CREATE OR REPLACE FUNCTION coreguard.cross_company_refs()
RETURNS TABLE (kind text, tenant_id uuid, row_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 'line_entry', jl.tenant_id, jl.id FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id WHERE je.tenant_id <> jl.tenant_id
  UNION ALL
  SELECT 'line_account', jl.tenant_id, jl.id FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id WHERE a.tenant_id <> jl.tenant_id
  UNION ALL
  SELECT 'line_party', jl.tenant_id, jl.id FROM journal_lines jl JOIN parties p ON p.id = jl.party_id WHERE p.tenant_id <> jl.tenant_id
  UNION ALL
  SELECT 'entry_transaction', je.tenant_id, je.id FROM journal_entries je JOIN transactions t ON t.id = je.transaction_id WHERE t.tenant_id <> je.tenant_id
  UNION ALL
  SELECT 'transaction_account', t.tenant_id, t.id FROM transactions t JOIN accounts a ON a.id = t.payment_account_id WHERE a.tenant_id <> t.tenant_id
  UNION ALL
  SELECT 'document_party', bd.tenant_id, bd.id FROM business_documents bd JOIN parties p ON p.id = bd.party_id WHERE p.tenant_id <> bd.tenant_id
  UNION ALL
  SELECT 'document_transaction', bd.tenant_id, bd.id FROM business_documents bd JOIN transactions t ON t.id = bd.transaction_id WHERE t.tenant_id <> bd.tenant_id
$$;
REVOKE ALL ON FUNCTION coreguard.cross_company_refs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coreguard.cross_company_refs() TO coreguard_reader;
