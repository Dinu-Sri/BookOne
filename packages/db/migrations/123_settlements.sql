-- Payouts of payment gateways and couriers (docs/ECOMMERCE_SETTLEMENT_DESIGN.md, roadmap item 8, golden rules EC-01 to EC-04).
-- A web order paid by card, or cash a courier collected, waits in a clearing account. A payout empties it into the bank and books
-- the fee and its VAT. Guard G23. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS settlement_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind varchar(10) NOT NULL,
  name varchar(80) NOT NULL,
  clearing_account_id uuid NOT NULL REFERENCES accounts(id),
  fee_account_id uuid NOT NULL REFERENCES accounts(id),
  bank_account_id uuid REFERENCES accounts(id),
  -- What the channel usually takes, in hundredths of a percent; only to warn. VAT on the fee is only suggested on the form.
  expected_fee_rate_bp integer,
  fee_vat_rate_bp integer NOT NULL DEFAULT 0,
  overdue_days integer NOT NULL DEFAULT 10,
  -- Payouts are worked out in BookOne from this day; what is older on the account is left alone.
  starts_on varchar(10) NOT NULL,
  import_profile jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS settlement_channels_clearing_uq ON settlement_channels (tenant_id, clearing_account_id);

CREATE TABLE IF NOT EXISTS settlement_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES settlement_channels(id),
  reference varchar(80) NOT NULL,
  settled_on varchar(10) NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES accounts(id),
  charges_amount numeric(18,2) NOT NULL DEFAULT 0,
  refunds_amount numeric(18,2) NOT NULL DEFAULT 0,
  chargebacks_amount numeric(18,2) NOT NULL DEFAULT 0,
  cod_amount numeric(18,2) NOT NULL DEFAULT 0,
  fee_net numeric(18,2) NOT NULL DEFAULT 0,
  fee_vat numeric(18,2) NOT NULL DEFAULT 0,
  fee_invoice_number varchar(80),
  net_amount numeric(18,2) NOT NULL,
  -- draft → posted → reversed, or draft → cancelled.
  status varchar(10) NOT NULL DEFAULT 'draft',
  transaction_id uuid REFERENCES transactions(id),
  reversal_transaction_id uuid REFERENCES transactions(id),
  note varchar(500),
  drafted_by_agent varchar(80),
  created_by uuid REFERENCES users(id),
  posted_by uuid REFERENCES users(id),
  posted_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS settlement_batches_tenant_idx ON settlement_batches (tenant_id, settled_on DESC);
-- The same payout is entered once, unless the earlier one was undone.
CREATE UNIQUE INDEX IF NOT EXISTS settlement_batches_reference_uq ON settlement_batches (channel_id, lower(btrim(reference))) WHERE status IN ('draft', 'posted');

CREATE TABLE IF NOT EXISTS settlement_batch_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES settlement_batches(id),
  kind varchar(10) NOT NULL,
  -- The entry that put this amount in the clearing account (the paid sale, the receipt or the refund).
  source_transaction_id uuid REFERENCES transactions(id),
  reference varchar(120) NOT NULL,
  amount numeric(18,2) NOT NULL,
  -- False once the payout was undone or cancelled: the same item can be settled again.
  is_live boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS settlement_batch_lines_batch_idx ON settlement_batch_lines (batch_id);
-- One item is in one live payout.
CREATE UNIQUE INDEX IF NOT EXISTS settlement_batch_lines_source_uq ON settlement_batch_lines (source_transaction_id) WHERE is_live AND source_transaction_id IS NOT NULL;

-- The schema push makes the tables first on a real installation, so the rules are added here and not inside the tables (item 21).
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('settlement_channels', 'settlement_channels_kind_ck', $c$CHECK (kind IN ('gateway', 'courier'))$c$),
    ('settlement_channels', 'settlement_channels_numbers_ck', $c$CHECK (fee_vat_rate_bp BETWEEN 0 AND 10000 AND overdue_days BETWEEN 1 AND 365 AND (expected_fee_rate_bp IS NULL OR expected_fee_rate_bp BETWEEN 0 AND 10000))$c$),
    ('settlement_batches', 'settlement_batches_status_ck', $c$CHECK (status IN ('draft', 'posted', 'reversed', 'cancelled'))$c$),
    ('settlement_channels', 'settlement_channels_starts_ck', $c$CHECK (starts_on ~ '^\d{4}-\d{2}-\d{2}$')$c$),
    ('settlement_batches', 'settlement_batches_date_ck', $c$CHECK (settled_on ~ '^\d{4}-\d{2}-\d{2}$')$c$),
    ('settlement_batches', 'settlement_batches_amounts_ck', $c$CHECK (charges_amount >= 0 AND refunds_amount >= 0 AND chargebacks_amount >= 0 AND cod_amount >= 0 AND fee_net >= 0 AND fee_vat >= 0 AND fee_vat <= fee_net)$c$),
    ('settlement_batches', 'settlement_batches_net_ck', $c$CHECK (net_amount = charges_amount + cod_amount - refunds_amount - chargebacks_amount - fee_net - fee_vat)$c$),
    ('settlement_batches', 'settlement_batches_fee_vat_ck', $c$CHECK (fee_vat = 0 OR coalesce(btrim(fee_invoice_number), '') <> '')$c$),
    ('settlement_batch_lines', 'settlement_batch_lines_kind_ck', $c$CHECK (kind IN ('charge', 'refund', 'chargeback', 'cod'))$c$),
    ('settlement_batch_lines', 'settlement_batch_lines_amount_ck', $c$CHECK (amount > 0)$c$)
  ) AS t(tbl, name, body)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.tbl, r.name, r.body);
    END IF;
  END LOOP;
  FOR r IN SELECT unnest(ARRAY['settlement_channels', 'settlement_batches', 'settlement_batch_lines']) AS tbl LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl AND policyname = r.tbl || '_isolation') THEN
      EXECUTE format($p$CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, r.tbl || '_isolation', r.tbl);
    END IF;
  END LOOP;
END $$;

-- ---------- Guard G23 ----------

-- A channel settles one clearing account of its own company (1201 to 1299), and keeps it once a payout was posted.
CREATE OR REPLACE FUNCTION coreguard.trg_g23_channel() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G23', 'a payout channel is never deleted; switch it off instead');
  END IF;
  IF TG_OP = 'INSERT' OR NEW.clearing_account_id <> OLD.clearing_account_id THEN
    IF NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.clearing_account_id AND a.tenant_id = NEW.tenant_id AND a.code ~ '^12(0[1-9]|[1-9][0-9])$') THEN
      PERFORM coreguard.fail('G23', 'a payout channel needs a clearing account of this company, from 1201 to 1299');
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.clearing_account_id <> OLD.clearing_account_id OR NEW.kind <> OLD.kind OR NEW.tenant_id <> OLD.tenant_id)
     AND EXISTS (SELECT 1 FROM settlement_batches b WHERE b.channel_id = OLD.id AND b.status IN ('posted', 'reversed')) THEN
    PERFORM coreguard.fail('G23', 'a payout channel with posted payouts keeps its kind and its clearing account');
  END IF;
  RETURN NEW;
END $$;

-- A payout is written as a draft. Posted, it has its entry and adds up to its lines, and what it says never changes; Undo reverses it once.
CREATE OR REPLACE FUNCTION coreguard.trg_g23_batch() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_sum record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G23', 'a payout is never deleted; cancel the draft or undo it');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.transaction_id IS NOT NULL OR NEW.reversal_transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G23', 'a new payout starts as a draft without entries');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.channel_id <> OLD.channel_id THEN
    PERFORM coreguard.fail('G23', 'a payout stays with its channel');
  END IF;
  IF OLD.status <> 'draft' AND (NEW.reference <> OLD.reference OR NEW.settled_on <> OLD.settled_on OR NEW.bank_account_id <> OLD.bank_account_id
     OR NEW.charges_amount <> OLD.charges_amount OR NEW.refunds_amount <> OLD.refunds_amount OR NEW.chargebacks_amount <> OLD.chargebacks_amount
     OR NEW.cod_amount <> OLD.cod_amount OR NEW.fee_net <> OLD.fee_net OR NEW.fee_vat <> OLD.fee_vat OR NEW.net_amount <> OLD.net_amount
     OR NEW.fee_invoice_number IS DISTINCT FROM OLD.fee_invoice_number OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id) THEN
    PERFORM coreguard.fail('G23', format('a %s payout never changes; undo it and enter it again', OLD.status));
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'draft' AND NEW.status IN ('posted', 'cancelled')) OR (OLD.status = 'posted' AND NEW.status = 'reversed')) THEN
      PERFORM coreguard.fail('G23', format('a %s payout cannot become %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status = 'posted' THEN
      IF NEW.transaction_id IS NULL OR NEW.posted_at IS NULL THEN
        PERFORM coreguard.fail('G23', 'a posted payout needs its entry');
      END IF;
      SELECT coalesce(sum(amount) FILTER (WHERE kind = 'charge'), 0) AS charges, coalesce(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS refunds,
             coalesce(sum(amount) FILTER (WHERE kind = 'chargeback'), 0) AS chargebacks, coalesce(sum(amount) FILTER (WHERE kind = 'cod'), 0) AS cod,
             count(*) AS n, count(*) FILTER (WHERE source_transaction_id IS NULL) AS unmatched
        INTO v_sum FROM settlement_batch_lines WHERE batch_id = NEW.id;
      IF v_sum.n = 0 OR v_sum.unmatched > 0 THEN
        PERFORM coreguard.fail('G23', 'each line of a posted payout names the entry it settles');
      END IF;
      IF (v_sum.charges, v_sum.refunds, v_sum.chargebacks, v_sum.cod) IS DISTINCT FROM (NEW.charges_amount, NEW.refunds_amount, NEW.chargebacks_amount, NEW.cod_amount) THEN
        PERFORM coreguard.fail('G23', 'the payout does not add up to its lines');
      END IF;
    ELSIF NEW.status = 'reversed' AND NEW.reversal_transaction_id IS NULL THEN
      PERFORM coreguard.fail('G23', 'an undone payout needs its reversal entry');
    ELSIF NEW.status = 'cancelled' AND NEW.transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G23', 'a payout with an entry is undone, not cancelled');
    END IF;
  ELSIF NEW.reversal_transaction_id IS DISTINCT FROM OLD.reversal_transaction_id OR (OLD.status = 'draft' AND NEW.transaction_id IS NOT NULL) THEN
    PERFORM coreguard.fail('G23', 'the entries of a payout are written when it is posted or undone');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- An undone or cancelled payout lets go of its items.
CREATE OR REPLACE FUNCTION coreguard.trg_g23_release() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('reversed', 'cancelled') AND OLD.status <> NEW.status THEN
    UPDATE settlement_batch_lines SET is_live = false WHERE batch_id = NEW.id AND is_live;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g23_line() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_status text; v_batch uuid; v_tenant uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  v_batch := CASE WHEN TG_OP = 'DELETE' THEN OLD.batch_id ELSE NEW.batch_id END;
  SELECT status, tenant_id INTO v_status, v_tenant FROM settlement_batches WHERE id = v_batch;
  IF TG_OP = 'UPDATE' AND NOT NEW.is_live AND OLD.is_live AND v_status IN ('reversed', 'cancelled')
     AND (NEW.batch_id, NEW.kind, NEW.source_transaction_id, NEW.reference, NEW.amount) IS NOT DISTINCT FROM (OLD.batch_id, OLD.kind, OLD.source_transaction_id, OLD.reference, OLD.amount) THEN
    RETURN NEW;
  END IF;
  IF v_status IS DISTINCT FROM 'draft' THEN
    PERFORM coreguard.fail('G23', 'the lines of a payout change only while it is a draft');
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.tenant_id <> v_tenant OR (TG_OP = 'UPDATE' AND NEW.batch_id <> OLD.batch_id) OR NOT NEW.is_live THEN
    PERFORM coreguard.fail('G23', 'a line stays with its payout');
  END IF;
  IF NEW.source_transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.source_transaction_id AND t.tenant_id = NEW.tenant_id AND t.voided_at IS NULL) THEN
    PERFORM coreguard.fail('G23', 'a line settles a live entry of the same company');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g23_channel ON public.settlement_channels;
CREATE TRIGGER cg_g23_channel BEFORE INSERT OR UPDATE OR DELETE ON public.settlement_channels FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g23_channel();
DROP TRIGGER IF EXISTS cg_g23_batch ON public.settlement_batches;
CREATE TRIGGER cg_g23_batch BEFORE INSERT OR UPDATE OR DELETE ON public.settlement_batches FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g23_batch();
DROP TRIGGER IF EXISTS cg_g23_release ON public.settlement_batches;
CREATE TRIGGER cg_g23_release AFTER UPDATE OF status ON public.settlement_batches FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g23_release();
DROP TRIGGER IF EXISTS cg_g23_line ON public.settlement_batch_lines;
CREATE TRIGGER cg_g23_line BEFORE INSERT OR UPDATE OR DELETE ON public.settlement_batch_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g23_line();
