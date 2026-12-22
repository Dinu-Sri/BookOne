-- 104: partner payouts (docs/PARTNER_PROGRAMME_DESIGN.md 9.5-9.7, 13.1, 15.2, 18.1 part 4; release P1, slice 3a).
-- Each month, each partner's net commission is booked in the platform billing company as an ordinary purchase bill to the
-- partner's supplier party (a purchase return when the month is negative). A payout run pays released balances as ordinary
-- supplier payments of those bills, with withholding tax worked out by BookOne's withholding feature. Guard G26 part 4: runs
-- and lines follow their states, a line never pays more than the partner's payable balance, to its verified account; a run
-- over the limit has a second approver; a paid run never changes. Platform data. Idempotent: runs on every start.

-- ---------- Settings (Control Room → Partners → Settings) ----------

ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS payout_minimum numeric(14, 2) NOT NULL DEFAULT 5000;
ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS payout_second_approval_above numeric(14, 2) NOT NULL DEFAULT 1000000;
ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS commission_expense_account_code varchar(20) NOT NULL DEFAULT '6050';
ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS payout_bank_account_code varchar(20) NOT NULL DEFAULT '1100';
ALTER TABLE public.partner_programme_settings DROP CONSTRAINT IF EXISTS partner_programme_settings_payout_ck;
ALTER TABLE public.partner_programme_settings ADD CONSTRAINT partner_programme_settings_payout_ck
  CHECK (payout_minimum >= 0 AND payout_second_approval_above > 0);

-- ---------- The partner as a supplier of the platform billing company ----------

CREATE TABLE IF NOT EXISTS public.partner_billing_parties (
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  party_id uuid NOT NULL REFERENCES parties(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, billing_tenant_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_billing_parties_party_uq ON public.partner_billing_parties (party_id);

-- ---------- Holds: no payout while one is open (a returned transfer, an operator's decision) ----------

CREATE TABLE IF NOT EXISTS public.partner_payout_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  source varchar(12) NOT NULL CHECK (source IN ('returned', 'operator')),
  reason varchar(500) NOT NULL CHECK (length(btrim(reason)) >= 3),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_by text,
  released_at timestamptz,
  release_note varchar(500)
);
CREATE INDEX IF NOT EXISTS partner_payout_holds_open_idx ON public.partner_payout_holds (partner_id) WHERE released_at IS NULL;

-- ---------- Monthly booking: one bill (or debit note) per partner per month ----------

CREATE TABLE IF NOT EXISTS public.partner_commission_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- The Colombo month booked, as its first day.
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  kind varchar(10) NOT NULL CHECK (kind IN ('bill', 'debit_note')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_commission_bookings_uq UNIQUE (partner_id, month)
);

-- ---------- Payout runs and lines ----------

CREATE TABLE IF NOT EXISTS public.partner_payout_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  pay_date date NOT NULL,
  -- draft -> approved (at or under the limit) | checked (over it) ; checked -> approved (a second operator) ;
  -- approved -> paid ; draft | checked | approved -> cancelled. Paid and cancelled are final.
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'checked', 'approved', 'paid', 'cancelled')),
  total_gross numeric(14, 2) NOT NULL DEFAULT 0,
  total_withholding numeric(14, 2) NOT NULL DEFAULT 0,
  total_net numeric(14, 2) NOT NULL DEFAULT 0,
  -- The limit in force when the run was made (setting): a run above it needs a second approver.
  second_approval_above numeric(14, 2) NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by text,
  approved_at timestamptz,
  second_approver text,
  second_approved_at timestamptz,
  bank_file_by text,
  bank_file_at timestamptz,
  bank_reference varchar(120),
  paid_on date,
  paid_by text,
  paid_at timestamptz,
  cancelled_by text,
  cancelled_at timestamptz,
  cancel_reason varchar(500)
);
-- One run open at a time, so two runs can never pay the same balance.
CREATE UNIQUE INDEX IF NOT EXISTS partner_payout_runs_open_uq ON public.partner_payout_runs ((true))
  WHERE status IN ('draft', 'checked', 'approved');

CREATE TABLE IF NOT EXISTS public.partner_payout_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.partner_payout_runs(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  payout_account_id uuid NOT NULL REFERENCES public.partner_payout_accounts(id),
  party_id uuid NOT NULL REFERENCES parties(id),
  gross numeric(14, 2) NOT NULL CHECK (gross > 0),
  withholding numeric(14, 2) NOT NULL DEFAULT 0 CHECK (withholding >= 0),
  net numeric(14, 2) NOT NULL,
  -- included -> removed (in a draft) | paid (the run is being paid) ; paid -> returned (the bank sent it back).
  status varchar(10) NOT NULL DEFAULT 'included' CHECK (status IN ('included', 'removed', 'paid', 'returned')),
  removed_reason varchar(500),
  paid_at timestamptz,
  return_reason varchar(500),
  returned_by text,
  returned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_payout_lines_net_ck CHECK (net = gross - withholding AND withholding <= gross),
  CONSTRAINT partner_payout_lines_uq UNIQUE (run_id, partner_id)
);
CREATE INDEX IF NOT EXISTS partner_payout_lines_partner_idx ON public.partner_payout_lines (partner_id, created_at);

-- The supplier payments that paid a line: one per bill (the withholding feature keeps tax per bill payment).
CREATE TABLE IF NOT EXISTS public.partner_payout_line_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.partner_payout_lines(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  payment_transaction_id uuid NOT NULL REFERENCES transactions(id),
  gross numeric(14, 2) NOT NULL CHECK (gross > 0),
  withholding numeric(14, 2) NOT NULL DEFAULT 0 CHECK (withholding >= 0 AND withholding <= gross),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_payout_line_payments_uq UNIQUE (payment_transaction_id)
);
CREATE INDEX IF NOT EXISTS partner_payout_line_payments_line_idx ON public.partner_payout_line_payments (line_id);

-- ---------- The commission ledger gains payout and payout_return (gross amounts) ----------

ALTER TABLE public.partner_commission_entries ALTER COLUMN kind TYPE varchar(16);
ALTER TABLE public.partner_commission_entries ADD COLUMN IF NOT EXISTS payout_line_id uuid REFERENCES public.partner_payout_lines(id);
ALTER TABLE public.partner_commission_entries DROP CONSTRAINT IF EXISTS partner_commission_entries_kind_check;
ALTER TABLE public.partner_commission_entries ADD CONSTRAINT partner_commission_entries_kind_check
  CHECK (kind IN ('accrue', 'release', 'clawback', 'adjust', 'payout', 'payout_return'));
-- Migration 108 (support share) widens this constraint; once it has run, this file leaves it alone, or a support share row
-- would stop the next start.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'partner_commission_entries' AND column_name = 'support_link_id') THEN
    RETURN;
  END IF;
  ALTER TABLE public.partner_commission_entries DROP CONSTRAINT IF EXISTS partner_commission_entries_shape_ck;
  ALTER TABLE public.partner_commission_entries ADD CONSTRAINT partner_commission_entries_shape_ck CHECK (
    (kind = 'accrue' AND attribution_id IS NOT NULL AND payment_id IS NOT NULL AND accrue_id IS NULL AND basis IS NOT NULL AND rate_bp IS NOT NULL AND release_on IS NOT NULL AND amount >= 0 AND payout_line_id IS NULL)
    OR (kind = 'release' AND accrue_id IS NOT NULL AND payment_id IS NULL AND amount > 0 AND payout_line_id IS NULL)
    OR (kind = 'clawback' AND accrue_id IS NOT NULL AND payment_id IS NOT NULL AND amount > 0 AND payout_line_id IS NULL)
    OR (kind = 'adjust' AND accrue_id IS NULL AND payment_id IS NULL AND amount <> 0 AND payout_line_id IS NULL)
    OR (kind IN ('payout', 'payout_return') AND payout_line_id IS NOT NULL AND accrue_id IS NULL AND payment_id IS NULL AND attribution_id IS NULL AND amount > 0)
  );
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_payout_uq ON public.partner_commission_entries (payout_line_id, kind) WHERE payout_line_id IS NOT NULL;

-- ---------- What a partner can be paid now (9.4, 9.7) ----------
-- Per accrual, a clawback first takes back what is not yet released; only the part beyond it comes out of what was
-- released. Plus adjustments, less payouts, plus returned payouts. Before v2.83.0 the Hub subtracted every clawback from
-- both "held" and "payable".
-- As at a moment (entries written before it); CoreGuard CG-R03 judges each payout against the balance just before it.
CREATE OR REPLACE FUNCTION public.partner_payable_balance_at(p_partner uuid, p_at timestamptz) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH e AS (SELECT * FROM partner_commission_entries WHERE partner_id = p_partner AND created_at < p_at)
  SELECT (coalesce((SELECT sum(s.rel - greatest(0, s.rel + s.claw - s.amt)) FROM (
           SELECT a.amount AS amt,
                  coalesce(sum(x.amount) FILTER (WHERE x.kind = 'release'), 0) AS rel,
                  coalesce(sum(x.amount) FILTER (WHERE x.kind = 'clawback'), 0) AS claw
             FROM e a
             LEFT JOIN e x ON x.accrue_id = a.id
            WHERE a.kind = 'accrue'
            GROUP BY a.id, a.amount) s), 0)
       + coalesce((SELECT sum(amount) FROM e WHERE kind = 'adjust'), 0)
       - coalesce((SELECT sum(amount) FROM e WHERE kind = 'payout'), 0)
       + coalesce((SELECT sum(amount) FROM e WHERE kind = 'payout_return'), 0))::numeric(14, 2)
$$;

CREATE OR REPLACE FUNCTION public.partner_payable_balance(p_partner uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.partner_payable_balance_at(p_partner, 'infinity'::timestamptz)
$$;

-- Commission not yet released and not taken back.
CREATE OR REPLACE FUNCTION public.partner_held_balance(p_partner uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(greatest(0, s.amt - s.rel - s.claw)), 0)::numeric(14, 2) FROM (
    SELECT a.amount AS amt,
           coalesce(sum(x.amount) FILTER (WHERE x.kind = 'release'), 0) AS rel,
           coalesce(sum(x.amount) FILTER (WHERE x.kind = 'clawback'), 0) AS claw
      FROM partner_commission_entries a
      LEFT JOIN partner_commission_entries x ON x.accrue_id = a.id
     WHERE a.partner_id = p_partner AND a.kind = 'accrue'
     GROUP BY a.id, a.amount) s
$$;

-- The net commission cost of one Colombo month: accruals less clawbacks plus adjustments made that month.
CREATE OR REPLACE FUNCTION public.partner_month_commission(p_partner uuid, p_month date) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(CASE kind WHEN 'accrue' THEN amount WHEN 'clawback' THEN -amount WHEN 'adjust' THEN amount ELSE 0 END), 0)
    FROM partner_commission_entries
   WHERE partner_id = p_partner
     AND kind IN ('accrue', 'clawback', 'adjust')
     AND date_trunc('month', created_at AT TIME ZONE 'Asia/Colombo')::date = p_month
$$;

-- ---------- Guard G26 part 4: billing parties, holds, bookings ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_partner_billing_parties() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a partner''s supplier party in the billing company is never changed or removed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.party_id AND tenant_id = NEW.billing_tenant_id) THEN
    PERFORM coreguard.fail('G26', 'the partner''s supplier party belongs to the billing company');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_partner_billing_parties ON public.partner_billing_parties;
CREATE TRIGGER cg_g26_partner_billing_parties BEFORE INSERT OR UPDATE OR DELETE ON public.partner_billing_parties
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_partner_billing_parties();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_payout_holds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a payout hold is released, never deleted');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.released_at IS NOT NULL
       OR (NEW.id, NEW.partner_id, NEW.source, NEW.reason, NEW.created_by, NEW.created_at)
          IS DISTINCT FROM (OLD.id, OLD.partner_id, OLD.source, OLD.reason, OLD.created_by, OLD.created_at)
       OR NEW.released_at IS NULL OR NEW.released_by IS NULL OR coalesce(btrim(NEW.release_note), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a payout hold is only released, once, with a note');
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_payout_holds ON public.partner_payout_holds;
CREATE TRIGGER cg_g26_payout_holds BEFORE INSERT OR UPDATE OR DELETE ON public.partner_payout_holds
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_payout_holds();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_bookings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_net numeric;
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a commission booking is never changed or deleted; the next month corrects it');
  END IF;
  IF NEW.month >= date_trunc('month', now() AT TIME ZONE 'Asia/Colombo')::date THEN
    PERFORM coreguard.fail('G26', 'a month is booked once it has ended');
  END IF;
  v_net := public.partner_month_commission(NEW.partner_id, NEW.month);
  IF NEW.amount IS DISTINCT FROM abs(v_net) OR NEW.kind IS DISTINCT FROM (CASE WHEN v_net > 0 THEN 'bill' ELSE 'debit_note' END) THEN
    PERFORM coreguard.fail('G26', format('the booking is the month''s net commission (%s)', v_net));
  END IF;
  SELECT bd.* INTO d FROM business_documents bd WHERE bd.id = NEW.document_id;
  IF d.id IS NULL OR d.tenant_id IS DISTINCT FROM NEW.billing_tenant_id OR d.posted_at IS NULL
     OR d.document_type IS DISTINCT FROM (CASE NEW.kind WHEN 'bill' THEN 'purchase' ELSE 'purchase_return' END)
     OR d.total IS DISTINCT FROM NEW.amount
     OR d.party_id IS DISTINCT FROM (SELECT party_id FROM partner_billing_parties WHERE partner_id = NEW.partner_id AND billing_tenant_id = NEW.billing_tenant_id) THEN
    PERFORM coreguard.fail('G26', 'the booking names a posted bill (or debit note) of the partner, for the same amount, in the billing company');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_commission_bookings ON public.partner_commission_bookings;
CREATE TRIGGER cg_g26_commission_bookings BEFORE INSERT OR UPDATE OR DELETE ON public.partner_commission_bookings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_commission_bookings();

-- ---------- Guard G26 part 4: payout runs ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_payout_runs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v record;
  l record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a payout run is cancelled, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.total_gross <> 0 OR NEW.approved_by IS NOT NULL OR NEW.paid_on IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a payout run starts as an empty draft');
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('paid', 'cancelled') THEN
    PERFORM coreguard.fail('G26', 'a paid or cancelled payout run never changes');
  END IF;
  IF (NEW.id, NEW.billing_tenant_id, NEW.second_approval_above, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.billing_tenant_id, OLD.second_approval_above, OLD.created_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G26', 'a payout run''s company, limit and maker never change');
  END IF;

  SELECT coalesce(sum(gross), 0) AS g, coalesce(sum(withholding), 0) AS w, coalesce(sum(net), 0) AS n, count(*) AS c
    INTO v FROM partner_payout_lines WHERE run_id = NEW.id AND status <> 'removed';

  IF NEW.status = OLD.status THEN
    -- In a draft the totals follow the lines; once approved, only the bank file may be recorded.
    IF OLD.status = 'draft' THEN
      IF (NEW.approved_by, NEW.second_approver, NEW.paid_on, NEW.bank_reference) IS DISTINCT FROM (OLD.approved_by, OLD.second_approver, OLD.paid_on, OLD.bank_reference) THEN
        PERFORM coreguard.fail('G26', 'a draft changes only its pay date and totals');
      END IF;
      RETURN NEW;
    END IF;
    IF OLD.status = 'approved'
       AND (NEW.bank_file_at IS NOT NULL AND NEW.bank_file_by IS NOT NULL)
       AND (NEW.pay_date, NEW.total_gross, NEW.total_withholding, NEW.total_net, NEW.approved_by, NEW.second_approver, NEW.bank_reference, NEW.paid_on)
           IS NOT DISTINCT FROM (OLD.pay_date, OLD.total_gross, OLD.total_withholding, OLD.total_net, OLD.approved_by, OLD.second_approver, OLD.bank_reference, OLD.paid_on) THEN
      RETURN NEW;
    END IF;
    PERFORM coreguard.fail('G26', 'an approved payout run changes only by being paid or cancelled');
  END IF;

  IF NEW.status = 'cancelled' THEN
    IF NEW.cancelled_by IS NULL OR coalesce(btrim(NEW.cancel_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a cancelled payout run has a reason');
    END IF;
    IF EXISTS (SELECT 1 FROM partner_payout_lines WHERE run_id = NEW.id AND status IN ('paid', 'returned')) THEN
      PERFORM coreguard.fail('G26', 'a run with paid lines is not cancelled');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IN ('approved', 'checked') AND OLD.status = 'draft' THEN
    IF NEW.approved_by IS NULL OR NEW.approved_at IS NULL THEN
      PERFORM coreguard.fail('G26', 'an approval names the operator');
    END IF;
    IF v.c = 0 THEN
      PERFORM coreguard.fail('G26', 'a payout run without lines is not approved');
    END IF;
    IF (NEW.total_gross, NEW.total_withholding, NEW.total_net) IS DISTINCT FROM (v.g, v.w, v.n) THEN
      PERFORM coreguard.fail('G26', 'the run total equals its lines');
    END IF;
    IF (NEW.status = 'approved') <> (NEW.total_gross <= NEW.second_approval_above) THEN
      PERFORM coreguard.fail('G26', format('a run above %s needs a second approver', NEW.second_approval_above));
    END IF;
    FOR l IN SELECT partner_id, gross FROM partner_payout_lines WHERE run_id = NEW.id AND status = 'included' LOOP
      IF l.gross > public.partner_payable_balance(l.partner_id) THEN
        PERFORM coreguard.fail('G26', 'a payout line is more than the partner''s payable balance now; make the run again');
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status = 'checked' THEN
    IF NEW.second_approver IS NULL OR NEW.second_approved_at IS NULL OR NEW.second_approver = OLD.approved_by THEN
      PERFORM coreguard.fail('G26', 'the second approval is by another operator');
    END IF;
    IF (NEW.total_gross, NEW.approved_by) IS DISTINCT FROM (OLD.total_gross, OLD.approved_by) THEN
      PERFORM coreguard.fail('G26', 'the second approval changes nothing else');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status = 'paid' AND OLD.status = 'approved' THEN
    IF coalesce(btrim(NEW.bank_reference), '') = '' OR NEW.paid_on IS NULL OR NEW.paid_by IS NULL THEN
      PERFORM coreguard.fail('G26', 'a paid run has the bank reference, the day and who marked it');
    END IF;
    IF EXISTS (SELECT 1 FROM partner_payout_lines WHERE run_id = NEW.id AND status = 'included') THEN
      PERFORM coreguard.fail('G26', 'every line of a paid run is paid');
    END IF;
    IF (NEW.total_gross, NEW.total_withholding, NEW.total_net) IS DISTINCT FROM (OLD.total_gross, OLD.total_withholding, OLD.total_net) THEN
      PERFORM coreguard.fail('G26', 'paying a run does not change its totals');
    END IF;
    RETURN NEW;
  END IF;

  PERFORM coreguard.fail('G26', format('a payout run does not go from %s to %s', OLD.status, NEW.status));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_payout_runs ON public.partner_payout_runs;
CREATE TRIGGER cg_g26_payout_runs BEFORE INSERT OR UPDATE OR DELETE ON public.partner_payout_runs
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_payout_runs();

-- ---------- Guard G26 part 4: payout lines ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_payout_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  r record;
  acct record;
  v record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a payout line is removed, never deleted');
  END IF;
  SELECT * INTO r FROM partner_payout_runs WHERE id = NEW.run_id;

  IF TG_OP = 'INSERT' THEN
    IF r.status IS DISTINCT FROM 'draft' OR NEW.status <> 'included' THEN
      PERFORM coreguard.fail('G26', 'a payout line is added to a draft run');
    END IF;
    SELECT * INTO acct FROM partner_payout_accounts WHERE id = NEW.payout_account_id;
    IF acct.partner_id IS DISTINCT FROM NEW.partner_id OR acct.status IS DISTINCT FROM 'verified'
       OR acct.usable_from IS NULL OR acct.usable_from > (now() AT TIME ZONE 'Asia/Colombo')::date THEN
      PERFORM coreguard.fail('G26', 'a payout goes to the partner''s verified account, once its waiting time is over');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM partner_billing_parties WHERE partner_id = NEW.partner_id AND billing_tenant_id = r.billing_tenant_id AND party_id = NEW.party_id) THEN
      PERFORM coreguard.fail('G26', 'a payout pays the partner''s supplier party in the billing company');
    END IF;
    IF EXISTS (SELECT 1 FROM partner_payout_holds WHERE partner_id = NEW.partner_id AND released_at IS NULL) THEN
      PERFORM coreguard.fail('G26', 'payouts to this partner are on hold');
    END IF;
    IF NEW.gross > public.partner_payable_balance(NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'a payout line is never more than the partner''s payable balance');
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.run_id, NEW.partner_id, NEW.payout_account_id, NEW.party_id, NEW.gross, NEW.withholding, NEW.net, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.run_id, OLD.partner_id, OLD.payout_account_id, OLD.party_id, OLD.gross, OLD.withholding, OLD.net, OLD.created_at) THEN
    PERFORM coreguard.fail('G26', 'a payout line''s partner, account and amounts never change; remove it and make the run again');
  END IF;
  IF NEW.status = OLD.status THEN
    PERFORM coreguard.fail('G26', 'a payout line changes only its status');
  END IF;

  IF OLD.status = 'included' AND NEW.status = 'removed' THEN
    IF r.status <> 'draft' OR coalesce(btrim(NEW.removed_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a line is removed from a draft, with a reason');
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'included' AND NEW.status = 'paid' THEN
    IF r.status <> 'approved' THEN
      PERFORM coreguard.fail('G26', 'a line is paid only in an approved run');
    END IF;
    SELECT coalesce(sum(gross), 0) AS g, coalesce(sum(withholding), 0) AS w, count(*) AS c INTO v
      FROM partner_payout_line_payments WHERE line_id = NEW.id;
    IF v.c = 0 OR v.g <> NEW.gross OR v.w <> NEW.withholding THEN
      PERFORM coreguard.fail('G26', 'a paid line has its supplier payments in the billing company, for its gross and withholding');
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'paid' AND NEW.status = 'returned' THEN
    IF r.status <> 'paid' OR NEW.returned_by IS NULL OR NEW.returned_at IS NULL OR coalesce(btrim(NEW.return_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a returned transfer has a reason and who recorded it');
    END IF;
    IF EXISTS (SELECT 1 FROM partner_payout_line_payments p
                WHERE p.line_id = NEW.id
                  AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reverses_transaction_id = p.payment_transaction_id AND t.voided_at IS NULL)) THEN
      PERFORM coreguard.fail('G26', 'a returned transfer reverses its supplier payments first');
    END IF;
    RETURN NEW;
  END IF;

  PERFORM coreguard.fail('G26', format('a payout line does not go from %s to %s', OLD.status, NEW.status));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_payout_lines ON public.partner_payout_lines;
CREATE TRIGGER cg_g26_payout_lines BEFORE INSERT OR UPDATE OR DELETE ON public.partner_payout_lines
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_payout_lines();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_payout_line_payments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l record;
  r record;
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a payout''s supplier payment record never changes');
  END IF;
  SELECT * INTO l FROM partner_payout_lines WHERE id = NEW.line_id;
  SELECT * INTO r FROM partner_payout_runs WHERE id = l.run_id;
  IF l.status IS DISTINCT FROM 'included' OR r.status IS DISTINCT FROM 'approved' THEN
    PERFORM coreguard.fail('G26', 'supplier payments are recorded for a line of an approved run');
  END IF;
  SELECT * INTO d FROM business_documents WHERE id = NEW.document_id;
  IF d.tenant_id IS DISTINCT FROM r.billing_tenant_id OR d.party_id IS DISTINCT FROM l.party_id OR d.document_type IS DISTINCT FROM 'purchase' THEN
    PERFORM coreguard.fail('G26', 'a payout pays a commission bill of the same partner in the billing company');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.payment_transaction_id AND t.tenant_id = r.billing_tenant_id AND t.voided_at IS NULL) THEN
    PERFORM coreguard.fail('G26', 'the supplier payment is in the billing company');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_payout_line_payments ON public.partner_payout_line_payments;
CREATE TRIGGER cg_g26_payout_line_payments BEFORE INSERT OR UPDATE OR DELETE ON public.partner_payout_line_payments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_payout_line_payments();

-- ---------- Guard G26 parts 2 and 4: the commission ledger with payouts ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  a record;
  p record;
  acc record;
  t record;
  pl record;
  v_basis numeric;
  v_done numeric;
  v_paid_invoice uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'the commission ledger is never changed or deleted; add an adjustment');
  END IF;

  IF NEW.kind IN ('payout', 'payout_return') THEN
    SELECT * INTO pl FROM partner_payout_lines WHERE id = NEW.payout_line_id;
    IF pl.partner_id IS DISTINCT FROM NEW.partner_id OR NEW.amount IS DISTINCT FROM pl.gross THEN
      PERFORM coreguard.fail('G26', 'a payout entry is the gross of a payout line of the same partner');
    END IF;
    IF NEW.kind = 'payout' AND pl.status IS DISTINCT FROM 'paid' THEN
      PERFORM coreguard.fail('G26', 'a payout entry names a paid line');
    END IF;
    IF NEW.kind = 'payout_return' AND (pl.status IS DISTINCT FROM 'returned'
       OR NOT EXISTS (SELECT 1 FROM partner_commission_entries WHERE payout_line_id = pl.id AND kind = 'payout')) THEN
      PERFORM coreguard.fail('G26', 'a returned payout entry names a returned line that was paid');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'accrue' THEN
    SELECT * INTO a FROM referral_attributions WHERE id = NEW.attribution_id;
    SELECT * INTO p FROM platform_payments WHERE id = NEW.payment_id;
    IF a.partner_id IS DISTINCT FROM NEW.partner_id OR a.status NOT IN ('active', 'ended') THEN
      PERFORM coreguard.fail('G26', 'commission accrues to the partner of a locked attribution');
    END IF;
    IF p.kind IS DISTINCT FROM 'payment' OR p.cleared_on IS NULL OR p.tenant_id IS DISTINCT FROM a.tenant_id THEN
      PERFORM coreguard.fail('G26', 'commission accrues on a cleared payment of the attributed company');
    END IF;
    IF p.cleared_on < (a.started_at AT TIME ZONE 'Asia/Colombo')::date
       OR (a.ended_at IS NOT NULL AND p.cleared_on >= (a.ended_at AT TIME ZONE 'Asia/Colombo')::date) THEN
      PERFORM coreguard.fail('G26', 'the payment cleared while the attribution was not in force');
    END IF;
    v_basis := public.platform_payment_commissionable(NEW.payment_id);
    IF NEW.basis IS DISTINCT FROM v_basis THEN
      PERFORM coreguard.fail('G26', format('the basis is the commissionable amount of the payment (%s)', v_basis));
    END IF;
    IF NEW.rate_bp IS DISTINCT FROM a.rate_bp THEN
      PERFORM coreguard.fail('G26', 'commission uses the attribution''s locked rate');
    END IF;
    IF NEW.amount IS DISTINCT FROM coreguard.half_up_share(round(NEW.basis * 100), NEW.rate_bp, 10000) / 100 THEN
      PERFORM coreguard.fail('G26', 'commission is the basis times the rate, half a cent up');
    END IF;
    SELECT * INTO t FROM programme_terms WHERE id = a.terms_id;
    IF NEW.release_on IS DISTINCT FROM p.cleared_on + coalesce((t.settings->>'hold_days')::integer, 45) THEN
      PERFORM coreguard.fail('G26', 'commission is released the hold after the payment cleared');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.kind = 'adjust' THEN
    IF coalesce(trim(NEW.reason), '') = '' OR NEW.approved_by IS NULL OR NEW.approved_by = NEW.created_by THEN
      PERFORM coreguard.fail('G26', 'an adjustment has a reason and a second operator''s approval');
    END IF;
    IF NEW.attribution_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referral_attributions WHERE id = NEW.attribution_id AND partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the attribution is not this partner''s');
    END IF;
    RETURN NEW;
  END IF;

  -- release and clawback act on one accrual of the same partner; lock it so two writes cannot both pass.
  SELECT * INTO acc FROM partner_commission_entries WHERE id = NEW.accrue_id AND kind = 'accrue' FOR UPDATE;
  IF acc.id IS NULL OR acc.partner_id IS DISTINCT FROM NEW.partner_id OR NEW.attribution_id IS DISTINCT FROM acc.attribution_id THEN
    PERFORM coreguard.fail('G26', 'a release or clawback names an accrual of the same partner and attribution');
  END IF;

  IF NEW.kind = 'release' THEN
    IF (now() AT TIME ZONE 'Asia/Colombo')::date < acc.release_on THEN
      PERFORM coreguard.fail('G26', format('commission is not released before %s', acc.release_on));
    END IF;
    SELECT coalesce(sum(amount) FILTER (WHERE kind IN ('release', 'clawback')), 0) INTO v_done
      FROM partner_commission_entries WHERE accrue_id = acc.id;
    IF NEW.amount > acc.amount - v_done THEN
      PERFORM coreguard.fail('G26', 'a release is never more than is accrued and not yet released or clawed back');
    END IF;
    RETURN NEW;
  END IF;

  -- clawback: a refund or chargeback on the invoice the accrual's payment paid; never more than the accrual less earlier clawbacks.
  SELECT * INTO p FROM platform_payments WHERE id = NEW.payment_id;
  SELECT invoice_id INTO v_paid_invoice FROM platform_payments WHERE id = acc.payment_id;
  IF p.kind NOT IN ('refund', 'chargeback') OR p.invoice_id IS DISTINCT FROM v_paid_invoice THEN
    PERFORM coreguard.fail('G26', 'a clawback names a refund or chargeback of the payment that earned the commission');
  END IF;
  SELECT coalesce(sum(amount), 0) INTO v_done FROM partner_commission_entries WHERE accrue_id = acc.id AND kind = 'clawback';
  IF NEW.amount > acc.amount - v_done THEN
    PERFORM coreguard.fail('G26', 'a clawback never takes back more than the payment earned');
  END IF;
  RETURN NEW;
END $$;

-- ---------- Row-level security: a Hub connection reads its own partner's rows ----------

ALTER TABLE public.partner_billing_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payout_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commission_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payout_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payout_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payout_line_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS partner_payout_holds_hub_read ON public.partner_payout_holds;
CREATE POLICY partner_payout_holds_hub_read ON public.partner_payout_holds FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_commission_bookings_hub_read ON public.partner_commission_bookings;
CREATE POLICY partner_commission_bookings_hub_read ON public.partner_commission_bookings FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_payout_lines_hub_read ON public.partner_payout_lines;
CREATE POLICY partner_payout_lines_hub_read ON public.partner_payout_lines FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_payout_runs_hub_read ON public.partner_payout_runs;
CREATE POLICY partner_payout_runs_hub_read ON public.partner_payout_runs FOR SELECT
  USING (id IN (SELECT run_id FROM public.partner_payout_lines WHERE partner_id::text = current_setting('app.current_partner_id', true)));
