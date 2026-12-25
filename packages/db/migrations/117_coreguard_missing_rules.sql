-- Rules written inside a table statement that never reached a real installation (roadmap item 21). The schema push makes the table
-- first, without them, so the statement does nothing. Here each one is added by name. Additive and idempotent (runs on every start).
--
-- Existing rows never stop a start. A CHECK is added for new and changed rows first (NOT VALID) and then tried on the old ones; a unique
-- rule that old rows break is left out. Either way the start goes on, the web log names the rule, and check CG-P01 reports it until the
-- rows are put right; the next start finishes the job.

DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('rental_kit_components', 'rental_kit_components_not_self', $c$kit_product_id <> component_product_id$c$),
    ('party_advances', 'party_advances_kind_chk', $c$kind IN ('customer', 'supplier', 'staff')$c$),
    ('party_advances', 'party_advances_status_chk', $c$status IN ('open', 'closed', 'voided')$c$),
    ('party_advance_allocations', 'party_advance_allocations_kind_chk', $c$kind IN ('apply', 'refund', 'expense_settle', 'return_cash')$c$),
    ('opening_balance_runs', 'opening_balance_runs_status_chk', $c$status IN ('preview', 'posted', 'voided')$c$),
    ('cheques', 'cheques_direction_ck', $c$direction IN ('received')$c$),
    ('cheques', 'cheques_status_ck', $c$status IN ('pending', 'deposited', 'dishonoured', 'cancelled')$c$),
    ('cheques', 'cheques_amount_ck', $c$amount > 0$c$),
    ('cheques', 'cheques_dates_ck', $c$cheque_date ~ '^\d{4}-\d{2}-\d{2}$' AND received_on ~ '^\d{4}-\d{2}-\d{2}$'$c$),
    -- 075 had full, selected and spot; the app has counted by category since 081.
    ('stocktake_sessions', 'stocktake_sessions_type_ck', $c$count_type IN ('full', 'selected', 'spot', 'category')$c$),
    ('stocktake_sessions', 'stocktake_sessions_date_ck', $c$accounting_date ~ '^\d{4}-\d{2}-\d{2}$'$c$),
    ('stocktake_lines', 'stocktake_lines_source_ck', $c$source IN ('expected', 'found')$c$),
    ('stocktake_lines', 'stocktake_lines_resolution_ck', $c$resolution IN ('open', 'excluded')$c$),
    ('stocktake_lines', 'stocktake_lines_item_ck', $c$product_id IS NOT NULL OR coalesce(trim(found_description), '') <> ''$c$),
    ('stocktake_lines', 'stocktake_lines_exclude_ck', $c$resolution <> 'excluded' OR coalesce(trim(exclude_reason), '') <> ''$c$),
    ('stocktake_baselines', 'stocktake_baselines_basis_ck', $c$cost_basis IN ('fifo_layers', 'product_cost', 'none')$c$),
    ('stocktake_count_attempts', 'stocktake_attempts_qty_ck', $c$qty_good >= 0 AND qty_damaged >= 0$c$),
    ('stocktake_write_downs', 'stocktake_write_downs_qty_ck', $c$qty > 0$c$),
    ('stocktake_write_downs', 'stocktake_write_downs_value_ck', $c$nrv_unit >= 0 AND nrv_total >= 0 AND nrv_total <= cost_total$c$),
    ('stocktake_write_downs', 'stocktake_write_downs_amount_ck', $c$amount = cost_total - nrv_total$c$)
  ) AS v(tab, con, rule) LOOP
    CONTINUE WHEN to_regclass('public.' || c.tab) IS NULL;
    -- Where 075 did make the table with its rule, the rule has no category: replace it.
    IF c.con = 'stocktake_sessions_type_ck' AND EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.stocktake_sessions'::regclass AND conname = c.con AND pg_get_constraintdef(oid) NOT LIKE '%category%') THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', c.tab, c.con);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.' || c.tab) AND conname = c.con) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID', c.tab, c.con, c.rule);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.' || c.tab) AND conname = c.con AND NOT convalidated) THEN
      BEGIN
        EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', c.tab, c.con);
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING 'BookOne: old rows of % break the rule %. New rows are checked. Put the old rows right.', c.tab, c.con;
      END;
    END IF;
  END LOOP;
END $$;

-- An order line is unique within its order. 050 wrote it for the whole connection, but a BookOne website numbers the lines of every order
-- L1, L2 and so on, so that rule would refuse its second order.
DO $$ BEGIN
  IF to_regclass('public.commerce_order_lines') IS NOT NULL THEN
    ALTER TABLE public.commerce_order_lines DROP CONSTRAINT IF EXISTS commerce_order_lines_external_uq;
  END IF;
END $$;

DO $$ DECLARE u record; BEGIN
  FOR u IN SELECT * FROM (VALUES
    -- One request, one posting.
    ('agent_bridge_operations', 'agent_bridge_operations_idem_uq', 'tenant_id, idempotency_key', NULL),
    ('party_advances', 'party_advances_idem_uq', 'tenant_id, idempotency_key', NULL),
    -- One online order, event, refund or change, however often a shop sends it.
    ('commerce_credentials', 'commerce_credentials_prefix_uq', 'prefix', NULL),
    ('commerce_product_mappings', 'commerce_product_mappings_product_uq', 'tenant_id, connection_id, bookone_product_id', NULL),
    ('commerce_product_mappings', 'commerce_product_mappings_external_uq', 'tenant_id, connection_id, external_product_id, external_variant_id', NULL),
    ('commerce_publish_claims', 'commerce_publish_claims_key_uq', 'tenant_id, connection_id, claim_key', NULL),
    ('commerce_publish_claims', 'commerce_publish_claims_product_uq', 'tenant_id, connection_id, bookone_product_id', NULL),
    ('commerce_orders', 'commerce_orders_external_uq', 'tenant_id, connection_id, external_id', NULL),
    ('commerce_order_lines', 'commerce_order_lines_order_uq', 'order_id, external_line_id', NULL),
    ('commerce_order_events', 'commerce_order_events_external_uq', 'tenant_id, connection_id, external_event_id', NULL),
    ('commerce_refunds', 'commerce_refunds_external_uq', 'tenant_id, connection_id, external_refund_id', NULL),
    ('commerce_outbox', 'commerce_outbox_revision_uq', 'tenant_id, connection_id, revision', NULL),
    ('commerce_checkpoints', 'commerce_checkpoints_kind_uq', 'tenant_id, connection_id, kind', NULL),
    -- A row that was removed is kept with a void date and its place may be taken again.
    ('company_domains', 'company_domains_live_uq', 'tenant_id, domain', 'voided_at IS NULL'),
    ('pos_registers', 'pos_registers_code_live_uq', 'tenant_id, code', 'voided_at IS NULL'),
    ('bank_statement_profile_versions', 'bank_statement_profile_versions_uq', 'profile_id, version_number', NULL),
    ('bank_reconciliation_session_imports', 'bank_recon_session_imports_uq', 'session_id, import_id', NULL),
    ('bank_reconciliation_case_bank_lines', 'bank_recon_case_bank_lines_live_uq', 'case_id, bank_line_id', 'voided_at IS NULL'),
    ('bank_reconciliation_case_book_transactions', 'bank_recon_case_book_tx_live_uq', 'case_id, transaction_id', 'voided_at IS NULL')
  ) AS v(tab, idx, cols, live) LOOP
    CONTINUE WHEN to_regclass('public.' || u.tab) IS NULL OR to_regclass('public.' || u.idx) IS NOT NULL;
    BEGIN
      EXECUTE format('CREATE UNIQUE INDEX %I ON public.%I (%s)%s', u.idx, u.tab, u.cols, coalesce(' WHERE ' || u.live, ''));
    EXCEPTION WHEN unique_violation THEN
      RAISE WARNING 'BookOne: % has the same row twice, so the rule % is not on yet. Put the rows right.', u.tab, u.idx;
    END;
  END LOOP;
END $$;
