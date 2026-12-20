-- 103: referrals and commission (docs/PARTNER_PROGRAMME_DESIGN.md sections 9.1-9.4, 9.7, 9.10-9.12, 15.2; release P1).
-- A live referrer shares codes and links and registers leads. A company that signs up through one of them is attributed
-- to that referrer (pending), and the attribution locks at the company's first cleared payment to BookOne. Every cleared
-- payment of an attributed company then accrues commission on its commissionable amount (licence and add-ons, before VAT,
-- never AI credits), released after the hold; refunds and chargebacks claw back what they earned.
-- Guard G26 part 2 (the commission ledger never changes and every row follows from a payment) and part 3 (one live
-- attribution per company, locked rate and terms, never to the company's own people). Platform data: a company connection
-- sees only its own attribution, a Hub connection only its own partner's rows. Idempotent: runs on every start.

-- ---------- The commissionable amount of a platform payment (design 6.2) ----------
-- The share of the payment that pays for licence and add-on lines, before VAT: payment x (licence + add-on lines) / total,
-- to the cent (half up). An AI credits invoice has only AI pack lines, so it is 0.
CREATE OR REPLACE FUNCTION public.platform_payment_commissionable(p_payment uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN i.total <= 0 THEN 0::numeric
              ELSE round(p.amount * coalesce((SELECT sum(l.amount) FROM platform_invoice_lines l JOIN platform_products pr ON pr.code = l.product_code
                                                WHERE l.invoice_id = i.id AND pr.kind IN ('licence', 'addon')), 0) / i.total, 2) END
    FROM platform_payments p JOIN platform_invoices i ON i.id = p.invoice_id
   WHERE p.id = p_payment
$$;

-- ---------- Codes and links ----------

CREATE TABLE IF NOT EXISTS public.referral_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- Stored in capitals; matched case-insensitively by upper-casing what is typed.
  code varchar(24) NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{2,22}[A-Z0-9]$'),
  campaign varchar(80),
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_code_uq ON public.referral_codes (code);
CREATE UNIQUE INDEX IF NOT EXISTS referral_codes_default_uq ON public.referral_codes (partner_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS referral_codes_partner_idx ON public.referral_codes (partner_id, created_at);

-- A visit through a referral link. Kept 120 days (the web process deletes older ones); no personal data, only a hash of a
-- random visitor id from a first-party cookie.
CREATE TABLE IF NOT EXISTS public.referral_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_id uuid NOT NULL REFERENCES public.referral_codes(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  visitor_hash char(64) NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  utm jsonb,
  landed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referral_clicks_code_idx ON public.referral_clicks (code_id, landed_at DESC);
CREATE INDEX IF NOT EXISTS referral_clicks_partner_idx ON public.referral_clicks (partner_id, landed_at DESC);
CREATE INDEX IF NOT EXISTS referral_clicks_landed_idx ON public.referral_clicks (landed_at);

-- ---------- Registered leads (9.3 source 1) ----------

CREATE TABLE IF NOT EXISTS public.referral_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  business_name varchar(200) NOT NULL CHECK (length(trim(business_name)) >= 2),
  -- Registration number and phone: encrypted by the app, with a keyed hash to match a company that signs up later.
  reg_no_enc text,
  reg_no_hash char(64) CHECK (reg_no_hash IS NULL OR reg_no_hash ~ '^[0-9a-f]{64}$'),
  phone_enc text,
  phone_hash char(64) CHECK (phone_hash IS NULL OR phone_hash ~ '^[0-9a-f]{64}$'),
  contact_name varchar(120),
  notes varchar(1000),
  registered_by text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  renewed boolean NOT NULL DEFAULT false,
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'expired', 'withdrawn')),
  tenant_id uuid REFERENCES tenants(id),
  closed_at timestamptz,
  CONSTRAINT referral_leads_identity_ck CHECK (reg_no_hash IS NOT NULL OR phone_hash IS NOT NULL),
  CONSTRAINT referral_leads_converted_ck CHECK ((status = 'converted') = (tenant_id IS NOT NULL))
);
-- The first valid registration wins: a business is registered by one partner at a time.
CREATE UNIQUE INDEX IF NOT EXISTS referral_leads_reg_uq ON public.referral_leads (reg_no_hash) WHERE status = 'active' AND reg_no_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS referral_leads_phone_uq ON public.referral_leads (phone_hash) WHERE status = 'active' AND phone_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS referral_leads_partner_idx ON public.referral_leads (partner_id, registered_at DESC);

-- ---------- Attributions (9.3): who brought this company ----------

CREATE TABLE IF NOT EXISTS public.referral_attributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  source varchar(10) NOT NULL CHECK (source IN ('lead', 'code', 'link', 'manual')),
  -- The lead, code (for a code or a link) or nothing (manual).
  source_id uuid,
  terms_id uuid NOT NULL REFERENCES public.programme_terms(id),
  rate_bp integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  -- Keyed hash of the company's registration number when attributed (the app computes it), for the self-referral check.
  company_reg_hash char(64) CHECK (company_reg_hash IS NULL OR company_reg_hash ~ '^[0-9a-f]{64}$'),
  -- proposed (manual, waits for a second operator) -> pending -> active (locked at the first cleared payment) -> ended
  -- proposed | pending -> void (replaced by a stronger source, refused, or decided in a dispute)
  status varchar(10) NOT NULL CHECK (status IN ('proposed', 'pending', 'active', 'ended', 'void')),
  started_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  ended_at timestamptz,
  end_reason varchar(40),
  reason varchar(500),
  evidence varchar(1000),
  -- The customer may hide its name from the referrer (9.11).
  hide_name boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS referral_attributions_live_uq ON public.referral_attributions (tenant_id) WHERE status IN ('proposed', 'pending', 'active');
CREATE INDEX IF NOT EXISTS referral_attributions_partner_idx ON public.referral_attributions (partner_id, status);

-- ---------- Disputes (9.10) ----------

CREATE TABLE IF NOT EXISTS public.referral_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attribution_id uuid NOT NULL REFERENCES public.referral_attributions(id),
  raised_by_kind varchar(10) NOT NULL CHECK (raised_by_kind IN ('customer', 'partner', 'referrer')),
  raised_by text NOT NULL,
  claimant_partner_id uuid REFERENCES public.partner_orgs(id),
  statement varchar(2000) NOT NULL CHECK (length(trim(statement)) >= 5),
  evidence varchar(2000),
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'rejected')),
  decision varchar(1000),
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referral_disputes_attribution_idx ON public.referral_disputes (attribution_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS referral_disputes_open_uq ON public.referral_disputes (attribution_id, raised_by_kind) WHERE status = 'open';

-- ---------- The commission ledger (9.4, 9.7): append-only ----------

CREATE TABLE IF NOT EXISTS public.partner_commission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- accrue (a cleared payment earned it), release (payable after the hold), clawback (a refund or chargeback took it
  -- back), adjust (an operator's correction, approved by a second operator). Payout and withholding come with payouts.
  kind varchar(10) NOT NULL CHECK (kind IN ('accrue', 'release', 'clawback', 'adjust')),
  programme varchar(10) NOT NULL DEFAULT 'referral' CHECK (programme IN ('referral')),
  attribution_id uuid REFERENCES public.referral_attributions(id),
  -- accrue: the cleared payment; clawback: the refund or chargeback.
  payment_id uuid REFERENCES public.platform_payments(id),
  -- release and clawback: the accrual they act on.
  accrue_id uuid REFERENCES public.partner_commission_entries(id),
  basis numeric(14, 2),
  rate_bp integer CHECK (rate_bp IS NULL OR rate_bp BETWEEN 0 AND 10000),
  -- Always positive (an adjust may be either sign); what it does to the balance follows from the kind.
  amount numeric(14, 2) NOT NULL,
  release_on date,
  reason varchar(500),
  created_by text NOT NULL,
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_commission_entries_shape_ck CHECK (
    (kind = 'accrue' AND attribution_id IS NOT NULL AND payment_id IS NOT NULL AND accrue_id IS NULL AND basis IS NOT NULL AND rate_bp IS NOT NULL AND release_on IS NOT NULL AND amount >= 0)
    OR (kind = 'release' AND accrue_id IS NOT NULL AND payment_id IS NULL AND amount > 0)
    OR (kind = 'clawback' AND accrue_id IS NOT NULL AND payment_id IS NOT NULL AND amount > 0)
    OR (kind = 'adjust' AND accrue_id IS NULL AND payment_id IS NULL AND amount <> 0)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_accrue_uq ON public.partner_commission_entries (programme, attribution_id, payment_id) WHERE kind = 'accrue';
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_clawback_uq ON public.partner_commission_entries (accrue_id, payment_id) WHERE kind = 'clawback';
CREATE INDEX IF NOT EXISTS partner_commission_partner_idx ON public.partner_commission_entries (partner_id, created_at);
CREATE INDEX IF NOT EXISTS partner_commission_accrue_idx ON public.partner_commission_entries (accrue_id) WHERE accrue_id IS NOT NULL;

-- ---------- Rules: codes and leads ----------

CREATE OR REPLACE FUNCTION public.partner_is_live_referrer(p_partner uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM partner_orgs o JOIN partner_roles r ON r.partner_id = o.id
                  WHERE o.id = p_partner AND o.status = 'active' AND r.role = 'referrer' AND r.status = 'active')
$$;

CREATE OR REPLACE FUNCTION public.trg_referral_codes_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A referral code is never deleted; turn it off instead' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT public.partner_is_live_referrer(NEW.partner_id) THEN
      RAISE EXCEPTION 'Referral codes are for live referrers' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id OR NEW.code IS DISTINCT FROM OLD.code OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.is_default IS DISTINCT FROM OLD.is_default THEN
    RAISE EXCEPTION 'A referral code never changes; only its campaign name and whether it is on' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.active AND NOT OLD.active AND NOT public.partner_is_live_referrer(NEW.partner_id) THEN
    RAISE EXCEPTION 'Referral codes are for live referrers' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_referral_codes_rules ON public.referral_codes;
CREATE TRIGGER trg_referral_codes_rules BEFORE INSERT OR UPDATE OR DELETE ON public.referral_codes
  FOR EACH ROW EXECUTE FUNCTION public.trg_referral_codes_rules();

CREATE OR REPLACE FUNCTION public.trg_referral_leads_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A registered lead is never deleted; withdraw it instead' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT public.partner_is_live_referrer(NEW.partner_id) THEN
      RAISE EXCEPTION 'Leads are registered by live referrers' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'active' OR NEW.renewed OR NEW.expires_at <= now() OR NEW.expires_at > now() + interval '366 days' THEN
      RAISE EXCEPTION 'A new lead is active, not renewed, and valid for up to a year' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id OR NEW.business_name IS DISTINCT FROM OLD.business_name
     OR NEW.reg_no_hash IS DISTINCT FROM OLD.reg_no_hash OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash
     OR NEW.reg_no_enc IS DISTINCT FROM OLD.reg_no_enc OR NEW.phone_enc IS DISTINCT FROM OLD.phone_enc
     OR NEW.registered_by IS DISTINCT FROM OLD.registered_by OR NEW.registered_at IS DISTINCT FROM OLD.registered_at THEN
    RAISE EXCEPTION 'A registered lead keeps the business it names' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'active' THEN
    RAISE EXCEPTION 'A converted, expired or withdrawn lead is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'active' THEN
    -- Renewal: once, while it is still valid, for up to a year from now.
    IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
       AND (OLD.renewed OR NOT NEW.renewed OR OLD.expires_at < now() OR NEW.expires_at <= OLD.expires_at OR NEW.expires_at > now() + interval '366 days') THEN
      RAISE EXCEPTION 'A lead is renewed once, while it is valid' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.renewed IS DISTINCT FROM OLD.renewed AND NEW.expires_at = OLD.expires_at THEN
      RAISE EXCEPTION 'A lead is renewed once, while it is valid' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    NEW.closed_at := coalesce(NEW.closed_at, now());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_referral_leads_rules ON public.referral_leads;
CREATE TRIGGER trg_referral_leads_rules BEFORE INSERT OR UPDATE OR DELETE ON public.referral_leads
  FOR EACH ROW EXECUTE FUNCTION public.trg_referral_leads_rules();

-- ---------- Guard G26 part 3: attributions ----------

-- A person who is an active member of the company and an active member of the partner (matched by sign-in email).
-- plpgsql, so the tables it reads are looked up when it runs (the CoreGuard test databases have no company members).
CREATE OR REPLACE FUNCTION public.partner_shares_member(p_partner uuid, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM tenant_memberships tm
      JOIN users u ON u.id = tm.user_id
      JOIN auth_users a ON lower(a.email) = lower(u.email)
      JOIN partner_members pm ON pm.user_id = a.id
     WHERE tm.tenant_id = p_tenant AND tm.status = 'active' AND tm.voided_at IS NULL
       AND pm.partner_id = p_partner AND pm.status = 'active');
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g26_referral_attributions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  t record;
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'an attribution is never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('proposed', 'pending') OR NEW.locked_at IS NOT NULL OR NEW.ended_at IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'an attribution starts proposed (manual) or pending');
    END IF;
    IF (NEW.source = 'manual') <> (NEW.status = 'proposed') THEN
      PERFORM coreguard.fail('G26', 'a manual attribution waits for a second operator; others start pending');
    END IF;
    IF NEW.source = 'manual' AND (coalesce(trim(NEW.reason), '') = '' OR coalesce(trim(NEW.evidence), '') = '') THEN
      PERFORM coreguard.fail('G26', 'a manual attribution needs a reason and evidence');
    END IF;
    IF NOT public.partner_is_live_referrer(NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'a company is attributed only to a live referrer');
    END IF;
    SELECT * INTO t FROM programme_terms WHERE id = NEW.terms_id;
    IF t.role IS DISTINCT FROM 'referrer' OR NEW.rate_bp IS DISTINCT FROM (t.rates->>'commission_bp')::integer THEN
      PERFORM coreguard.fail('G26', 'an attribution takes the referral terms and their commission rate');
    END IF;
    IF NEW.tenant_id = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1) THEN
      PERFORM coreguard.fail('G26', 'BookOne''s billing company is never attributed');
    END IF;
    IF public.partner_shares_member(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a company is never attributed to a partner its own people belong to');
    END IF;
    SELECT nic_hash, reg_no_hash INTO o FROM partner_orgs WHERE id = NEW.partner_id;
    IF NEW.company_reg_hash IS NOT NULL AND NEW.company_reg_hash IN (o.nic_hash, o.reg_no_hash) THEN
      PERFORM coreguard.fail('G26', 'a company is never attributed to a partner with its own registration number');
    END IF;
    IF NEW.source = 'lead' AND NOT EXISTS (SELECT 1 FROM referral_leads l WHERE l.id = NEW.source_id AND l.partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the lead is not this partner''s');
    END IF;
    IF NEW.source IN ('code', 'link') AND NOT EXISTS (SELECT 1 FROM referral_codes c WHERE c.id = NEW.source_id AND c.partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the code is not this partner''s');
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: what was attributed, at which rate and terms, never changes; a replacement is a new attribution.
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.partner_id IS DISTINCT FROM OLD.partner_id OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.source_id IS DISTINCT FROM OLD.source_id OR NEW.terms_id IS DISTINCT FROM OLD.terms_id OR NEW.rate_bp IS DISTINCT FROM OLD.rate_bp
     OR NEW.company_reg_hash IS DISTINCT FROM OLD.company_reg_hash OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.evidence IS DISTINCT FROM OLD.evidence THEN
    PERFORM coreguard.fail('G26', 'an attribution keeps its company, partner, source, rate and terms');
  END IF;
  IF NEW.status = OLD.status THEN
    IF NEW.locked_at IS DISTINCT FROM OLD.locked_at OR NEW.ended_at IS DISTINCT FROM OLD.ended_at OR NEW.end_reason IS DISTINCT FROM OLD.end_reason
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by THEN
      PERFORM coreguard.fail('G26', 'an attribution changes only by moving its status');
    END IF;
    RETURN NEW; -- hide_name only
  END IF;
  IF OLD.status IN ('ended', 'void') THEN
    PERFORM coreguard.fail('G26', 'an ended or void attribution is final');
  END IF;
  IF OLD.status = 'proposed' AND NEW.status = 'pending' THEN
    IF NEW.approved_by IS NULL OR NEW.approved_by = NEW.created_by THEN
      PERFORM coreguard.fail('G26', 'a manual attribution is approved by a second operator');
    END IF;
    IF NOT public.partner_is_live_referrer(NEW.partner_id) OR public.partner_shares_member(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a company is attributed only to a live referrer its own people do not belong to');
    END IF;
  ELSIF OLD.status = 'pending' AND NEW.status = 'active' THEN
    IF NEW.locked_at IS NULL OR NOT EXISTS (
      SELECT 1 FROM platform_payments p WHERE p.tenant_id = NEW.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL) THEN
      PERFORM coreguard.fail('G26', 'an attribution locks at the company''s first cleared payment');
    END IF;
    IF public.partner_shares_member(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a company is never attributed to a partner its own people belong to');
    END IF;
  ELSIF OLD.status IN ('proposed', 'pending') AND NEW.status = 'void' THEN
    IF coalesce(trim(NEW.end_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a void attribution says why');
    END IF;
    NEW.ended_at := coalesce(NEW.ended_at, now());
  ELSIF OLD.status = 'active' AND NEW.status = 'ended' THEN
    IF coalesce(trim(NEW.end_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'an ended attribution says why');
    END IF;
    NEW.ended_at := coalesce(NEW.ended_at, now());
  ELSE
    PERFORM coreguard.fail('G26', format('an attribution cannot move from %s to %s', OLD.status, NEW.status));
  END IF;
  IF NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NOT (OLD.status = 'proposed' AND NEW.status = 'pending') THEN
    PERFORM coreguard.fail('G26', 'only a proposed attribution is approved');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_referral_attributions ON public.referral_attributions;
CREATE TRIGGER cg_g26_referral_attributions BEFORE INSERT OR UPDATE OR DELETE ON public.referral_attributions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_referral_attributions();

CREATE OR REPLACE FUNCTION public.trg_referral_disputes_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A dispute is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.decided_by IS NOT NULL THEN
      RAISE EXCEPTION 'A dispute starts open' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'A decided dispute is final' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.attribution_id IS DISTINCT FROM OLD.attribution_id OR NEW.raised_by IS DISTINCT FROM OLD.raised_by
     OR NEW.raised_by_kind IS DISTINCT FROM OLD.raised_by_kind OR NEW.statement IS DISTINCT FROM OLD.statement
     OR NEW.claimant_partner_id IS DISTINCT FROM OLD.claimant_partner_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A dispute keeps what was claimed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> 'open' THEN
    IF coalesce(trim(NEW.decision), '') = '' OR NEW.decided_by IS NULL OR NEW.decided_by = NEW.raised_by THEN
      RAISE EXCEPTION 'A dispute is decided with a reason by someone other than who raised it' USING ERRCODE = 'check_violation';
    END IF;
    NEW.decided_at := coalesce(NEW.decided_at, now());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_referral_disputes_rules ON public.referral_disputes;
CREATE TRIGGER trg_referral_disputes_rules BEFORE INSERT OR UPDATE OR DELETE ON public.referral_disputes
  FOR EACH ROW EXECUTE FUNCTION public.trg_referral_disputes_rules();

-- ---------- Guard G26 part 2: the commission ledger ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_entries() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  a record;
  p record;
  acc record;
  t record;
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
DROP TRIGGER IF EXISTS cg_g26_commission_entries ON public.partner_commission_entries;
CREATE TRIGGER cg_g26_commission_entries BEFORE INSERT OR UPDATE OR DELETE ON public.partner_commission_entries
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_commission_entries();

-- ---------- Attributing a company to a code (9.3 sources 2 and 3) ----------
-- A code typed at sign-up or on Settings → Subscription ('code:KASUN'), or a referral link's cookie ('link:KASUN').
-- Returns ok, or why not: invalid, not_found, already (a live attribution), paid (a payment has cleared), own (the
-- partner's people are the company's, or it has the company's registration number). Never raises: sign-up goes on.
CREATE OR REPLACE FUNCTION public.referral_attribute_code(p_tenant uuid, p_ref text, p_actor text, p_reg_hash text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_source text := lower(split_part(coalesce(p_ref, ''), ':', 1));
  v_code text := upper(trim(split_part(coalesce(p_ref, ''), ':', 2)));
  c record;
  o record;
  v_terms uuid;
  v_rate integer;
BEGIN
  IF v_source NOT IN ('code', 'link') OR v_code !~ '^[A-Z0-9][A-Z0-9-]{2,22}[A-Z0-9]$' THEN RETURN 'invalid'; END IF;
  SELECT rc.id, rc.partner_id INTO c FROM referral_codes rc WHERE rc.code = v_code AND rc.active;
  IF c.id IS NULL OR NOT public.partner_is_live_referrer(c.partner_id) THEN RETURN 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM referral_attributions WHERE tenant_id = p_tenant AND status IN ('proposed', 'pending', 'active')) THEN RETURN 'already'; END IF;
  IF EXISTS (SELECT 1 FROM platform_payments WHERE tenant_id = p_tenant AND kind = 'payment' AND cleared_on IS NOT NULL) THEN RETURN 'paid'; END IF;
  IF p_tenant = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1) THEN RETURN 'own'; END IF;
  IF public.partner_shares_member(c.partner_id, p_tenant) THEN RETURN 'own'; END IF;
  SELECT nic_hash, reg_no_hash INTO o FROM partner_orgs WHERE id = c.partner_id;
  IF p_reg_hash IS NOT NULL AND p_reg_hash IN (o.nic_hash, o.reg_no_hash) THEN RETURN 'own'; END IF;
  SELECT r.terms_id, (t.rates->>'commission_bp')::integer INTO v_terms, v_rate
    FROM partner_roles r JOIN programme_terms t ON t.id = r.terms_id
   WHERE r.partner_id = c.partner_id AND r.role = 'referrer' AND r.status = 'active';
  INSERT INTO referral_attributions (tenant_id, partner_id, source, source_id, terms_id, rate_bp, company_reg_hash, status, created_by)
  VALUES (p_tenant, c.partner_id, v_source, c.id, v_terms, v_rate,
          CASE WHEN p_reg_hash ~ '^[0-9a-f]{64}$' THEN p_reg_hash END, 'pending', coalesce(p_actor, 'signup'));
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  RETURN 'error';
END $$;

-- ---------- The commission job (9.4, 9.7); the web process runs it every few minutes ----------
-- 1. A pending attribution locks at the company's first cleared payment (a self-referral found then is void).
-- 2. Every cleared payment in force earns its commission once (nothing for AI credits).
-- 3. Commission past its hold is released (a yearly payment's, one twelfth a month).
-- 4. A refund or chargeback takes back its share: its commissionable amount at the rate, never more than is left of
--    what the invoice earned after earlier refunds, from the invoice's accruals newest first. CoreGuard CG-R02 checks it.
-- 5. Expired leads close; link visits older than 120 days are deleted.
CREATE OR REPLACE FUNCTION public.referral_run_once() RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  acc record;
  n_lock integer := 0;
  n_void integer := 0;
  n_acc integer := 0;
  n_rel integer := 0;
  n_claw integer := 0;
  n_exp integer := 0;
  n_purge integer := 0;
  v_rate integer;
  v_earned numeric;
  v_before numeric;
  v_due numeric;
  v_take numeric;
BEGIN
  FOR r IN SELECT a.id, a.partner_id, a.tenant_id FROM referral_attributions a
            WHERE a.status = 'pending'
              AND EXISTS (SELECT 1 FROM platform_payments p WHERE p.tenant_id = a.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL)
            FOR UPDATE SKIP LOCKED LOOP
    IF public.partner_shares_member(r.partner_id, r.tenant_id) THEN
      UPDATE referral_attributions SET status = 'void', end_reason = 'self_referral' WHERE id = r.id;
      n_void := n_void + 1;
    ELSE
      UPDATE referral_attributions SET status = 'active', locked_at = now() WHERE id = r.id;
      n_lock := n_lock + 1;
    END IF;
  END LOOP;

  FOR r IN SELECT a.id AS att, a.partner_id, a.rate_bp, p.id AS pay, p.cleared_on,
                  coalesce((t.settings->>'hold_days')::integer, 45) AS hold, public.platform_payment_commissionable(p.id) AS basis
             FROM referral_attributions a
             JOIN programme_terms t ON t.id = a.terms_id
             JOIN platform_payments p ON p.tenant_id = a.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL
                                     AND p.cleared_on >= (a.started_at AT TIME ZONE 'Asia/Colombo')::date
                                     AND (a.ended_at IS NULL OR p.cleared_on < (a.ended_at AT TIME ZONE 'Asia/Colombo')::date)
            WHERE a.status IN ('active', 'ended')
              AND NOT EXISTS (SELECT 1 FROM partner_commission_entries e WHERE e.kind = 'accrue' AND e.attribution_id = a.id AND e.payment_id = p.id) LOOP
    CONTINUE WHEN r.basis <= 0;
    INSERT INTO partner_commission_entries (partner_id, kind, attribution_id, payment_id, basis, rate_bp, amount, release_on, created_by)
    VALUES (r.partner_id, 'accrue', r.att, r.pay, r.basis, r.rate_bp,
            coreguard.half_up_share(round(r.basis * 100), r.rate_bp, 10000) / 100, r.cleared_on + r.hold, 'commission-job');
    n_acc := n_acc + 1;
  END LOOP;

  FOR r IN SELECT e.id, e.partner_id, e.attribution_id, e.amount, i.billing_period,
                  coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'release'), 0) AS released,
                  coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'clawback'), 0) AS clawed,
                  least(12, 1 + (extract(year FROM age((now() AT TIME ZONE 'Asia/Colombo')::date, e.release_on)) * 12 + extract(month FROM age((now() AT TIME ZONE 'Asia/Colombo')::date, e.release_on)))::integer) AS months
             FROM partner_commission_entries e
             JOIN platform_payments p ON p.id = e.payment_id
             JOIN platform_invoices i ON i.id = p.invoice_id
            WHERE e.kind = 'accrue' AND e.release_on <= (now() AT TIME ZONE 'Asia/Colombo')::date LOOP
    -- A yearly payment's commission is released one twelfth a month from the release day (9.4); others all at once.
    v_take := least(
      CASE WHEN r.billing_period = 'year' THEN coreguard.half_up_share(round(r.amount * 100), r.months, 12) / 100 ELSE r.amount END - r.released,
      r.amount - r.released - r.clawed);
    CONTINUE WHEN v_take <= 0;
    INSERT INTO partner_commission_entries (partner_id, kind, attribution_id, accrue_id, amount, created_by)
    VALUES (r.partner_id, 'release', r.attribution_id, r.id, v_take, 'commission-job');
    n_rel := n_rel + 1;
  END LOOP;

  FOR r IN SELECT rf.id, rf.invoice_id, rf.received_on FROM platform_payments rf
            WHERE rf.kind IN ('refund', 'chargeback')
              AND NOT EXISTS (SELECT 1 FROM partner_commission_entries c WHERE c.kind = 'clawback' AND c.payment_id = rf.id)
              AND EXISTS (SELECT 1 FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
                           WHERE e.kind = 'accrue' AND p.invoice_id = rf.invoice_id)
            ORDER BY rf.received_on, rf.id LOOP
    SELECT max(e.rate_bp), sum(e.amount) * 100 INTO v_rate, v_earned
      FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
     WHERE e.kind = 'accrue' AND p.invoice_id = r.invoice_id;
    SELECT coalesce(sum(coreguard.half_up_share(round(public.platform_payment_commissionable(b.id) * 100), v_rate, 10000)), 0) INTO v_before
      FROM platform_payments b
     WHERE b.invoice_id = r.invoice_id AND b.kind IN ('refund', 'chargeback') AND (b.received_on, b.id) < (r.received_on, r.id);
    v_due := greatest(0, least(coreguard.half_up_share(round(public.platform_payment_commissionable(r.id) * 100), v_rate, 10000), v_earned - v_before)) / 100;
    FOR acc IN SELECT e.id, e.partner_id, e.attribution_id,
                      e.amount - coalesce((SELECT sum(x.amount) FROM partner_commission_entries x WHERE x.accrue_id = e.id AND x.kind = 'clawback'), 0) AS room
                 FROM partner_commission_entries e JOIN platform_payments p ON p.id = e.payment_id
                WHERE e.kind = 'accrue' AND p.invoice_id = r.invoice_id
                ORDER BY e.created_at DESC, e.id DESC LOOP
      EXIT WHEN v_due <= 0;
      v_take := least(v_due, acc.room);
      CONTINUE WHEN v_take <= 0;
      INSERT INTO partner_commission_entries (partner_id, kind, attribution_id, accrue_id, payment_id, amount, created_by)
      VALUES (acc.partner_id, 'clawback', acc.attribution_id, acc.id, r.id, v_take, 'commission-job');
      v_due := v_due - v_take;
      n_claw := n_claw + 1;
    END LOOP;
  END LOOP;

  UPDATE referral_leads SET status = 'expired' WHERE status = 'active' AND expires_at < now();
  GET DIAGNOSTICS n_exp = ROW_COUNT;
  DELETE FROM referral_clicks WHERE landed_at < now() - interval '120 days';
  GET DIAGNOSTICS n_purge = ROW_COUNT;
  RETURN jsonb_build_object('locked', n_lock, 'void', n_void, 'accrued', n_acc, 'released', n_rel, 'clawed_back', n_claw,
                            'leads_expired', n_exp, 'clicks_deleted', n_purge);
END $$;
-- Both run with the caller's rights: the platform login (row-level security bypassed) does the work; a company login sees
-- and writes none of these rows, so it can do nothing with them.

-- ---------- Row-level security ----------

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commission_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS referral_codes_hub_read ON public.referral_codes;
CREATE POLICY referral_codes_hub_read ON public.referral_codes FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS referral_leads_hub_read ON public.referral_leads;
CREATE POLICY referral_leads_hub_read ON public.referral_leads FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS referral_attributions_hub_read ON public.referral_attributions;
CREATE POLICY referral_attributions_hub_read ON public.referral_attributions FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
-- A company sees who it joined through (Settings → Subscription).
DROP POLICY IF EXISTS referral_attributions_company_read ON public.referral_attributions;
CREATE POLICY referral_attributions_company_read ON public.referral_attributions FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS referral_disputes_hub_read ON public.referral_disputes;
CREATE POLICY referral_disputes_hub_read ON public.referral_disputes FOR SELECT
  USING (claimant_partner_id::text = current_setting('app.current_partner_id', true)
         OR attribution_id IN (SELECT id FROM public.referral_attributions WHERE partner_id::text = current_setting('app.current_partner_id', true)));
DROP POLICY IF EXISTS partner_commission_entries_hub_read ON public.partner_commission_entries;
CREATE POLICY partner_commission_entries_hub_read ON public.partner_commission_entries FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
