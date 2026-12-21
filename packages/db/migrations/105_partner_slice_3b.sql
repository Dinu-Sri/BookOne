-- 105: partner slice 3b (docs/PARTNER_PROGRAMME_DESIGN.md 9.2, 9.8, 9.12; docs/changes/CHG-20261221-partner-slice-3b.md).
-- 1. The welcome discount: a referred company's licence lines carry the discount of its attribution's terms (20 % for the
--    first 3 months by default), so the commission, worked out on what is paid, is on the discounted amount.
-- 2. Fraud review: findings from public.partner_fraud_scan(), a payout hold with source 'fraud' while one is open.
-- 3. Commission adjustments: one operator proposes, another approves (the ledger entry is written then) or rejects.
-- Guard G26 part 4, continued. Platform data. Idempotent: runs on every start.

-- ---------- Settings ----------

-- CG-R11 looks for a missing welcome discount only on invoices issued after this release was installed.
ALTER TABLE public.partner_programme_settings ADD COLUMN IF NOT EXISTS welcome_discount_from timestamptz NOT NULL DEFAULT now();

-- ---------- 1. The welcome discount on BookOne invoice lines ----------

ALTER TABLE public.platform_invoice_lines ADD COLUMN IF NOT EXISTS discount numeric(14, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.platform_invoice_lines ADD COLUMN IF NOT EXISTS discount_kind varchar(20);
ALTER TABLE public.platform_invoice_lines ADD COLUMN IF NOT EXISTS discount_months smallint;
ALTER TABLE public.platform_invoice_lines ADD COLUMN IF NOT EXISTS discount_attribution_id uuid REFERENCES public.referral_attributions(id);
ALTER TABLE public.platform_invoice_lines DROP CONSTRAINT IF EXISTS platform_invoice_lines_discount_ck;
ALTER TABLE public.platform_invoice_lines ADD CONSTRAINT platform_invoice_lines_discount_ck CHECK (
  (discount = 0 AND discount_kind IS NULL AND discount_months IS NULL AND discount_attribution_id IS NULL)
  OR (discount > 0 AND discount_kind = 'referral_welcome' AND discount_months BETWEEN 1 AND 12 AND discount_attribution_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS platform_invoice_lines_welcome_idx ON public.platform_invoice_lines (discount_attribution_id) WHERE discount_kind IS NOT NULL;

-- Months of welcome discount a company has used: on its invoices that are not void, other than p_except.
CREATE OR REPLACE FUNCTION public.welcome_months_used(p_tenant uuid, p_except uuid DEFAULT NULL) RETURNS integer
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(l.discount_months), 0)::integer
    FROM platform_invoice_lines l JOIN platform_invoices i ON i.id = l.invoice_id
   WHERE i.tenant_id = p_tenant AND i.status <> 'void' AND l.discount_kind = 'referral_welcome'
     AND (p_except IS NULL OR i.id <> p_except)
$$;

-- The welcome discount on one licence line: the line's gross x rate x months / months in the period, half a cent up.
CREATE OR REPLACE FUNCTION public.welcome_discount_amount(p_gross numeric, p_rate_bp integer, p_months integer, p_period_months integer) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT coreguard.half_up_share(round(p_gross * 100), p_rate_bp::numeric * p_months, 10000::numeric * p_period_months) / 100
$$;

-- 097's line guard, with the discount: a line is its quantity times its unit price less its discount; the welcome
-- discount is on the licence line of a subscription invoice of a company with a live attribution, at its terms' rate,
-- for no more months than its terms give.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_platform_invoice_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  inv record;
  att record;
  v_rate integer;
  v_allowed integer;
  v_period integer;
  v_left integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'the lines of a BookOne invoice are never changed or deleted');
  END IF;
  IF NEW.amount <> round(NEW.quantity * NEW.unit_price, 2) - NEW.discount THEN
    PERFORM coreguard.fail('G26', 'a BookOne invoice line is its quantity times its unit price, less its discount');
  END IF;
  IF EXISTS (SELECT 1 FROM platform_invoices i WHERE i.id = NEW.invoice_id AND i.created_at < now()) THEN
    PERFORM coreguard.fail('G26', 'lines are added to a BookOne invoice only when it is issued');
  END IF;
  IF NEW.discount_kind = 'referral_welcome' THEN
    SELECT * INTO inv FROM platform_invoices WHERE id = NEW.invoice_id;
    SELECT a.*, (t.rates->>'welcome_discount_bp')::integer AS rate, (t.rates->>'welcome_discount_months')::integer AS months
      INTO att FROM referral_attributions a JOIN programme_terms t ON t.id = a.terms_id
     WHERE a.id = NEW.discount_attribution_id;
    IF NEW.product_code <> 'licence' OR inv.kind IS DISTINCT FROM 'subscription' THEN
      PERFORM coreguard.fail('G26', 'the welcome discount is on the licence line of a subscription invoice');
    END IF;
    IF att.id IS NULL OR att.tenant_id IS DISTINCT FROM inv.tenant_id OR att.status NOT IN ('pending', 'active') THEN
      PERFORM coreguard.fail('G26', 'the welcome discount names the live attribution of the invoiced company');
    END IF;
    v_rate := coalesce(att.rate, 0);
    v_allowed := coalesce(att.months, 0);
    v_period := CASE WHEN inv.billing_period = 'year' THEN 12 ELSE 1 END;
    v_left := least(v_period, v_allowed - public.welcome_months_used(inv.tenant_id, inv.id)
                              - coalesce((SELECT sum(discount_months) FROM platform_invoice_lines WHERE invoice_id = inv.id AND discount_kind IS NOT NULL), 0));
    IF v_rate <= 0 OR v_left <= 0 OR NEW.discount_months <> v_left THEN
      PERFORM coreguard.fail('G26', format('the welcome discount covers the months its terms have left (%s)', greatest(v_left, 0)));
    END IF;
    IF NEW.discount <> public.welcome_discount_amount(round(NEW.quantity * NEW.unit_price, 2), v_rate, NEW.discount_months, v_period) THEN
      PERFORM coreguard.fail('G26', format('the welcome discount is %s %% of the licence for %s of %s months',
                                           v_rate / 100.0, NEW.discount_months, v_period));
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---------- 2. Fraud review ----------

ALTER TABLE public.partner_payout_holds DROP CONSTRAINT IF EXISTS partner_payout_holds_source_check;
ALTER TABLE public.partner_payout_holds ADD CONSTRAINT partner_payout_holds_source_check CHECK (source IN ('returned', 'operator', 'fraud'));

CREATE TABLE IF NOT EXISTS public.partner_fraud_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- shared_member, email_domain and shell_pattern hold the partner's payouts; shell_company is for review only.
  rule varchar(20) NOT NULL CHECK (rule IN ('shared_member', 'email_domain', 'shell_company', 'shell_pattern')),
  tenant_id uuid REFERENCES tenants(id),
  attribution_id uuid REFERENCES public.referral_attributions(id),
  detail varchar(500) NOT NULL,
  hold_id uuid REFERENCES public.partner_payout_holds(id),
  -- open -> cleared (not fraud) | confirmed (fraud). Decided once, with a note.
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cleared', 'confirmed')),
  decided_by text,
  decided_at timestamptz,
  decision_note varchar(500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_fraud_findings_company_ck CHECK ((rule = 'shell_pattern') = (tenant_id IS NULL))
);
-- One finding per partner, rule and company, ever: a cleared finding is not raised again.
CREATE UNIQUE INDEX IF NOT EXISTS partner_fraud_findings_uq
  ON public.partner_fraud_findings (partner_id, rule, (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)));
CREATE INDEX IF NOT EXISTS partner_fraud_findings_open_idx ON public.partner_fraud_findings (created_at) WHERE status = 'open';

CREATE OR REPLACE FUNCTION public.fraud_rule_holds(p_rule text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT p_rule IN ('shared_member', 'email_domain', 'shell_pattern') $$;

-- Email domains anyone can use, never evidence of a shared business.
CREATE OR REPLACE FUNCTION public.is_public_email_domain(p_domain text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(coalesce(p_domain, '')) IN ('', 'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.co.in', 'ymail.com',
    'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com',
    'gmx.com', 'mail.com', 'zoho.com', 'yandex.com', 'sltnet.lk', 'slt.lk', 'dialog.lk', 'mobitel.lk')
$$;

CREATE OR REPLACE FUNCTION coreguard.trg_g26_fraud_findings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  hd record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a fraud finding is decided, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.decided_by IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a fraud finding starts open');
    END IF;
    IF public.fraud_rule_holds(NEW.rule) THEN
      SELECT * INTO hd FROM partner_payout_holds WHERE id = NEW.hold_id;
      IF hd.id IS NULL OR hd.partner_id <> NEW.partner_id OR hd.source <> 'fraud' OR hd.released_at IS NOT NULL THEN
        PERFORM coreguard.fail('G26', 'this fraud finding holds the partner''s payouts: it names an open fraud hold of the partner');
      END IF;
    ELSIF NEW.hold_id IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a finding for review only does not hold payouts');
    END IF;
    IF NEW.attribution_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM referral_attributions a WHERE a.id = NEW.attribution_id AND a.partner_id = NEW.partner_id AND a.tenant_id = NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'the attribution is this partner''s, for the same company');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open'
     OR (NEW.id, NEW.partner_id, NEW.rule, NEW.tenant_id, NEW.attribution_id, NEW.detail, NEW.hold_id, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.partner_id, OLD.rule, OLD.tenant_id, OLD.attribution_id, OLD.detail, OLD.hold_id, OLD.created_by, OLD.created_at)
     OR NEW.status NOT IN ('cleared', 'confirmed') OR NEW.decided_by IS NULL OR NEW.decided_at IS NULL
     OR coalesce(btrim(NEW.decision_note), '') = '' THEN
    PERFORM coreguard.fail('G26', 'a fraud finding is cleared or confirmed once, by an operator, with a note');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_fraud_findings ON public.partner_fraud_findings;
CREATE TRIGGER cg_g26_fraud_findings BEFORE INSERT OR UPDATE OR DELETE ON public.partner_fraud_findings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_fraud_findings();

-- 104's hold guard, plus: a fraud hold is released only when none of its findings is open.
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
    IF OLD.source = 'fraud' AND EXISTS (SELECT 1 FROM partner_fraud_findings f WHERE f.hold_id = OLD.id AND f.status = 'open') THEN
      PERFORM coreguard.fail('G26', 'a fraud hold is released once its findings are decided');
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- The fraud scan (9.8), before every payout draft and with the billing housekeeping. Plpgsql, so the company tables it
-- reads are looked up when it runs. Returns the number of new findings.
CREATE OR REPLACE FUNCTION public.partner_fraud_scan() RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
  v_hold uuid;
  v_shells integer;
BEGIN
  FOR r IN
    WITH live AS (
      SELECT a.id, a.partner_id, a.tenant_id, t.name AS company
        FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
       WHERE a.status IN ('pending', 'active')
    ),
    company_domains AS (
      SELECT DISTINCT l.id, lower(split_part(u.email, '@', 2)) AS domain
        FROM live l
        JOIN tenant_memberships tm ON tm.tenant_id = l.tenant_id AND tm.status = 'active' AND tm.voided_at IS NULL
        JOIN users u ON u.id = tm.user_id
    ),
    partner_domains AS (
      SELECT DISTINCT pm.partner_id, lower(split_part(au.email, '@', 2)) AS domain
        FROM partner_members pm JOIN auth_users au ON au.id = pm.user_id WHERE pm.status = 'active'
      UNION
      SELECT o.id, lower(split_part(o.email, '@', 2)) FROM partner_orgs o
    )
    SELECT l.*, 'shared_member'::text AS rule, 'A person in ' || l.company || ' is also a member of the partner.' AS detail
      FROM live l WHERE public.partner_shares_member(l.partner_id, l.tenant_id)
    UNION ALL
    SELECT l.*, 'email_domain', l.company || ' and the partner share the email domain ' || min(cd.domain) || '.'
      FROM live l
      JOIN company_domains cd ON cd.id = l.id
      JOIN partner_domains pd ON pd.partner_id = l.partner_id AND pd.domain = cd.domain
     WHERE NOT public.is_public_email_domain(cd.domain)
     GROUP BY l.id, l.partner_id, l.tenant_id, l.company
    UNION ALL
    SELECT l.*, 'shell_company', l.company || ' pays but has no documents, no entries and one member, 90 days after its first payment.'
      FROM live l
     WHERE (SELECT min(p.cleared_on) FROM platform_payments p WHERE p.tenant_id = l.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL)
             <= (now() AT TIME ZONE 'Asia/Colombo')::date - 90
       AND NOT EXISTS (SELECT 1 FROM business_documents d WHERE d.tenant_id = l.tenant_id)
       AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.tenant_id = l.tenant_id)
       AND (SELECT count(*) FROM tenant_memberships tm WHERE tm.tenant_id = l.tenant_id AND tm.status = 'active' AND tm.voided_at IS NULL) <= 1
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM partner_fraud_findings f WHERE f.partner_id = r.partner_id AND f.rule = r.rule AND f.tenant_id = r.tenant_id);
    v_hold := NULL;
    IF public.fraud_rule_holds(r.rule) THEN
      v_hold := public.partner_fraud_hold(r.partner_id);
    END IF;
    INSERT INTO partner_fraud_findings (partner_id, rule, tenant_id, attribution_id, detail, hold_id, created_by)
    VALUES (r.partner_id, r.rule, r.tenant_id, r.id, left(r.detail, 500), v_hold, 'fraud-scan');
    n := n + 1;
  END LOOP;

  -- Two or more shell companies of one partner, not cleared, hold its payouts.
  FOR r IN SELECT f.partner_id, count(*) AS c FROM partner_fraud_findings f
            WHERE f.rule = 'shell_company' AND f.status <> 'cleared'
            GROUP BY f.partner_id HAVING count(*) >= 2 LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM partner_fraud_findings f WHERE f.partner_id = r.partner_id AND f.rule = 'shell_pattern');
    v_hold := public.partner_fraud_hold(r.partner_id);
    v_shells := r.c;
    INSERT INTO partner_fraud_findings (partner_id, rule, detail, hold_id, created_by)
    VALUES (r.partner_id, 'shell_pattern', v_shells || ' companies referred by this partner look like shells.', v_hold, 'fraud-scan');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- The partner's open fraud hold, made if there is none. The reason is what the partner sees in the Hub.
CREATE OR REPLACE FUNCTION public.partner_fraud_hold(p_partner uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v uuid;
BEGIN
  SELECT id INTO v FROM partner_payout_holds WHERE partner_id = p_partner AND source = 'fraud' AND released_at IS NULL ORDER BY created_at LIMIT 1;
  IF v IS NULL THEN
    INSERT INTO partner_payout_holds (partner_id, source, reason, created_by)
    VALUES (p_partner, 'fraud', 'BookOne is reviewing some referrals before the next payout.', 'fraud-scan')
    RETURNING id INTO v;
  END IF;
  RETURN v;
END $$;

-- ---------- 3. Commission adjustments: proposed by one operator, approved by another ----------

CREATE TABLE IF NOT EXISTS public.partner_commission_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  attribution_id uuid REFERENCES public.referral_attributions(id),
  amount numeric(14, 2) NOT NULL CHECK (amount <> 0),
  reason varchar(500) NOT NULL CHECK (length(btrim(reason)) >= 3),
  proposed_by text NOT NULL,
  proposed_at timestamptz NOT NULL DEFAULT now(),
  -- proposed -> approved (the ledger entry is written in the same transaction) | rejected (with a note).
  status varchar(10) NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  decided_by text,
  decided_at timestamptz,
  decision_note varchar(500),
  entry_id uuid REFERENCES public.partner_commission_entries(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_commission_adjustments_entry_uq ON public.partner_commission_adjustments (entry_id) WHERE entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_commission_adjustments_open_idx ON public.partner_commission_adjustments (proposed_at) WHERE status = 'proposed';

CREATE OR REPLACE FUNCTION coreguard.trg_g26_commission_adjustments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  e record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a commission adjustment is decided, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' OR NEW.decided_by IS NOT NULL OR NEW.entry_id IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a commission adjustment starts as a proposal');
    END IF;
    IF NEW.attribution_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM referral_attributions WHERE id = NEW.attribution_id AND partner_id = NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'the attribution is not this partner''s');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'proposed'
     OR (NEW.id, NEW.partner_id, NEW.attribution_id, NEW.amount, NEW.reason, NEW.proposed_by, NEW.proposed_at)
        IS DISTINCT FROM (OLD.id, OLD.partner_id, OLD.attribution_id, OLD.amount, OLD.reason, OLD.proposed_by, OLD.proposed_at)
     OR NEW.status NOT IN ('approved', 'rejected') OR NEW.decided_by IS NULL OR NEW.decided_at IS NULL THEN
    PERFORM coreguard.fail('G26', 'a commission adjustment is approved or rejected once');
  END IF;
  IF NEW.decided_by = OLD.proposed_by THEN
    PERFORM coreguard.fail('G26', 'a commission adjustment is decided by another operator');
  END IF;
  IF NEW.status = 'rejected' THEN
    IF NEW.entry_id IS NOT NULL OR coalesce(btrim(NEW.decision_note), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a rejected adjustment has a note and no ledger entry');
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO e FROM partner_commission_entries WHERE id = NEW.entry_id;
  IF e.id IS NULL OR e.kind <> 'adjust' OR e.partner_id <> NEW.partner_id OR e.amount <> NEW.amount
     OR e.attribution_id IS DISTINCT FROM NEW.attribution_id OR e.created_by <> NEW.proposed_by OR e.approved_by IS DISTINCT FROM NEW.decided_by THEN
    PERFORM coreguard.fail('G26', 'an approved adjustment names its ledger entry: same partner, amount and company, by the proposer, approved by the approver');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_commission_adjustments ON public.partner_commission_adjustments;
CREATE TRIGGER cg_g26_commission_adjustments BEFORE INSERT OR UPDATE OR DELETE ON public.partner_commission_adjustments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_commission_adjustments();

-- ---------- Row-level security: operators only (the platform login); partners see their holds, not findings ----------

ALTER TABLE public.partner_fraud_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_commission_adjustments ENABLE ROW LEVEL SECURITY;
