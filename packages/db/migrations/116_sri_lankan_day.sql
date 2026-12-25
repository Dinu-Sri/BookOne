-- Database functions take "today" from Sri Lanka, not from the UTC clock (roadmap item 22, docs/changes/CHG-20261225-sri-lankan-day.md).
-- current_date is the UTC day, one day behind from 00:00 to 05:30 in Sri Lanka. Only that word changes in each function.
-- Earlier migrations create these functions again on every start, so this one runs after them each time.
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prokind = 'f' AND (n.nspname, p.proname) IN (
       ('coreguard', 'trg_g26_prices'), ('public', 'platform_start_trial'), ('public', 'platform_attach_extra_company'),
       ('public', 'platform_overdue_invoices'), ('public', 'platform_run_dunning'), ('public', 'platform_due_renewals'),
       ('public', 'trg_partner_roles_rules'), ('public', 'trg_partner_payout_accounts_rules'), ('public', 'reseller_addon_add'))
       AND pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  LOOP
    EXECUTE regexp_replace(pg_get_functiondef(f.oid), '\mcurrent_date\M', 'public.colombo_today()', 'gi');
  END LOOP;
END $$;
