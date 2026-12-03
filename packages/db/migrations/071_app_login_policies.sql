-- CoreGuard Step 12: row-level security that is right for a web login that is not a superuser. Safe to run on every start.
-- 1. Bank reconciliation (024) compared with app.tenant_id, a setting nobody sets, and had no WITH CHECK; ops_idempotency (039)
--    failed on the empty setting the pool leaves behind; three company tables had no row-level security at all.
DO $$
DECLARE
  t text;
  p record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bank_reconciliation_sessions', 'bank_reconciliation_session_imports', 'bank_reconciliation_cases', 'bank_reconciliation_case_bank_lines',
    'bank_reconciliation_case_book_transactions', 'bank_reconciliation_outstanding_items', 'bank_reconciliation_events', 'bank_reconciliation_snapshots',
    'ops_idempotency', 'health_check_runs', 'inventory_settings', 'purchase_settings'
  ] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) '
      'WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      CASE WHEN t LIKE 'bank%' THEN 'tenant_isolation' ELSE t || '_isolation' END, t); -- the names 024 and 039 look for
  END LOOP;
END $$;

-- 2. A member of this company whose home is another company can be read here (names on the Team and history screens), not changed.
--    tenant_memberships has its own policy, so only memberships of the current company count.
DROP POLICY IF EXISTS users_members_read ON public.users;
CREATE POLICY users_members_read ON public.users FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.tenant_memberships m WHERE m.user_id = users.id));
