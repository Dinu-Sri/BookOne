-- P0c: BookOne bills its customers in BookOne (docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.3, 6.4, 6.12; CoreGuard G26
-- part 1, CG-R10 revision 3). A platform invoice IS a posted sales invoice of the platform billing company (an ordinary
-- BookOne company an operator chooses), so numbering, VAT and posting come from the ordinary sales path. A platform
-- payment IS a receipt there, allocated to that invoice. Dunning moves an unpaid subscription past due, read-only and
-- suspended; paying moves it back. Data is never deleted. Safe to re-run (every start runs every migration).

-- ---------- Settings (Control Room → Billing → Settings) ----------

ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS billing_tenant_id uuid REFERENCES tenants(id);
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS payment_terms_days integer NOT NULL DEFAULT 7;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS reminder_days integer[] NOT NULL DEFAULT '{3,7,14}';
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS past_due_after_days integer NOT NULL DEFAULT 14;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS read_only_after_days integer NOT NULL DEFAULT 30;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS suspended_after_days integer NOT NULL DEFAULT 60;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS income_account_code varchar(20) NOT NULL DEFAULT '4000';
-- Where a bank transfer or cheque is received in the billing company (a card goes to 1200 Card clearing, cash to 1000).
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS bank_account_code varchar(20) NOT NULL DEFAULT '1100';
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS how_to_pay varchar(1000);

DO $$ BEGIN
  ALTER TABLE public.platform_billing_settings ADD CONSTRAINT platform_billing_settings_dunning_ck CHECK (
    payment_terms_days BETWEEN 0 AND 60
    AND past_due_after_days BETWEEN 1 AND 365
    AND read_only_after_days >= past_due_after_days
    AND suspended_after_days >= read_only_after_days
    AND suspended_after_days <= 730
    AND cardinality(reminder_days) <= 6);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------- Platform invoices ----------

CREATE TABLE IF NOT EXISTS public.platform_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.platform_subscriptions(id),
  -- The customer: the subscription's licence company (extra companies are lines on its invoice).
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- Where the invoice is: the platform billing company when it was issued.
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  document_number varchar(50) NOT NULL,
  kind varchar(20) NOT NULL DEFAULT 'subscription' CHECK (kind IN ('subscription', 'ai_credits')),
  billing_period varchar(10) CHECK (billing_period IS NULL OR billing_period IN ('month', 'year')),
  period_start date,
  period_end date,
  issue_date date NOT NULL,
  due_date date NOT NULL,
  currency char(3) NOT NULL DEFAULT 'LKR',
  subtotal numeric(14, 2) NOT NULL,
  tax_total numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL,
  paid_amount numeric(14, 2) NOT NULL DEFAULT 0,
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  void_reason varchar(300),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_invoices_document_uq UNIQUE (document_id)
);
CREATE INDEX IF NOT EXISTS platform_invoices_tenant_idx ON public.platform_invoices (tenant_id, issue_date DESC);
CREATE INDEX IF NOT EXISTS platform_invoices_open_idx ON public.platform_invoices (due_date) WHERE status = 'open';
-- One subscription invoice per period (a voided one can be issued again).
CREATE UNIQUE INDEX IF NOT EXISTS platform_invoices_period_uq ON public.platform_invoices (subscription_id, period_start)
  WHERE kind = 'subscription' AND status <> 'void';

CREATE TABLE IF NOT EXISTS public.platform_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.platform_invoices(id),
  product_code varchar(40) NOT NULL REFERENCES public.platform_products(code),
  price_id uuid REFERENCES public.platform_prices(id),
  -- The company the line is for: the licence company, or an extra company.
  related_tenant_id uuid REFERENCES tenants(id),
  description varchar(300) NOT NULL,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(14, 2) NOT NULL CHECK (unit_price >= 0),
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_invoice_lines_invoice_idx ON public.platform_invoice_lines (invoice_id, sort_order);

-- ---------- Platform payments ----------

CREATE TABLE IF NOT EXISTS public.platform_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.platform_invoices(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- A refund or chargeback is its own row, never a change to the payment (design 6.1).
  kind varchar(12) NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'refund', 'chargeback')),
  method varchar(20) NOT NULL CHECK (method IN ('bank_transfer', 'card', 'cheque', 'cash')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  received_on date NOT NULL,
  cleared_on date,
  reference varchar(120),
  -- The receipt in the billing company's books (transactions), allocated to the invoice.
  transaction_id uuid,
  note varchar(500),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_payments_invoice_idx ON public.platform_payments (invoice_id, created_at);
CREATE INDEX IF NOT EXISTS platform_payments_tenant_idx ON public.platform_payments (tenant_id, received_on DESC);
CREATE UNIQUE INDEX IF NOT EXISTS platform_payments_transaction_uq ON public.platform_payments (transaction_id)
  WHERE transaction_id IS NOT NULL;

-- ---------- Dunning: what was sent or done for an unpaid invoice ----------

CREATE TABLE IF NOT EXISTS public.platform_dunning_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.platform_invoices(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- reminder_<days> | past_due | read_only | suspended
  step varchar(20) NOT NULL,
  days_overdue integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_dunning_events_uq UNIQUE (invoice_id, step)
);
CREATE INDEX IF NOT EXISTS platform_dunning_events_tenant_idx ON public.platform_dunning_events (tenant_id, created_at DESC);

-- A company reads its own invoices, payments and reminders (Settings → Subscription, and the billing page when it is
-- suspended); only the platform login (Control Room and the billing job, which bypass row-level security) writes them.
ALTER TABLE public.platform_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_dunning_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_invoices_read ON public.platform_invoices;
CREATE POLICY platform_invoices_read ON public.platform_invoices FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS platform_invoice_lines_read ON public.platform_invoice_lines;
CREATE POLICY platform_invoice_lines_read ON public.platform_invoice_lines FOR SELECT
  USING (invoice_id IN (SELECT i.id FROM public.platform_invoices i
                         WHERE i.tenant_id::text = current_setting('app.current_tenant_id', true)));
DROP POLICY IF EXISTS platform_payments_read ON public.platform_payments;
CREATE POLICY platform_payments_read ON public.platform_payments FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS platform_dunning_events_read ON public.platform_dunning_events;
CREATE POLICY platform_dunning_events_read ON public.platform_dunning_events FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));

-- ---------- G26 part 1: subscription records ----------

-- What has been paid on an invoice: payments less refunds and chargebacks.
CREATE OR REPLACE FUNCTION public.platform_invoice_paid(p_invoice uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN kind = 'payment' THEN amount ELSE -amount END), 0)::numeric(14, 2)
    FROM platform_payments WHERE invoice_id = p_invoice
$$;

-- A platform invoice names a posted sales invoice of the billing company with the same amounts. Its money, customer,
-- document and period never change; what has been paid follows its payments; a void is final and needs a reason.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_platform_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  d record;
  s record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a BookOne invoice is never deleted; void it instead');
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT tenant_id, document_type, posted_at, voided_at, subtotal, tax_total, total
      INTO d FROM business_documents WHERE id = NEW.document_id;
    IF d IS NULL OR d.tenant_id <> NEW.billing_tenant_id THEN
      PERFORM coreguard.fail('G26', 'a BookOne invoice names a sales invoice of the platform billing company');
    END IF;
    IF d.document_type <> 'sales_invoice' OR d.posted_at IS NULL OR d.voided_at IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a BookOne invoice names a posted sales invoice of the platform billing company');
    END IF;
    IF d.total <> NEW.total OR d.tax_total <> NEW.tax_total OR d.subtotal <> NEW.subtotal THEN
      PERFORM coreguard.fail('G26', format('a BookOne invoice has the amounts of its sales invoice (%s, VAT %s, total %s)',
        d.subtotal, d.tax_total, d.total));
    END IF;
    IF NEW.billing_tenant_id = NEW.tenant_id THEN
      PERFORM coreguard.fail('G26', 'the platform billing company does not invoice itself');
    END IF;
    SELECT tenant_id, status INTO s FROM platform_subscriptions WHERE id = NEW.subscription_id;
    IF s IS NULL OR s.tenant_id <> NEW.tenant_id THEN
      PERFORM coreguard.fail('G26', 'a BookOne invoice is for the company that holds the subscription');
    END IF;
    IF NEW.kind = 'subscription' AND s.status IN ('complimentary', 'cancelled') THEN
      PERFORM coreguard.fail('G26', format('a %s subscription is not invoiced', s.status));
    END IF;
    IF NEW.kind = 'subscription' AND (NEW.period_start IS NULL OR NEW.period_end IS NULL OR NEW.period_end <= NEW.period_start
                                      OR NEW.billing_period IS NULL) THEN
      PERFORM coreguard.fail('G26', 'a subscription invoice names its billing period');
    END IF;
    IF NEW.kind = 'ai_credits' AND (NEW.period_start IS NOT NULL OR NEW.period_end IS NOT NULL) THEN
      PERFORM coreguard.fail('G26', 'AI credits are bought once, not for a period');
    END IF;
    IF NEW.paid_amount <> 0 OR NEW.status <> 'open' THEN
      PERFORM coreguard.fail('G26', 'a BookOne invoice starts open and unpaid; payments are recorded against it');
    END IF;
  ELSE
    IF NEW.subscription_id <> OLD.subscription_id OR NEW.tenant_id <> OLD.tenant_id
       OR NEW.billing_tenant_id <> OLD.billing_tenant_id OR NEW.document_id <> OLD.document_id
       OR NEW.document_number <> OLD.document_number OR NEW.kind <> OLD.kind
       OR NEW.billing_period IS DISTINCT FROM OLD.billing_period
       OR NEW.period_start IS DISTINCT FROM OLD.period_start OR NEW.period_end IS DISTINCT FROM OLD.period_end
       OR NEW.issue_date <> OLD.issue_date OR NEW.due_date <> OLD.due_date OR NEW.currency <> OLD.currency
       OR NEW.subtotal <> OLD.subtotal OR NEW.tax_total <> OLD.tax_total OR NEW.total <> OLD.total
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at THEN
      PERFORM coreguard.fail('G26', 'a BookOne invoice is never changed once issued; void it and issue another');
    END IF;
    IF OLD.status = 'void' THEN
      PERFORM coreguard.fail('G26', 'a void BookOne invoice stays void');
    END IF;
    IF NEW.paid_amount <> public.platform_invoice_paid(NEW.id) THEN
      PERFORM coreguard.fail('G26', 'what has been paid on a BookOne invoice comes from its payments');
    END IF;
    IF NEW.status = 'void' THEN
      IF NEW.paid_amount <> 0 THEN
        PERFORM coreguard.fail('G26', 'a BookOne invoice with payments is not voided; refund the payment first');
      END IF;
      IF NEW.void_reason IS NULL OR length(trim(NEW.void_reason)) = 0 THEN
        PERFORM coreguard.fail('G26', 'a voided BookOne invoice records why');
      END IF;
    ELSE
      NEW.status := CASE WHEN NEW.paid_amount >= NEW.total THEN 'paid' ELSE 'open' END;
    END IF;
  END IF;
  IF NEW.total <> NEW.subtotal + NEW.tax_total OR NEW.subtotal < 0 OR NEW.tax_total < 0 THEN
    PERFORM coreguard.fail('G26', 'a BookOne invoice total is its amount plus VAT');
  END IF;
  IF NEW.due_date < NEW.issue_date THEN
    PERFORM coreguard.fail('G26', 'a BookOne invoice is not due before it is issued');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_platform_invoice ON public.platform_invoices;
CREATE TRIGGER cg_g26_platform_invoice BEFORE INSERT OR UPDATE OR DELETE ON public.platform_invoices
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_platform_invoice();

-- At commit, an invoice's lines add up to its amount before VAT (lines are written in the same transaction).
CREATE OR REPLACE FUNCTION coreguard.trg_g26_platform_invoice_lines_sum() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_sum numeric;
  v_subtotal numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  SELECT subtotal INTO v_subtotal FROM platform_invoices WHERE id = NEW.id;
  SELECT coalesce(sum(amount), 0) INTO v_sum FROM platform_invoice_lines WHERE invoice_id = NEW.id;
  IF v_sum <> v_subtotal THEN
    PERFORM coreguard.fail('G26', format('a BookOne invoice''s lines add up to its amount before VAT (lines %s, invoice %s)', v_sum, v_subtotal));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_platform_invoice_lines_sum ON public.platform_invoices;
CREATE CONSTRAINT TRIGGER cg_g26_platform_invoice_lines_sum AFTER INSERT ON public.platform_invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_platform_invoice_lines_sum();

-- Invoice lines are written with the invoice and never changed or deleted. A line's amount is quantity × unit price.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_platform_invoice_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'the lines of a BookOne invoice are never changed or deleted');
  END IF;
  IF NEW.amount <> round(NEW.quantity * NEW.unit_price, 2) THEN
    PERFORM coreguard.fail('G26', 'a BookOne invoice line is its quantity times its unit price');
  END IF;
  IF EXISTS (SELECT 1 FROM platform_invoices i WHERE i.id = NEW.invoice_id AND i.created_at < now()) THEN
    PERFORM coreguard.fail('G26', 'lines are added to a BookOne invoice only when it is issued');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_platform_invoice_lines ON public.platform_invoice_lines;
CREATE TRIGGER cg_g26_platform_invoice_lines BEFORE INSERT OR UPDATE OR DELETE ON public.platform_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_platform_invoice_lines();

-- A platform payment names a receipt of the billing company allocated to the invoice with the same amount. It never
-- pays more than is due; a refund or chargeback never exceeds what was paid. Only its cleared date is set, once, on or
-- after the day it was received. Nothing is deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_platform_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  inv record;
  v_tx_tenant uuid;
  v_doc_tx uuid;
  v_paid numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a payment to BookOne is never deleted; record a refund instead');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.invoice_id <> OLD.invoice_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.billing_tenant_id <> OLD.billing_tenant_id
       OR NEW.kind <> OLD.kind OR NEW.method <> OLD.method OR NEW.amount <> OLD.amount OR NEW.received_on <> OLD.received_on
       OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at
       OR (OLD.cleared_on IS NOT NULL AND NEW.cleared_on IS DISTINCT FROM OLD.cleared_on) THEN
      PERFORM coreguard.fail('G26', 'a payment to BookOne is never changed; only the day it cleared is set, once');
    END IF;
  ELSE
    SELECT id, tenant_id, billing_tenant_id, document_id, total, status INTO inv FROM platform_invoices WHERE id = NEW.invoice_id;
    IF inv IS NULL OR inv.tenant_id <> NEW.tenant_id OR inv.billing_tenant_id <> NEW.billing_tenant_id THEN
      PERFORM coreguard.fail('G26', 'a payment to BookOne is for the invoice''s company, in the invoice''s billing company');
    END IF;
    IF inv.status = 'void' THEN
      PERFORM coreguard.fail('G26', 'a void BookOne invoice takes no payment');
    END IF;
    v_paid := public.platform_invoice_paid(inv.id);
    IF NEW.kind = 'payment' THEN
      IF NEW.amount > inv.total - v_paid THEN
        PERFORM coreguard.fail('G26', format('a payment to BookOne is not more than is due (%s)', inv.total - v_paid));
      END IF;
      IF NEW.transaction_id IS NULL THEN
        PERFORM coreguard.fail('G26', 'a payment to BookOne names its receipt in the billing company');
      END IF;
      SELECT tenant_id INTO v_tx_tenant FROM transactions WHERE id = NEW.transaction_id;
      SELECT transaction_id INTO v_doc_tx FROM business_documents WHERE id = inv.document_id;
      IF v_tx_tenant IS DISTINCT FROM NEW.billing_tenant_id OR NOT EXISTS (
           SELECT 1 FROM settlement_allocations a
            WHERE a.payment_transaction_id = NEW.transaction_id AND a.invoice_transaction_id = v_doc_tx
              AND a.allocated_amount = NEW.amount AND a.tenant_id = NEW.billing_tenant_id) THEN
        PERFORM coreguard.fail('G26', 'a payment to BookOne names a receipt of the billing company allocated to its invoice, for the same amount');
      END IF;
    ELSIF NEW.amount > v_paid THEN
      PERFORM coreguard.fail('G26', format('a refund or chargeback is not more than was paid (%s)', v_paid));
    END IF;
  END IF;
  IF NEW.cleared_on IS NOT NULL AND NEW.cleared_on < NEW.received_on THEN
    PERFORM coreguard.fail('G26', 'a payment clears on or after the day it was received');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_platform_payment ON public.platform_payments;
CREATE TRIGGER cg_g26_platform_payment BEFORE INSERT OR UPDATE OR DELETE ON public.platform_payments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_platform_payment();

-- A payment, refund or chargeback updates what the invoice has been paid (and so whether it is paid).
CREATE OR REPLACE FUNCTION public.trg_platform_payment_applied() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE platform_invoices SET paid_amount = public.platform_invoice_paid(NEW.invoice_id) WHERE id = NEW.invoice_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS platform_payment_applied ON public.platform_payments;
CREATE TRIGGER platform_payment_applied AFTER INSERT ON public.platform_payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_platform_payment_applied();

-- The dunning history is written by the database and never changed or deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_dunning_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G26', 'the reminders and steps taken for an unpaid BookOne invoice are never changed or deleted');
END $$;
DROP TRIGGER IF EXISTS cg_g26_dunning_events ON public.platform_dunning_events;
CREATE TRIGGER cg_g26_dunning_events BEFORE UPDATE OR DELETE ON public.platform_dunning_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_dunning_events();

-- ---------- Paying moves the subscription on ----------

-- The open invoices of a subscription that are past the past-due step.
CREATE OR REPLACE FUNCTION public.platform_overdue_invoices(p_subscription uuid, p_today date DEFAULT current_date)
RETURNS integer LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*)::integer FROM platform_invoices i, platform_billing_settings b
   WHERE b.id = 1 AND i.subscription_id = p_subscription AND i.status = 'open'
     AND i.due_date + b.past_due_after_days <= p_today
$$;

-- When an invoice is paid in full: a trial, or a subscription held for not paying (reason billing or trial_ended),
-- becomes active again once nothing else is overdue; its current period becomes the invoice's, when later.
CREATE OR REPLACE FUNCTION public.trg_platform_invoice_paid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s record;
BEGIN
  IF NEW.status <> 'paid' OR OLD.status <> 'open' THEN RETURN NULL; END IF;
  SELECT * INTO s FROM platform_subscriptions WHERE id = NEW.subscription_id;
  IF NEW.kind = 'subscription' AND (s.current_period_end IS NULL OR NEW.period_end > s.current_period_end) THEN
    UPDATE platform_subscriptions
       SET current_period_start = NEW.period_start, current_period_end = NEW.period_end, billing_period = NEW.billing_period
     WHERE id = s.id;
  END IF;
  IF (s.status = 'trial' AND NEW.kind = 'subscription')
     OR (s.status = 'past_due')
     OR (s.status IN ('read_only', 'suspended') AND s.status_reason IN ('billing', 'trial_ended')) THEN
    IF public.platform_overdue_invoices(s.id) = 0 THEN
      UPDATE platform_subscriptions
         SET status = 'active', status_reason = NULL, status_note = format('Paid %s', NEW.document_number),
             status_changed_by = NULL
       WHERE id = s.id;
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS platform_invoice_paid ON public.platform_invoices;
CREATE TRIGGER platform_invoice_paid AFTER UPDATE ON public.platform_invoices
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.trg_platform_invoice_paid();

-- ---------- Dunning (the billing job runs it every few minutes) ----------

-- For each open invoice: a reminder at each reminder day after it fell due, then past due, read-only and suspended at
-- their steps (settings); a job that did not run for a while records only the latest step reached. A subscription only moves forward here, and only from active or a billing hold; an operator's
-- own decision (paused, cancelled, complimentary, a read-only for another reason) is left alone. Returns new events.
CREATE OR REPLACE FUNCTION public.platform_run_dunning(p_today date DEFAULT current_date)
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  b record;
  r record;
  v_days integer;
  v_step text;
  v_target text;
  v_count integer := 0;
  v_n integer;
  v_rows integer;
  rank_of constant jsonb := '{"active": 0, "past_due": 1, "read_only": 2, "suspended": 3}';
BEGIN
  SELECT * INTO b FROM platform_billing_settings WHERE id = 1;
  FOR r IN
    SELECT i.id, i.tenant_id, i.subscription_id, i.document_number, i.due_date, s.status, s.status_reason
      FROM platform_invoices i JOIN platform_subscriptions s ON s.id = i.subscription_id
     WHERE i.status = 'open' AND i.due_date < p_today
     ORDER BY i.due_date, i.id
  LOOP
    v_days := p_today - r.due_date;
    -- The latest reminder that is due (a job that did not run for a while sends one, not several).
    SELECT max(d) INTO v_n FROM unnest(b.reminder_days) AS d WHERE d <= v_days;
    IF v_n IS NOT NULL THEN
      INSERT INTO platform_dunning_events (invoice_id, tenant_id, step, days_overdue)
      SELECT r.id, r.tenant_id, 'reminder_' || v_n, v_days
       WHERE NOT EXISTS (SELECT 1 FROM platform_dunning_events e WHERE e.invoice_id = r.id AND e.step = 'reminder_' || v_n);
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_count := v_count + v_rows;
    END IF;
    v_target := CASE WHEN v_days >= b.suspended_after_days THEN 'suspended'
                     WHEN v_days >= b.read_only_after_days THEN 'read_only'
                     WHEN v_days >= b.past_due_after_days THEN 'past_due' END;
    IF v_target IS NULL THEN CONTINUE; END IF;
    v_step := v_target;
    INSERT INTO platform_dunning_events (invoice_id, tenant_id, step, days_overdue)
    SELECT r.id, r.tenant_id, v_step, v_days
     WHERE NOT EXISTS (SELECT 1 FROM platform_dunning_events e WHERE e.invoice_id = r.id AND e.step = v_step);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_count := v_count + v_rows;
    -- Re-read: an earlier invoice in this run may have moved the subscription already.
    SELECT status, status_reason INTO r.status, r.status_reason FROM platform_subscriptions WHERE id = r.subscription_id;
    IF (r.status IN ('active', 'past_due') OR (r.status IN ('read_only', 'suspended') AND r.status_reason IN ('billing', 'trial_ended')))
       AND (rank_of ->> v_target)::int > coalesce((rank_of ->> r.status)::int, 0) THEN
      UPDATE platform_subscriptions
         SET status = v_target, status_reason = 'billing',
             status_note = format('Invoice %s is %s days overdue', r.document_number, v_days), status_changed_by = NULL
       WHERE id = r.subscription_id;
    END IF;
  END LOOP;
  RETURN v_count;
END $$;

-- Subscriptions whose next invoice is due: active or past due, the current period has ended (or ends within the
-- lead days) and no invoice exists for the next period. The app issues each through the ordinary sales path.
CREATE OR REPLACE FUNCTION public.platform_due_renewals(p_today date DEFAULT current_date, p_lead_days integer DEFAULT 0)
RETURNS TABLE (subscription_id uuid, tenant_id uuid, period_start date, billing_period varchar)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT s.id, s.tenant_id, s.current_period_end, s.billing_period
    FROM platform_subscriptions s
   WHERE s.status IN ('active', 'past_due') AND s.current_period_end IS NOT NULL
     AND s.current_period_end <= p_today + p_lead_days
     AND NOT s.cancel_at_period_end
     AND NOT EXISTS (SELECT 1 FROM platform_invoices i
                      WHERE i.subscription_id = s.id AND i.kind = 'subscription' AND i.status <> 'void'
                        AND i.period_start = s.current_period_end)
$$;
