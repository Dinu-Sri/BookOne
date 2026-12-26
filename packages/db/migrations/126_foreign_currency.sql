-- Invoices and bills in another currency (docs/FOREIGN_CURRENCY_DESIGN.md, roadmap item 9, LKAS 21, golden rules IT-04 and GA-01).
-- The books stay in LKR: a document keeps its rate and foreign total, a payment its foreign amount and exchange difference, and
-- what is open at month end is valued at the closing rate. Guard G34. Additive and idempotent.

ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6);
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS fx_total numeric(18,2);
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS fx_tax numeric(18,2);
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS fx_discount numeric(18,2);
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS fx_charges numeric(18,2);
ALTER TABLE business_document_lines ADD COLUMN IF NOT EXISTS fx_unit_price numeric(18,4);
ALTER TABLE business_document_lines ADD COLUMN IF NOT EXISTS fx_discount numeric(18,2);

CREATE TABLE IF NOT EXISTS fx_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  is_on boolean NOT NULL DEFAULT false,
  -- Value what is open every month, or only at the end of the financial year.
  revalue varchar(10) NOT NULL DEFAULT 'monthly',
  gain_account_id uuid REFERENCES accounts(id),
  receivable_account_id uuid REFERENCES accounts(id),
  payable_account_id uuid REFERENCES accounts(id),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- LKR for one unit. Only fills forms in: what was posted keeps its own rate.
CREATE TABLE IF NOT EXISTS fx_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  currency varchar(5) NOT NULL,
  rate_date varchar(10) NOT NULL,
  rate numeric(18,6) NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fx_rates_day_uq ON fx_rates (tenant_id, currency, rate_date);

-- What cleared a foreign document: a payment (with its exchange difference) or a credit note (at the document's own rate).
CREATE TABLE IF NOT EXISTS fx_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES business_documents(id),
  payment_transaction_id uuid NOT NULL REFERENCES transactions(id),
  kind varchar(10) NOT NULL DEFAULT 'payment',
  fx_amount numeric(18,2) NOT NULL,
  rate numeric(18,6) NOT NULL,
  -- LKR cleared from the document, LKR the bank moved, and the gain (loss negative) between them.
  carrying_amount numeric(18,2) NOT NULL,
  cash_amount numeric(18,2) NOT NULL,
  difference numeric(18,2) NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS fx_settlements_payment_uq ON fx_settlements (payment_transaction_id);
CREATE INDEX IF NOT EXISTS fx_settlements_document_idx ON fx_settlements (tenant_id, document_id);

CREATE TABLE IF NOT EXISTS fx_revaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  month varchar(7) NOT NULL,
  currency varchar(5) NOT NULL,
  rate numeric(18,6) NOT NULL,
  -- Both empty when the rate moved nothing.
  transaction_id uuid REFERENCES transactions(id),
  reversal_transaction_id uuid REFERENCES transactions(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS fx_revaluations_month_idx ON fx_revaluations (tenant_id, month, currency);

CREATE TABLE IF NOT EXISTS fx_revaluation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  revaluation_id uuid NOT NULL REFERENCES fx_revaluations(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  side varchar(10) NOT NULL,
  fx_open numeric(18,2) NOT NULL,
  carrying numeric(18,2) NOT NULL,
  value numeric(18,2) NOT NULL,
  -- The gain (loss negative), and the part this run posted: a month run again moves only what changed.
  difference numeric(18,2) NOT NULL,
  posted numeric(18,2) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS fx_revaluation_lines_document_uq ON fx_revaluation_lines (revaluation_id, document_id);

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('fx_settings', 'fx_settings_revalue_ck', $c$CHECK (revalue IN ('monthly', 'yearly'))$c$),
    ('fx_rates', 'fx_rates_rate_ck', $c$CHECK (rate > 0 AND currency ~ '^[A-Z]{3}$' AND currency <> 'LKR' AND rate_date ~ '^\d{4}-\d{2}-\d{2}$')$c$),
    ('fx_settlements', 'fx_settlements_amounts_ck', $c$CHECK (kind IN ('payment', 'credit') AND fx_amount > 0 AND rate > 0 AND carrying_amount > 0 AND cash_amount > 0 AND abs(difference) = abs(cash_amount - carrying_amount) AND (kind = 'payment' OR difference = 0))$c$),
    ('fx_revaluations', 'fx_revaluations_plan_ck', $c$CHECK (rate > 0 AND currency ~ '^[A-Z]{3}$' AND currency <> 'LKR' AND month ~ '^\d{4}-(0[1-9]|1[0-2])$' AND (transaction_id IS NULL) = (reversal_transaction_id IS NULL))$c$),
    ('fx_revaluation_lines', 'fx_revaluation_lines_side_ck', $c$CHECK ((side = 'receivable' AND difference = value - carrying) OR (side = 'payable' AND difference = carrying - value))$c$)
  ) AS t(tbl, name, body)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.tbl, r.name, r.body);
    END IF;
  END LOOP;
  FOR r IN SELECT unnest(ARRAY['fx_settings', 'fx_rates', 'fx_settlements', 'fx_revaluations', 'fx_revaluation_lines']) AS tbl LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl AND policyname = r.tbl || '_isolation') THEN
      EXECUTE format($p$CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, r.tbl || '_isolation', r.tbl);
    END IF;
  END LOOP;
END $$;

-- What each foreign document still owed at the end of a day, in its currency and in LKR. A payment counts from its date until its undo.
CREATE OR REPLACE FUNCTION public.bookone_fx_open(p_tenant uuid, p_day text)
RETURNS TABLE (document_id uuid, document_number varchar, document_type varchar, issue_date varchar, party_id uuid, brand_id uuid, side text, currency varchar, rate numeric, fx_open numeric, carrying numeric)
LANGUAGE sql STABLE AS $$
  SELECT d.id, d.document_number, d.document_type, d.issue_date, d.party_id, d.brand_id,
         CASE WHEN d.document_type = 'sales_invoice' THEN 'receivable' ELSE 'payable' END, d.currency, d.fx_rate,
         d.fx_total - coalesce(x.fx, 0), d.total - coalesce(x.lkr, 0)
    FROM business_documents d
    JOIN transactions t ON t.id = d.transaction_id AND t.voided_at IS NULL
    LEFT JOIN transactions tr ON tr.id = t.reversed_by_transaction_id
    LEFT JOIN LATERAL (
      SELECT sum(s.fx_amount) AS fx, sum(s.carrying_amount) AS lkr
        FROM fx_settlements s JOIN transactions p ON p.id = s.payment_transaction_id AND p.voided_at IS NULL
        LEFT JOIN transactions pr ON pr.id = p.reversed_by_transaction_id
       WHERE s.document_id = d.id AND p.date <= p_day AND (pr.id IS NULL OR pr.date > p_day)
    ) x ON true
   WHERE d.tenant_id = p_tenant AND d.currency <> 'LKR' AND d.fx_total IS NOT NULL AND d.voided_at IS NULL
     AND d.document_type IN ('sales_invoice', 'purchase', 'import_purchase')
     AND d.issue_date <= p_day AND (tr.id IS NULL OR tr.date > p_day)
     AND d.fx_total - coalesce(x.fx, 0) > 0
$$;

-- ---------- Guard G34 ----------

-- A document in another currency says its rate and foreign total, and keeps them once posted.
CREATE OR REPLACE FUNCTION coreguard.trg_g34_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.currency, NEW.fx_rate, NEW.fx_total, NEW.fx_tax, NEW.fx_discount, NEW.fx_charges)
       IS NOT DISTINCT FROM (OLD.currency, OLD.fx_rate, OLD.fx_total, OLD.fx_tax, OLD.fx_discount, OLD.fx_charges) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.transaction_id IS NOT NULL THEN
    PERFORM coreguard.fail('G34', 'a posted document keeps its currency, its rate and its foreign total');
  END IF;
  IF coalesce(NEW.currency, 'LKR') = 'LKR' THEN
    IF NEW.fx_rate IS NOT NULL OR NEW.fx_total IS NOT NULL THEN
      PERFORM coreguard.fail('G34', 'a document in LKR has no exchange rate');
    END IF;
  ELSIF coalesce(NEW.fx_rate, 0) <= 0 OR coalesce(NEW.fx_total, 0) <= 0 OR NEW.currency !~ '^[A-Z]{3}$' THEN
    PERFORM coreguard.fail('G34', 'a document in another currency needs its rate and its foreign total');
  ELSIF NEW.document_type NOT IN ('sales_invoice', 'purchase', 'import_purchase', 'sales_return', 'purchase_return') THEN
    PERFORM coreguard.fail('G34', 'only invoices, bills and their credit notes can be in another currency');
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g34_settlement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d record; v_fx numeric; v_lkr numeric; v_sign integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G34', 'the exchange record of a payment never changes; undo the payment');
  END IF;
  -- Two payments of one document wait for each other here.
  SELECT * INTO d FROM business_documents WHERE id = NEW.document_id FOR UPDATE;
  IF d.id IS NULL OR d.tenant_id <> NEW.tenant_id OR d.currency = 'LKR' OR d.fx_total IS NULL OR d.transaction_id IS NULL THEN
    PERFORM coreguard.fail('G34', 'an exchange record belongs to a posted foreign currency document of the same company');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM settlement_allocations a JOIN transactions t ON t.id = a.payment_transaction_id
                  WHERE a.payment_transaction_id = NEW.payment_transaction_id AND a.invoice_transaction_id = d.transaction_id AND a.tenant_id = NEW.tenant_id
                    AND a.reverses_allocation_id IS NULL AND a.voided_at IS NULL AND a.allocated_amount = NEW.carrying_amount
                    AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL) THEN
    PERFORM coreguard.fail('G34', 'an exchange record clears what its payment was allocated');
  END IF;
  v_sign := CASE WHEN d.document_type = 'sales_invoice' THEN 1 ELSE -1 END;
  IF NEW.difference <> v_sign * (NEW.cash_amount - NEW.carrying_amount) THEN
    PERFORM coreguard.fail('G34', 'the exchange difference is what the bank moved against what was cleared');
  END IF;
  SELECT coalesce(sum(s.fx_amount), 0) + NEW.fx_amount, coalesce(sum(s.carrying_amount), 0) + NEW.carrying_amount INTO v_fx, v_lkr
    FROM fx_settlements s JOIN transactions t ON t.id = s.payment_transaction_id AND t.voided_at IS NULL AND t.reversed_by_transaction_id IS NULL
   WHERE s.document_id = NEW.document_id;
  IF v_fx > d.fx_total OR v_lkr > d.total THEN
    PERFORM coreguard.fail('G34', format('only %s %s is open on %s', d.currency, d.fx_total - (v_fx - NEW.fx_amount), d.document_number));
  END IF;
  IF (v_fx = d.fx_total) <> (v_lkr = d.total) THEN
    PERFORM coreguard.fail('G34', 'the last payment clears a document in both currencies');
  END IF;
  RETURN NEW;
END $$;

-- Nothing else clears a foreign document: checked when the work is saved, because the record is written after the allocation.
CREATE OR REPLACE FUNCTION coreguard.trg_g34_allocation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL OR NEW.reverses_allocation_id IS NOT NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM business_documents d WHERE d.transaction_id = NEW.invoice_transaction_id AND d.tenant_id = NEW.tenant_id AND d.currency <> 'LKR' AND d.fx_total IS NOT NULL
               AND d.document_type IN ('sales_invoice', 'purchase', 'import_purchase')
               AND NOT EXISTS (SELECT 1 FROM fx_settlements s WHERE s.document_id = d.id AND s.payment_transaction_id = NEW.payment_transaction_id AND s.carrying_amount = NEW.allocated_amount)) THEN
    PERFORM coreguard.fail('G34', 'a foreign currency invoice or bill is paid in its own currency, with a rate');
  END IF;
  RETURN NULL;
END $$;

-- A revaluation is written once, together with its take-back on the first of the next month.
CREATE OR REPLACE FUNCTION coreguard.trg_g34_revaluation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_next text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G34', 'a posted revaluation never changes; run the month again');
  END IF;
  v_next := to_char(to_date(NEW.month || '-01', 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM-DD');
  IF NEW.transaction_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM transactions t JOIN transactions r ON r.id = t.reversed_by_transaction_id
        WHERE t.id = NEW.transaction_id AND r.id = NEW.reversal_transaction_id AND t.tenant_id = NEW.tenant_id AND t.voided_at IS NULL AND r.voided_at IS NULL
          AND left(t.date, 7) = NEW.month AND t.date::date + 1 = v_next::date AND r.date = v_next) THEN
    PERFORM coreguard.fail('G34', 'a revaluation is dated the last day of its month and taken back on the next day');
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g34_revaluation_line() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G34', 'a posted revaluation never changes; run the month again');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fx_revaluations r JOIN business_documents d ON d.id = NEW.document_id
                  WHERE r.id = NEW.revaluation_id AND r.tenant_id = NEW.tenant_id AND d.tenant_id = NEW.tenant_id AND d.currency = r.currency) THEN
    PERFORM coreguard.fail('G34', 'a revaluation values documents of its own currency and company');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g34_document ON public.business_documents;
CREATE TRIGGER cg_g34_document BEFORE INSERT OR UPDATE ON public.business_documents FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g34_document();
DROP TRIGGER IF EXISTS cg_g34_settlement ON public.fx_settlements;
CREATE TRIGGER cg_g34_settlement BEFORE INSERT OR UPDATE OR DELETE ON public.fx_settlements FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g34_settlement();
DROP TRIGGER IF EXISTS cg_g34_allocation ON public.settlement_allocations;
CREATE CONSTRAINT TRIGGER cg_g34_allocation AFTER INSERT ON public.settlement_allocations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g34_allocation();
DROP TRIGGER IF EXISTS cg_g34_revaluation ON public.fx_revaluations;
CREATE TRIGGER cg_g34_revaluation BEFORE INSERT OR UPDATE OR DELETE ON public.fx_revaluations FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g34_revaluation();
DROP TRIGGER IF EXISTS cg_g34_revaluation_line ON public.fx_revaluation_lines;
CREATE TRIGGER cg_g34_revaluation_line BEFORE INSERT OR UPDATE OR DELETE ON public.fx_revaluation_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g34_revaluation_line();
