-- Income billed up front and earned month by month (docs/DEFERRED_REVENUE_DESIGN.md, roadmap item 6, golden rule IT-02).
-- An invoice line "earned over time" credits a liability; each month moves its part to income. Guard G21. Additive and idempotent.

-- How the company works: release by a button or on its own, equal months or by days, and what a credit note takes first.
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS deferred_account_code varchar(20);
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS deferred_release varchar(10) NOT NULL DEFAULT 'button';
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS deferred_method varchar(10) NOT NULL DEFAULT 'by_month';
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS deferred_credit varchar(20) NOT NULL DEFAULT 'unearned_first';
-- Who switched automatic releases on: its entries are posted in that person's name.
ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS deferred_auto_by uuid REFERENCES users(id);

ALTER TABLE inventory_products ADD COLUMN IF NOT EXISTS earn_over_months integer;

-- Kept on the line, so a draft or a quotation remembers it.
ALTER TABLE business_document_lines ADD COLUMN IF NOT EXISTS earn_first_month varchar(7);
ALTER TABLE business_document_lines ADD COLUMN IF NOT EXISTS earn_months integer;
ALTER TABLE business_document_lines ADD COLUMN IF NOT EXISTS earn_method varchar(10);

CREATE TABLE IF NOT EXISTS deferred_revenue_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES business_documents(id),
  document_line_id uuid NOT NULL REFERENCES business_document_lines(id),
  party_id uuid NOT NULL REFERENCES parties(id),
  income_account_id uuid NOT NULL REFERENCES accounts(id),
  deferral_account_id uuid NOT NULL REFERENCES accounts(id),
  department_id uuid REFERENCES departments(id),
  first_month varchar(7) NOT NULL,
  months integer NOT NULL,
  method varchar(10) NOT NULL DEFAULT 'by_month',
  -- Without VAT, as credited to the liability.
  amount numeric(18,2) NOT NULL,
  -- The entry that undid the invoice; only while nothing was released.
  reversal_transaction_id uuid REFERENCES transactions(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS deferred_revenue_schedules_line_uq ON deferred_revenue_schedules (document_line_id);
CREATE INDEX IF NOT EXISTS deferred_revenue_schedules_tenant_idx ON deferred_revenue_schedules (tenant_id, document_id);

CREATE TABLE IF NOT EXISTS deferred_revenue_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  schedule_id uuid NOT NULL REFERENCES deferred_revenue_schedules(id),
  -- release: a month became income. credit: a credit note took it back before it was earned.
  kind varchar(10) NOT NULL DEFAULT 'release',
  -- The month earned, and the month the entry is in: later when the invoice itself is later.
  month varchar(7) NOT NULL,
  run_month varchar(7) NOT NULL,
  amount numeric(18,2) NOT NULL,
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  credit_document_id uuid REFERENCES business_documents(id),
  is_live boolean NOT NULL DEFAULT true,
  reversal_transaction_id uuid REFERENCES transactions(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS deferred_revenue_releases_month_uq ON deferred_revenue_releases (schedule_id, month) WHERE is_live AND kind = 'release';
CREATE INDEX IF NOT EXISTS deferred_revenue_releases_tx_idx ON deferred_revenue_releases (tenant_id, transaction_id);

-- The schema push makes the tables first on a real installation, so the rules are added here and not inside the tables (item 21).
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('sales_settings', 'sales_settings_deferred_ck', $c$CHECK (deferred_release IN ('button', 'auto') AND deferred_method IN ('by_month', 'by_day') AND deferred_credit IN ('unearned_first', 'pro_rata'))$c$),
    ('inventory_products', 'inventory_products_earn_ck', $c$CHECK (earn_over_months IS NULL OR earn_over_months BETWEEN 2 AND 120)$c$),
    ('business_document_lines', 'business_document_lines_earn_ck', $c$CHECK ((earn_months IS NULL AND earn_first_month IS NULL AND earn_method IS NULL) OR (earn_months BETWEEN 2 AND 120 AND earn_first_month ~ '^\d{4}-(0[1-9]|1[0-2])$' AND earn_method IN ('by_month', 'by_day')))$c$),
    ('deferred_revenue_schedules', 'deferred_revenue_schedules_plan_ck', $c$CHECK (months BETWEEN 2 AND 120 AND first_month ~ '^\d{4}-(0[1-9]|1[0-2])$' AND method IN ('by_month', 'by_day') AND amount > 0)$c$),
    ('deferred_revenue_releases', 'deferred_revenue_releases_kind_ck', $c$CHECK (kind IN ('release', 'credit') AND (kind = 'credit') = (credit_document_id IS NOT NULL))$c$),
    ('deferred_revenue_releases', 'deferred_revenue_releases_amount_ck', $c$CHECK (amount >= 0 AND month ~ '^\d{4}-(0[1-9]|1[0-2])$' AND run_month >= month)$c$)
  ) AS t(tbl, name, body)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.tbl, r.name, r.body);
    END IF;
  END LOOP;
  FOR r IN SELECT unnest(ARRAY['deferred_revenue_schedules', 'deferred_revenue_releases']) AS tbl LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl AND policyname = r.tbl || '_isolation') THEN
      EXECUTE format($p$CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, r.tbl || '_isolation', r.tbl);
    END IF;
  END LOOP;
END $$;

-- ---------- Guard G21 ----------

-- A schedule is written once, with its posted invoice. Only undoing the invoice marks it, and only while nothing was released.
CREATE OR REPLACE FUNCTION coreguard.trg_g21_schedule() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G21', 'a deferred revenue schedule is never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.reversal_transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G21', 'a new schedule is not reversed');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM business_documents d JOIN business_document_lines l ON l.document_id = d.id
                    WHERE d.id = NEW.document_id AND l.id = NEW.document_line_id AND d.tenant_id = NEW.tenant_id AND d.party_id = NEW.party_id
                      AND d.document_type = 'sales_invoice' AND d.transaction_id IS NOT NULL AND d.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G21', 'a schedule belongs to a line of a posted sales invoice of the same company and customer');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.deferral_account_id AND a.tenant_id = NEW.tenant_id AND a.type = 'liability')
       OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.income_account_id AND a.tenant_id = NEW.tenant_id AND a.type = 'revenue') THEN
      PERFORM coreguard.fail('G21', 'a schedule moves a liability of this company to an income account of this company');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.document_id, NEW.document_line_id, NEW.party_id, NEW.income_account_id, NEW.deferral_account_id, NEW.department_id, NEW.first_month, NEW.months, NEW.method, NEW.amount)
     IS DISTINCT FROM (OLD.tenant_id, OLD.document_id, OLD.document_line_id, OLD.party_id, OLD.income_account_id, OLD.deferral_account_id, OLD.department_id, OLD.first_month, OLD.months, OLD.method, OLD.amount) THEN
    PERFORM coreguard.fail('G21', 'a deferred revenue schedule never changes; issue a credit note');
  END IF;
  IF NEW.reversal_transaction_id IS DISTINCT FROM OLD.reversal_transaction_id THEN
    IF OLD.reversal_transaction_id IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM business_documents d JOIN transactions t ON t.id = d.transaction_id
          WHERE d.id = OLD.document_id AND t.reversed_by_transaction_id = NEW.reversal_transaction_id) THEN
      PERFORM coreguard.fail('G21', 'a schedule ends only with the entry that undid its invoice');
    END IF;
    IF EXISTS (SELECT 1 FROM deferred_revenue_releases r WHERE r.schedule_id = OLD.id AND r.is_live) THEN
      PERFORM coreguard.fail('G21', 'an invoice with released revenue is not undone; undo the releases first or issue a credit note');
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Months are released in order, once, never more than the invoice line; the newest is undone first.
CREATE OR REPLACE FUNCTION coreguard.trg_g21_release() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE s record; v_used numeric; v_done integer; v_index integer; v_invoice_month text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G21', 'released revenue is never deleted; undo the release');
  END IF;
  -- Two releases of one schedule wait for each other here.
  SELECT * INTO s FROM deferred_revenue_schedules WHERE id = NEW.schedule_id FOR UPDATE;
  IF TG_OP = 'INSERT' THEN
    IF s.id IS NULL OR s.tenant_id <> NEW.tenant_id OR s.reversal_transaction_id IS NOT NULL OR NOT NEW.is_live OR NEW.reversal_transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G21', 'revenue is released from a live schedule of the same company');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.transaction_id AND t.tenant_id = NEW.tenant_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
                      AND left(t.date, 7) = NEW.run_month) THEN
      PERFORM coreguard.fail('G21', 'released revenue needs its entry, in the month of the release');
    END IF;
    SELECT coalesce(sum(amount), 0), count(*) FILTER (WHERE kind = 'release') INTO v_used, v_done
      FROM deferred_revenue_releases WHERE schedule_id = s.id AND is_live;
    IF v_used + NEW.amount > s.amount THEN
      PERFORM coreguard.fail('G21', format('only %s is left to earn on this line', s.amount - v_used));
    END IF;
    IF NEW.kind = 'release' THEN
      v_index := (left(NEW.month, 4)::int - left(s.first_month, 4)::int) * 12 + right(NEW.month, 2)::int - right(s.first_month, 2)::int;
      IF v_index < 0 OR v_index >= s.months THEN
        PERFORM coreguard.fail('G21', 'this month is not in the schedule');
      END IF;
      IF v_index <> v_done THEN
        PERFORM coreguard.fail('G21', 'months are released in order, each one once');
      END IF;
      SELECT left(d.issue_date, 7) INTO v_invoice_month FROM business_documents d WHERE d.id = s.document_id;
      IF NEW.run_month <> greatest(NEW.month, v_invoice_month) THEN
        PERFORM coreguard.fail('G21', 'a month is released in that month, or in the month of the invoice when that is later');
      END IF;
      IF v_index = s.months - 1 AND v_used + NEW.amount <> s.amount THEN
        PERFORM coreguard.fail('G21', 'the last month releases all that is left');
      END IF;
    ELSIF NEW.amount = 0 OR NOT EXISTS (SELECT 1 FROM business_documents d WHERE d.id = NEW.credit_document_id AND d.tenant_id = NEW.tenant_id
                     AND d.document_type = 'sales_return' AND d.source_document_id = s.document_id AND d.transaction_id = NEW.transaction_id) THEN
      PERFORM coreguard.fail('G21', 'only a credit note of the same invoice takes unearned revenue back');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.schedule_id, NEW.kind, NEW.month, NEW.run_month, NEW.amount, NEW.transaction_id, NEW.credit_document_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.schedule_id, OLD.kind, OLD.month, OLD.run_month, OLD.amount, OLD.transaction_id, OLD.credit_document_id)
     OR NOT OLD.is_live OR NEW.is_live OR OLD.kind <> 'release' THEN
    PERFORM coreguard.fail('G21', 'released revenue never changes; only a release can be undone, once');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = OLD.transaction_id AND t.reversed_by_transaction_id = NEW.reversal_transaction_id) THEN
    PERFORM coreguard.fail('G21', 'an undone release needs the entry that reversed it');
  END IF;
  IF EXISTS (SELECT 1 FROM deferred_revenue_releases r WHERE r.schedule_id = OLD.schedule_id AND r.is_live AND r.kind = 'release' AND r.month > OLD.month AND r.transaction_id <> OLD.transaction_id) THEN
    PERFORM coreguard.fail('G21', 'undo the newest release first');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g21_schedule ON public.deferred_revenue_schedules;
CREATE TRIGGER cg_g21_schedule BEFORE INSERT OR UPDATE OR DELETE ON public.deferred_revenue_schedules FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g21_schedule();
DROP TRIGGER IF EXISTS cg_g21_release ON public.deferred_revenue_releases;
CREATE TRIGGER cg_g21_release BEFORE INSERT OR UPDATE OR DELETE ON public.deferred_revenue_releases FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g21_release();

-- The companies that release on their own, for the daily work of the web process: ids only, no figures.
CREATE OR REPLACE FUNCTION public.bookone_deferred_auto_tenants() RETURNS TABLE (tenant_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.tenant_id, s.deferred_auto_by FROM sales_settings s
   WHERE s.deferred_release = 'auto' AND s.deferred_auto_by IS NOT NULL
     AND EXISTS (SELECT 1 FROM deferred_revenue_schedules d WHERE d.tenant_id = s.tenant_id AND d.reversal_transaction_id IS NULL)
$$;
