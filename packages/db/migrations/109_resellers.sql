-- 109: resellers, part 1 (docs/PARTNER_PROGRAMME_DESIGN.md section 11, rules in 11.9; release P3a). A reseller buys BookOne at
-- the wholesale price for its client companies and bills them itself. A company links to one reseller; its subscription is then
-- billed to that reseller. On the 1st, BookOne invoices each reseller for the month ahead: the database works out every line.
-- The client's access never follows the reseller's debt: when a reseller does not pay, its clients can move, then are moved, to
-- direct billing. Guard G26 part 6. Platform data. Idempotent: runs on every start.

-- ---------- Settings and terms ----------

ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS reseller_payment_days integer NOT NULL DEFAULT 14;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS reseller_direct_after_days integer NOT NULL DEFAULT 30;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS reseller_move_after_days integer NOT NULL DEFAULT 60;
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS reseller_grace_days integer NOT NULL DEFAULT 30;
ALTER TABLE public.platform_billing_settings DROP CONSTRAINT IF EXISTS platform_billing_settings_reseller_ck;
ALTER TABLE public.platform_billing_settings ADD CONSTRAINT platform_billing_settings_reseller_ck CHECK (
  reseller_payment_days BETWEEN 0 AND 60 AND reseller_direct_after_days BETWEEN 1 AND 365
  AND reseller_move_after_days BETWEEN reseller_direct_after_days AND 365 AND reseller_grace_days BETWEEN 0 AND 90);

DO $$
DECLARE
  terms text := 'BookOne Reseller Terms, version 1. The reseller buys BookOne at the wholesale price and sells it to its clients at '
    || 'its own price, on its own invoices, and gives them first-line support. BookOne invoices the reseller on the 1st of each month '
    || 'for the month ahead, a line for each client, due in 14 days. AI credits are not resold: the client buys them from BookOne. '
    || 'The client accepts the reseller itself, owns its company and its data, and may move to direct billing from the first day of any '
    || 'month. If the reseller is 30 days overdue its clients are told and may move to direct billing at once; at 60 days, or when the '
    || 'partnership ends, BookOne moves them. No referral commission or support share is earned on a client billed through a reseller. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final terms.';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'reseller') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('reseller', 1, 'BookOne Reseller Terms', '{}'::jsonb, '{"minimum_clients": 5, "minimum_within_months": 6}'::jsonb,
            terms, encode(sha256(convert_to(terms, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-109');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.colombo_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Colombo')::date
$$;

CREATE OR REPLACE FUNCTION public.is_reseller(p_partner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM partner_orgs o JOIN partner_roles r ON r.partner_id = o.id
                  WHERE o.id = p_partner AND o.kind <> 'bookone' AND o.status = 'active' AND r.role = 'reseller' AND r.status = 'active')
$$;

CREATE OR REPLACE FUNCTION public.reseller_partner_terms(p_partner uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id FROM programme_terms t JOIN partner_terms_acceptances a ON a.terms_id = t.id AND a.partner_id = p_partner
   WHERE t.role = 'reseller' AND t.effective_from <= public.colombo_today() ORDER BY t.version DESC LIMIT 1
$$;

-- ---------- Reseller links ----------

CREATE TABLE IF NOT EXISTS public.reseller_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- proposed -> scheduled | active | declined | withdrawn | lapsed ; scheduled -> active | withdrawn | lapsed ; active -> ended.
  status varchar(10) NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'scheduled', 'active', 'declined', 'withdrawn', 'lapsed', 'ended')),
  -- The reseller's owner or admin who invited the company.
  proposed_by text NOT NULL,
  note varchar(500),
  -- The company person (users id) who accepted BookOne being billed through this reseller. Never the reseller.
  accepted_by uuid REFERENCES public.users(id),
  accepted_at timestamptz,
  terms_id uuid REFERENCES public.programme_terms(id),
  starts_on date,
  started_on date,
  -- The planned last change (first day no longer the reseller's), and the day it happened.
  ends_on date,
  ended_on date,
  ended_by text,
  end_kind varchar(12) CHECK (end_kind IN ('left', 'reseller', 'overdue', 'partnership')),
  end_reason varchar(500),
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS reseller_links_active_uq ON public.reseller_links (tenant_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS reseller_links_scheduled_uq ON public.reseller_links (tenant_id) WHERE status = 'scheduled';
CREATE UNIQUE INDEX IF NOT EXISTS reseller_links_pair_uq ON public.reseller_links (tenant_id, partner_id) WHERE status IN ('proposed', 'scheduled', 'active');
CREATE INDEX IF NOT EXISTS reseller_links_partner_idx ON public.reseller_links (partner_id, status);

CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  today date := public.colombo_today();
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a reseller link is ended, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' OR NEW.accepted_by IS NOT NULL OR NEW.started_on IS NOT NULL OR NEW.ended_on IS NOT NULL OR NEW.terms_id IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'a reseller link starts as a proposal');
    END IF;
    IF NOT public.is_reseller(NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'only a live reseller can bill a company');
    END IF;
    IF public.partner_owns_company(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a partner is not the reseller of its own company');
    END IF;
    IF NEW.tenant_id = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1)
       OR NOT EXISTS (SELECT 1 FROM platform_subscriptions s WHERE s.tenant_id = NEW.tenant_id AND s.status <> 'complimentary') THEN
      PERFORM coreguard.fail('G26', 'a reseller bills a company that holds its own BookOne subscription and is not complimentary');
    END IF;
    IF NOT public.partner_member_is(NEW.partner_id, NEW.proposed_by, ARRAY['owner', 'admin']) THEN
      PERFORM coreguard.fail('G26', 'a company is invited by an owner or admin of the reseller');
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.partner_id, NEW.proposed_by, NEW.note, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.partner_id, OLD.proposed_by, OLD.note, OLD.created_at)
     OR (OLD.terms_id IS NOT NULL AND NEW.terms_id IS DISTINCT FROM OLD.terms_id)
     OR (OLD.accepted_by IS NOT NULL AND (NEW.accepted_by, NEW.accepted_at) IS DISTINCT FROM (OLD.accepted_by, OLD.accepted_at))
     OR (OLD.started_on IS NOT NULL AND NEW.started_on IS DISTINCT FROM OLD.started_on) THEN
    PERFORM coreguard.fail('G26', 'a reseller link keeps its company, reseller, terms and dates');
  END IF;
  IF NEW.status = OLD.status THEN
    IF OLD.status <> 'active' AND (NEW.ends_on, NEW.ended_on, NEW.ended_by, NEW.end_kind, NEW.end_reason, NEW.starts_on, NEW.accepted_by)
       IS DISTINCT FROM (OLD.ends_on, OLD.ended_on, OLD.ended_by, OLD.end_kind, OLD.end_reason, OLD.starts_on, OLD.accepted_by) THEN
      PERFORM coreguard.fail('G26', 'only the planned end of a reseller link in force can change');
    END IF;
    IF NEW.ended_on IS DISTINCT FROM OLD.ended_on THEN
      PERFORM coreguard.fail('G26', 'a reseller link in force has not ended');
    END IF;
    IF NEW.ends_on IS DISTINCT FROM OLD.ends_on AND NEW.ends_on IS NOT NULL AND (NEW.ends_on <= today OR extract(day FROM NEW.ends_on) <> 1) THEN
      PERFORM coreguard.fail('G26', 'a company leaves its reseller from the first day of a coming month');
    END IF;
    RETURN NEW;
  END IF;
  IF NOT ((OLD.status = 'proposed' AND NEW.status IN ('scheduled', 'active', 'declined', 'withdrawn', 'lapsed'))
       OR (OLD.status = 'scheduled' AND NEW.status IN ('active', 'withdrawn', 'lapsed'))
       OR (OLD.status = 'active' AND NEW.status = 'ended')) THEN
    PERFORM coreguard.fail('G26', format('a reseller link does not go from %s to %s', OLD.status, NEW.status));
  END IF;
  IF NEW.status IN ('scheduled', 'active') THEN
    IF NEW.accepted_by IS NULL OR NEW.accepted_at IS NULL
       OR (OLD.accepted_by IS NULL AND NOT public.access_grant_can_decide(NEW.tenant_id, NEW.accepted_by, false)) THEN
      PERFORM coreguard.fail('G26', 'an owner or admin of the company accepts its reseller; the reseller cannot');
    END IF;
    IF NOT public.is_reseller(NEW.partner_id) THEN
      PERFORM coreguard.fail('G26', 'only a live reseller can bill a company');
    END IF;
  END IF;
  IF NEW.status = 'scheduled' AND (NEW.starts_on IS NULL OR NEW.starts_on <= today) THEN
    PERFORM coreguard.fail('G26', 'a planned reseller starts on a later day');
  END IF;
  IF NEW.status = 'active' THEN
    IF public.partner_owns_company(NEW.partner_id, NEW.tenant_id) THEN
      PERFORM coreguard.fail('G26', 'a partner is not the reseller of its own company');
    END IF;
    IF NEW.starts_on > today OR EXISTS (SELECT 1 FROM platform_invoices i WHERE i.tenant_id = NEW.tenant_id AND i.kind = 'subscription' AND i.status = 'open') THEN
      PERFORM coreguard.fail('G26', 'a reseller starts on its day, once the company has no unpaid BookOne invoice');
    END IF;
    IF EXISTS (SELECT 1 FROM platform_subscriptions s WHERE s.tenant_id = NEW.tenant_id AND s.status = 'complimentary') THEN
      PERFORM coreguard.fail('G26', 'a complimentary company is not billed, so it needs no reseller');
    END IF;
    NEW.starts_on := coalesce(NEW.starts_on, today);
    NEW.started_on := today;
    NEW.terms_id := public.reseller_partner_terms(NEW.partner_id);
    IF NEW.terms_id IS NULL THEN
      PERFORM coreguard.fail('G26', 'a reseller has accepted the reseller terms in force');
    END IF;
  END IF;
  IF NEW.status = 'ended' THEN
    IF NEW.end_kind IS NULL OR coalesce(btrim(NEW.end_reason), '') = '' OR NEW.ended_by IS NULL THEN
      PERFORM coreguard.fail('G26', 'a reseller link that ends records how, why and by whom');
    END IF;
    NEW.ended_on := today;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_links ON public.reseller_links;
CREATE TRIGGER cg_g26_reseller_links BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_links();

-- ---------- The billing owner: 096's subscription guard, with resellers ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_subscription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a subscription is never deleted; cancel it instead');
  END IF;
  IF NEW.status IS NULL OR NEW.status NOT IN
       ('trial', 'active', 'past_due', 'read_only', 'paused', 'suspended', 'cancelled', 'complimentary') THEN
    PERFORM coreguard.fail('G26', format('a subscription''s status is trial, active, past_due, read_only, paused, suspended, cancelled or complimentary (got %L)', NEW.status));
  END IF;
  IF NEW.status = 'trial' AND NEW.trial_ends_at IS NULL THEN
    PERFORM coreguard.fail('G26', 'a trial has an end date');
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'trial' AND OLD.status <> 'trial' THEN
    PERFORM coreguard.fail('G26', 'a company has its free trial once: a subscription never goes back to trial');
  END IF;
  IF NEW.status IN ('read_only', 'paused', 'suspended', 'cancelled', 'complimentary')
     AND (NEW.status_reason IS NULL OR NEW.status_reason NOT IN
       ('billing', 'trial_ended', 'paused', 'cancelled', 'owner_request', 'operator', 'abuse',
        'existing_customer', 'partner_demo', 'bookone_internal', 'promotion')) THEN
    PERFORM coreguard.fail('G26', 'a complimentary, read-only, paused, suspended or cancelled subscription records why');
  END IF;
  IF NEW.billing_owner NOT IN ('direct', 'reseller') OR (NEW.billing_owner = 'reseller') <> (NEW.reseller_partner_id IS NOT NULL) THEN
    PERFORM coreguard.fail('G26', 'a subscription is billed directly, or to one named reseller');
  END IF;
  IF NEW.billing_owner = 'reseller' THEN
    IF NOT EXISTS (SELECT 1 FROM reseller_links l WHERE l.tenant_id = NEW.tenant_id AND l.partner_id = NEW.reseller_partner_id AND l.status = 'active') THEN
      PERFORM coreguard.fail('G26', 'a company is billed through a reseller only while it is linked to that reseller');
    END IF;
    IF NEW.billing_period <> 'month' THEN
      PERFORM coreguard.fail('G26', 'a reseller is billed by the month');
    END IF;
    IF NEW.status_reason IN ('billing', 'trial_ended') THEN
      PERFORM coreguard.fail('G26', 'a company billed through a reseller is never held for not paying BookOne');
    END IF;
    IF TG_OP = 'INSERT' OR (OLD.billing_owner = 'direct' AND OLD.status <> 'trial' AND OLD.current_period_end > public.colombo_today()) THEN
      PERFORM coreguard.fail('G26', 'billing moves to a reseller when the period already paid for ends');
    END IF;
  ELSIF EXISTS (SELECT 1 FROM reseller_links l WHERE l.tenant_id = NEW.tenant_id AND l.status = 'active') THEN
    PERFORM coreguard.fail('G26', 'a company linked to a reseller is billed through it; end the link first');
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id) AND EXISTS (
       SELECT 1 FROM public.platform_subscription_items i
        WHERE i.related_tenant_id = NEW.tenant_id AND i.product_code = 'extra_company'
          AND (i.ends_at IS NULL OR i.ends_at > now())) THEN
    PERFORM coreguard.fail('G26', 'this company is an extra company on another subscription, so it has no subscription of its own');
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- At commit, a link is in force exactly when the subscription is billed to its reseller.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  IF (SELECT l.partner_id FROM reseller_links l WHERE l.tenant_id = NEW.tenant_id AND l.status = 'active')
     IS DISTINCT FROM (SELECT s.reseller_partner_id FROM platform_subscriptions s WHERE s.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G26', 'the billing owner follows the reseller link, in the same step');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_owner ON public.reseller_links;
CREATE CONSTRAINT TRIGGER cg_g26_reseller_owner AFTER INSERT OR UPDATE ON public.reseller_links
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_owner();

-- BookOne does not bill the company itself for what its reseller is billed for. (AI credits are always the company's own.)
CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_billed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NULL AND NEW.kind = 'subscription'
     AND (SELECT billing_owner FROM platform_subscriptions WHERE id = NEW.subscription_id) = 'reseller' THEN
    PERFORM coreguard.fail('G26', 'this company is billed through its reseller, not by BookOne');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_billed ON public.platform_invoices;
CREATE TRIGGER cg_g26_reseller_billed BEFORE INSERT ON public.platform_invoices
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_billed();

CREATE OR REPLACE FUNCTION public.platform_due_renewals(p_today date DEFAULT current_date, p_lead_days integer DEFAULT 0)
RETURNS TABLE (subscription_id uuid, tenant_id uuid, period_start date, billing_period varchar)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT s.id, s.tenant_id, s.current_period_end, s.billing_period
    FROM platform_subscriptions s
   WHERE s.status IN ('active', 'past_due') AND s.current_period_end IS NOT NULL AND s.billing_owner = 'direct'
     AND s.current_period_end <= p_today + p_lead_days
     AND NOT s.cancel_at_period_end
     AND NOT EXISTS (SELECT 1 FROM reseller_links l
                      WHERE l.tenant_id = s.tenant_id AND l.status = 'scheduled' AND l.starts_on <= s.current_period_end)
     AND NOT EXISTS (SELECT 1 FROM platform_invoices i
                      WHERE i.subscription_id = s.id AND i.kind = 'subscription' AND i.status <> 'void'
                        AND i.period_start = s.current_period_end)
$$;

-- A trial that ends: a reseller's client goes on, billed to the reseller; a direct one becomes read-only, as before.
CREATE OR REPLACE FUNCTION public.platform_expire_trials(p_tenant uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE platform_subscriptions
     SET status = CASE WHEN billing_owner = 'reseller' THEN 'active' ELSE 'read_only' END,
         status_reason = CASE WHEN billing_owner = 'reseller' THEN NULL ELSE 'trial_ended' END,
         status_note = 'The free trial ended', status_changed_by = NULL
   WHERE status = 'trial' AND trial_ends_at <= now()
     AND (p_tenant IS NULL OR id = public.tenant_subscription_id(p_tenant));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- ---------- Starting, leaving and ending ----------

-- Puts an accepted link in force today: ends the support link and the referral, and moves the billing.
CREATE OR REPLACE FUNCTION public.reseller_link_start(p_link uuid, p_user uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l reseller_links;
BEGIN
  UPDATE reseller_links SET status = 'active', told_at = NULL, accepted_by = coalesce(accepted_by, p_user), accepted_at = coalesce(accepted_at, now())
   WHERE id = p_link RETURNING * INTO l;
  -- A reseller that is also its support partner keeps answering its tickets (and earns no share: it pays no BookOne invoice).
  UPDATE support_links SET status = 'ended', ended_by = 'system', end_reason = 'The company is supported by its reseller now.'
   WHERE tenant_id = l.tenant_id AND status = 'active' AND partner_id <> l.partner_id;
  UPDATE support_links SET status = 'withdrawn', ended_by = 'system', end_reason = 'The company is supported by its reseller now.'
   WHERE tenant_id = l.tenant_id AND status = 'scheduled';
  UPDATE referral_attributions SET status = 'ended', ended_at = now(), end_reason = 'moved_to_reseller'
   WHERE tenant_id = l.tenant_id AND status IN ('pending', 'active');
  UPDATE platform_subscriptions
     SET billing_owner = 'reseller', reseller_partner_id = l.partner_id, billing_period = 'month', cancel_at_period_end = false,
         current_period_start = NULL, current_period_end = NULL,
         status = CASE WHEN status = 'trial' AND trial_ends_at > now() THEN 'trial' WHEN status IN ('suspended', 'read_only') AND status_reason IN ('operator', 'abuse') THEN status ELSE 'active' END,
         status_reason = CASE WHEN status IN ('suspended', 'read_only') AND status_reason IN ('operator', 'abuse') THEN status_reason END,
         status_note = 'Billed through a reseller', status_changed_by = l.accepted_by
   WHERE tenant_id = l.tenant_id;
END $$;

-- The company accepts: now when nothing is paid for, otherwise from the day the paid period (or the present reseller's month) ends.
CREATE OR REPLACE FUNCTION public.reseller_link_accept(p_link uuid, p_user uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l reseller_links;
  cur reseller_links;
  today date := public.colombo_today();
  v_from date;
BEGIN
  SELECT * INTO l FROM reseller_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR l.status <> 'proposed' THEN
    RAISE EXCEPTION 'partners: this has already been answered' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE reseller_links SET status = 'withdrawn', ended_by = p_user::text, end_reason = 'Another reseller was chosen.'
   WHERE tenant_id = l.tenant_id AND status = 'scheduled';
  SELECT * INTO cur FROM reseller_links WHERE tenant_id = l.tenant_id AND status = 'active' FOR UPDATE;
  SELECT CASE WHEN cur.id IS NOT NULL THEN coalesce(cur.ends_on, (date_trunc('month', today) + interval '1 month')::date)
              WHEN s.status = 'trial' THEN today ELSE greatest(today, coalesce(s.current_period_end, today)) END
    INTO v_from FROM platform_subscriptions s WHERE s.tenant_id = l.tenant_id;
  IF v_from > today THEN
    UPDATE reseller_links SET status = 'scheduled', starts_on = v_from, accepted_by = p_user, accepted_at = now() WHERE id = l.id;
    UPDATE reseller_links SET ends_on = v_from, ended_by = p_user::text, end_kind = 'left', end_reason = 'The company chose another reseller.', told_at = NULL
     WHERE id = cur.id;
    RETURN 'scheduled';
  END IF;
  PERFORM public.reseller_link_start(l.id, p_user);
  RETURN 'active';
END $$;

-- Ends a link today and moves the company to direct billing. Its next BookOne invoice starts today, or after the grace days
-- when it was not its own choice (the reseller stopped, is overdue, or its partnership ended).
CREATE OR REPLACE FUNCTION public.reseller_link_end(p_link uuid, p_by text, p_kind text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l reseller_links;
  today date := public.colombo_today();
  v_grace integer;
BEGIN
  SELECT reseller_grace_days INTO v_grace FROM platform_billing_settings WHERE id = 1;
  UPDATE reseller_links SET status = 'ended', ended_by = p_by, end_kind = p_kind, end_reason = p_reason, told_at = NULL
   WHERE id = p_link AND status = 'active' RETURNING * INTO l;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'partners: that reseller link has already ended' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE platform_subscriptions
     SET billing_owner = 'direct', reseller_partner_id = NULL,
         current_period_start = CASE WHEN status = 'trial' THEN NULL ELSE today END,
         current_period_end = CASE WHEN status = 'trial' THEN NULL WHEN p_kind = 'left' THEN today ELSE today + v_grace END,
         status_note = 'Billed by BookOne again', status_changed_by = NULL
   WHERE tenant_id = l.tenant_id;
END $$;

-- May this company move to direct billing at once? Its reseller has an invoice overdue by the protection days.
CREATE OR REPLACE FUNCTION public.reseller_days_overdue(p_partner uuid, p_today date DEFAULT public.colombo_today()) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT max(p_today - i.due_date) FROM reseller_invoices i WHERE i.partner_id = p_partner AND i.status = 'open' AND i.due_date < p_today), 0);
END $$;

-- The company leaves, or the reseller stops: from the 1st of next month. A company whose reseller is overdue past the
-- protection days goes today.
CREATE OR REPLACE FUNCTION public.reseller_link_leave(p_link uuid, p_by text, p_reason text) RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l reseller_links;
  v_company boolean;
  v_from date := (date_trunc('month', public.colombo_today()::timestamp) + interval '1 month')::date;
BEGIN
  SELECT * INTO l FROM reseller_links WHERE id = p_link AND status = 'active' FOR UPDATE;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'partners: that reseller link has already ended' USING ERRCODE = 'check_violation';
  END IF;
  v_company := EXISTS (SELECT 1 FROM users u WHERE u.id::text = p_by AND public.access_grant_can_decide(l.tenant_id, u.id, false));
  IF NOT v_company AND NOT public.partner_member_is(l.partner_id, p_by, ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'partners: an owner or admin of the company, or of its reseller, ends this' USING ERRCODE = 'check_violation';
  END IF;
  IF v_company AND public.reseller_days_overdue(l.partner_id) >= (SELECT reseller_direct_after_days FROM platform_billing_settings WHERE id = 1) THEN
    PERFORM public.reseller_link_end(l.id, p_by, 'left', p_reason);
    RETURN public.colombo_today();
  END IF;
  UPDATE reseller_links SET ends_on = v_from, ended_by = p_by, end_kind = CASE WHEN v_company THEN 'left' ELSE 'reseller' END, end_reason = p_reason, told_at = NULL
   WHERE id = l.id;
  RETURN v_from;
END $$;

-- The company changes its mind before the day: its present reseller stays and a planned one is withdrawn. It cannot undo a
-- reseller that stops.
CREATE OR REPLACE FUNCTION public.reseller_link_keep(p_tenant uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.access_grant_can_decide(p_tenant, p_user, false) THEN
    RAISE EXCEPTION 'partners: an owner or admin of the company decides this' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE reseller_links SET status = 'withdrawn', ended_by = p_user::text, end_reason = 'The company changed its mind.'
   WHERE tenant_id = p_tenant AND status = 'scheduled';
  UPDATE reseller_links SET ends_on = NULL, ended_by = NULL, end_kind = NULL, end_reason = NULL, told_at = NULL
   WHERE tenant_id = p_tenant AND status = 'active' AND ends_on IS NOT NULL AND end_kind = 'left';
END $$;

-- ---------- Wholesale invoices, payments and credits ----------

-- One a month for each reseller: a posted sales invoice of the platform billing company, for the month ahead.
CREATE TABLE IF NOT EXISTS public.reseller_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  billing_tenant_id uuid NOT NULL REFERENCES tenants(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  document_number varchar(50) NOT NULL,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  issue_date date NOT NULL,
  due_date date NOT NULL CHECK (due_date >= issue_date),
  subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
  tax_total numeric(14, 2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total numeric(14, 2) NOT NULL CHECK (total = subtotal + tax_total),
  -- Payments less refunds, plus credits.
  settled numeric(14, 2) NOT NULL DEFAULT 0,
  status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'void')),
  void_reason varchar(300),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reseller_invoices_document_uq UNIQUE (document_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reseller_invoices_month_uq ON public.reseller_invoices (partner_id, month) WHERE status <> 'void';

CREATE TABLE IF NOT EXISTS public.reseller_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.reseller_invoices(id),
  link_id uuid NOT NULL REFERENCES public.reseller_links(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  item_id uuid REFERENCES public.platform_subscription_items(id),
  product_code varchar(40) NOT NULL REFERENCES public.platform_products(code),
  price_id uuid NOT NULL REFERENCES public.platform_prices(id),
  covers_from date NOT NULL,
  covers_to date NOT NULL CHECK (covers_to >= covers_from),
  days integer NOT NULL,
  month_days integer NOT NULL,
  unit_price numeric(14, 2) NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  description varchar(300) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS reseller_invoice_lines_invoice_idx ON public.reseller_invoice_lines (invoice_id, sort_order);
CREATE INDEX IF NOT EXISTS reseller_invoice_lines_link_idx ON public.reseller_invoice_lines (link_id, covers_from);

CREATE TABLE IF NOT EXISTS public.reseller_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.reseller_invoices(id),
  kind varchar(12) NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'refund', 'chargeback')),
  method varchar(20) NOT NULL CHECK (method IN ('bank_transfer', 'card', 'cheque', 'cash')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  received_on date NOT NULL,
  reference varchar(120),
  transaction_id uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reseller_payments_invoice_idx ON public.reseller_payments (invoice_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS reseller_payments_transaction_uq ON public.reseller_payments (transaction_id) WHERE transaction_id IS NOT NULL;

-- The unused days of a client that was moved during a month: one sales return per invoice and client.
CREATE TABLE IF NOT EXISTS public.reseller_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.reseller_invoices(id),
  link_id uuid NOT NULL REFERENCES public.reseller_links(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
  tax_total numeric(14, 2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total numeric(14, 2) NOT NULL CHECK (total = subtotal + tax_total),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reseller_credits_document_uq UNIQUE (document_id),
  CONSTRAINT reseller_credits_uq UNIQUE (invoice_id, link_id)
);

-- What was sent or done for an unpaid wholesale invoice: reminder_<days>, direct_open (clients may move at once), moved.
CREATE TABLE IF NOT EXISTS public.reseller_overdue_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.reseller_invoices(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  step varchar(20) NOT NULL,
  days_overdue integer NOT NULL,
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reseller_overdue_events_uq UNIQUE (invoice_id, step)
);

-- ---------- What a reseller owes for a month ----------

-- Every charge not yet invoiced up to the end of p_month: for each client, the licence and each add-on, for each calendar month
-- from the first chargeable day (the link's start, the day after the free trial, the add-on's start). A part month is the
-- monthly wholesale price times the days left over the days in the month, half a cent up.
CREATE OR REPLACE FUNCTION public.reseller_charges(p_partner uuid, p_month date)
RETURNS TABLE (link_id uuid, tenant_id uuid, item_id uuid, product_code varchar, price_id uuid, covers_from date, covers_to date,
               days integer, month_days integer, unit_price numeric, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH client AS (
    SELECT l.id AS link_id, l.tenant_id, s.id AS sub_id, least(l.ended_on, l.ends_on) AS stops,
           s.status AS sub_status,
           -- The day after the trial's last day (a trial that ends at midnight ended the day before).
           greatest(l.started_on, ((s.trial_ends_at - interval '1 second') AT TIME ZONE 'Asia/Colombo')::date + 1) AS starts
      FROM reseller_links l JOIN platform_subscriptions s ON s.tenant_id = l.tenant_id
     WHERE l.partner_id = p_partner AND l.status IN ('active', 'ended') AND l.started_on IS NOT NULL
  ),
  unit AS (
    SELECT c.link_id, c.tenant_id, c.sub_id, c.sub_status, NULL::uuid AS item_id, 'licence'::varchar AS product_code, c.starts, c.stops, NULL::date AS item_end FROM client c
    UNION ALL
    SELECT c.link_id, c.tenant_id, c.sub_id, c.sub_status, i.id, i.product_code, greatest(c.starts, (i.starts_at AT TIME ZONE 'Asia/Colombo')::date), c.stops,
           (i.ends_at AT TIME ZONE 'Asia/Colombo')::date
      FROM client c JOIN platform_subscription_items i ON i.subscription_id = c.sub_id
      JOIN platform_products p ON p.code = i.product_code AND p.kind = 'addon'
  ),
  chunk AS (
    SELECT u.*, m::date AS m, (m + interval '1 month')::date - m::date AS month_days,
           greatest(m::date, u.starts) AS cf, least((m + interval '1 month')::date, coalesce(u.stops, 'infinity'::date)) - 1 AS ct
      FROM unit u CROSS JOIN LATERAL generate_series(date_trunc('month', u.starts::timestamp), date_trunc('month', p_month::timestamp), interval '1 month') AS m
  )
  SELECT k.link_id, k.tenant_id, k.item_id, k.product_code, pr.id, k.cf, k.ct, k.ct - k.cf + 1, k.month_days, pr.amount,
         coreguard.half_up_share(round(pr.amount * 100), k.ct - k.cf + 1, k.month_days) / 100
    FROM chunk k
    LEFT JOIN LATERAL (SELECT x.id, x.amount FROM platform_prices x
                        WHERE x.product_code = k.product_code AND x.audience = 'wholesale' AND x.period = 'month' AND x.effective_from <= k.cf
                        ORDER BY x.effective_from DESC LIMIT 1) pr ON true
   WHERE k.cf <= k.ct AND (k.item_end IS NULL OR k.item_end > k.cf)
     -- Nothing for a month that began while the client was paused, suspended, cancelled or complimentary.
     AND coalesce((SELECT e.to_status FROM platform_subscription_events e
                    WHERE e.subscription_id = k.sub_id AND e.created_at < ((k.cf + 1)::timestamp AT TIME ZONE 'Asia/Colombo')
                    ORDER BY e.created_at DESC, e.seq DESC LIMIT 1), k.sub_status) IN ('trial', 'active', 'past_due')
     AND NOT EXISTS (SELECT 1 FROM reseller_invoice_lines l JOIN reseller_invoices i ON i.id = l.invoice_id AND i.status <> 'void'
                      WHERE l.link_id = k.link_id AND l.product_code = k.product_code AND l.item_id IS NOT DISTINCT FROM k.item_id
                        AND date_trunc('month', l.covers_from::timestamp) = k.m::timestamp)
$$;

-- What is owed back on one invoice for a client that ended during the days it covers: the unused days of each line.
CREATE OR REPLACE FUNCTION public.reseller_credit_due(p_invoice uuid, p_link uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(coreguard.half_up_share(round(l.amount * 100), l.covers_to - greatest(k.ended_on, l.covers_from) + 1, l.days)), 0) / 100
    FROM reseller_invoice_lines l JOIN reseller_links k ON k.id = l.link_id JOIN reseller_invoices i ON i.id = l.invoice_id
   WHERE l.invoice_id = p_invoice AND l.link_id = p_link AND k.ended_on IS NOT NULL AND l.covers_to >= k.ended_on AND i.status <> 'void'
$$;

CREATE OR REPLACE FUNCTION public.reseller_invoice_settled(p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (coalesce((SELECT sum(CASE WHEN kind = 'payment' THEN amount ELSE -amount END) FROM reseller_payments WHERE invoice_id = p_invoice), 0)
        + coalesce((SELECT sum(total) FROM reseller_credits WHERE invoice_id = p_invoice), 0))::numeric(14, 2)
$$;

-- Credits not yet given: one per invoice and moved client.
CREATE OR REPLACE FUNCTION public.reseller_credits_due() RETURNS TABLE (invoice_id uuid, link_id uuid, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.invoice_id, x.link_id, public.reseller_credit_due(x.invoice_id, x.link_id)
    FROM (SELECT DISTINCT l.invoice_id, l.link_id FROM reseller_invoice_lines l JOIN reseller_links k ON k.id = l.link_id
           JOIN reseller_invoices i ON i.id = l.invoice_id
           WHERE k.status = 'ended' AND l.covers_to >= k.ended_on AND i.status <> 'void') x
   WHERE NOT EXISTS (SELECT 1 FROM reseller_credits c WHERE c.invoice_id = x.invoice_id AND c.link_id = x.link_id)
     AND public.reseller_credit_due(x.invoice_id, x.link_id) > 0
$$;

-- Resellers to invoice for the month that began: someone is charged from its first day or earlier. A client that starts
-- later in the month waits for the next invoice (design 11.9).
CREATE OR REPLACE FUNCTION public.reseller_invoices_due(p_today date DEFAULT public.colombo_today()) RETURNS TABLE (partner_id uuid, month date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.partner_id, m.month FROM (SELECT DISTINCT l.partner_id FROM reseller_links l WHERE l.started_on IS NOT NULL) p
   CROSS JOIN (SELECT date_trunc('month', p_today::timestamp)::date AS month) m
   WHERE NOT EXISTS (SELECT 1 FROM reseller_invoices i WHERE i.partner_id = p.partner_id AND i.month = m.month AND i.status <> 'void')
     AND EXISTS (SELECT 1 FROM public.reseller_charges(p.partner_id, m.month) c WHERE c.covers_from <= m.month)
$$;

-- ---------- Guards: invoices, lines, payments, credits, events ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_invoices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'a wholesale invoice is never deleted; void it instead');
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO d FROM business_documents WHERE id = NEW.document_id;
    IF d.tenant_id IS DISTINCT FROM NEW.billing_tenant_id OR d.document_type IS DISTINCT FROM 'sales_invoice' OR d.posted_at IS NULL OR d.voided_at IS NOT NULL
       OR (d.subtotal, d.tax_total, d.total) IS DISTINCT FROM (NEW.subtotal, NEW.tax_total, NEW.total) THEN
      PERFORM coreguard.fail('G26', 'a wholesale invoice names a posted sales invoice of the platform billing company, with its amounts');
    END IF;
    IF NEW.month > date_trunc('month', public.colombo_today()::timestamp)::date THEN
      PERFORM coreguard.fail('G26', 'a wholesale invoice is for a month that has begun');
    END IF;
    IF NEW.settled <> 0 OR NEW.status <> 'open' THEN
      PERFORM coreguard.fail('G26', 'a wholesale invoice starts open and unpaid');
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'settled' - 'status' - 'void_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'settled' - 'status' - 'void_reason') THEN
    PERFORM coreguard.fail('G26', 'a wholesale invoice is never changed once issued');
  END IF;
  IF OLD.status = 'void' THEN
    PERFORM coreguard.fail('G26', 'a void wholesale invoice stays void');
  END IF;
  IF NEW.settled <> public.reseller_invoice_settled(NEW.id) THEN
    PERFORM coreguard.fail('G26', 'what is settled on a wholesale invoice comes from its payments and credits');
  END IF;
  IF NEW.status = 'void' THEN
    IF NEW.settled <> 0 OR coalesce(btrim(NEW.void_reason), '') = '' THEN
      PERFORM coreguard.fail('G26', 'a wholesale invoice is voided with a reason, and only with nothing paid or credited');
    END IF;
  ELSE
    NEW.status := CASE WHEN NEW.settled >= NEW.total THEN 'paid' ELSE 'open' END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_invoices ON public.reseller_invoices;
CREATE TRIGGER cg_g26_reseller_invoices BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_invoices
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_invoices();

-- Each line is exactly a charge the database works out.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_invoice_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  i record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'the lines of a wholesale invoice are never changed or deleted');
  END IF;
  SELECT * INTO i FROM reseller_invoices WHERE id = NEW.invoice_id;
  IF i.created_at < now() THEN
    PERFORM coreguard.fail('G26', 'lines are added to a wholesale invoice only when it is issued');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reseller_charges(i.partner_id, i.month) c
                  WHERE (c.link_id, c.tenant_id, c.product_code, c.price_id, c.covers_from, c.covers_to, c.days, c.month_days, c.unit_price, c.amount)
                      = (NEW.link_id, NEW.tenant_id, NEW.product_code, NEW.price_id, NEW.covers_from, NEW.covers_to, NEW.days, NEW.month_days, NEW.unit_price, NEW.amount)
                    AND c.item_id IS NOT DISTINCT FROM NEW.item_id) THEN
    PERFORM coreguard.fail('G26', 'a wholesale line is a client''s licence or add-on, for days not yet invoiced, at the wholesale price in force');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_invoice_lines ON public.reseller_invoice_lines;
CREATE TRIGGER cg_g26_reseller_invoice_lines BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_invoice_lines();

-- At commit: the lines add up, and nothing owed up to that month is left out.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_invoice_whole() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  IF NEW.subtotal IS DISTINCT FROM (SELECT sum(amount) FROM reseller_invoice_lines WHERE invoice_id = NEW.id) THEN
    PERFORM coreguard.fail('G26', 'the lines of a wholesale invoice add up to its amount before VAT');
  END IF;
  IF EXISTS (SELECT 1 FROM public.reseller_charges(NEW.partner_id, NEW.month)) THEN
    PERFORM coreguard.fail('G26', 'a wholesale invoice has every client and add-on of the reseller for the month');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_invoice_whole ON public.reseller_invoices;
CREATE CONSTRAINT TRIGGER cg_g26_reseller_invoice_whole AFTER INSERT ON public.reseller_invoices
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_invoice_whole();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_payments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  i record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a payment for a wholesale invoice is never changed or deleted; record a refund');
  END IF;
  SELECT * INTO i FROM reseller_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  IF i.status = 'void' THEN
    PERFORM coreguard.fail('G26', 'a void wholesale invoice takes no payment');
  END IF;
  IF NEW.kind = 'payment' THEN
    IF NEW.amount > i.total - public.reseller_invoice_settled(i.id) THEN
      PERFORM coreguard.fail('G26', 'a payment for a wholesale invoice is not more than is due');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM settlement_allocations a JOIN business_documents d ON d.transaction_id = a.invoice_transaction_id
       WHERE d.id = i.document_id AND a.payment_transaction_id = NEW.transaction_id AND a.tenant_id = i.billing_tenant_id
         AND a.allocated_amount = NEW.amount AND a.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G26', 'a payment for a wholesale invoice names its receipt in the billing company, for the same amount');
    END IF;
  ELSIF NEW.amount > (SELECT coalesce(sum(CASE WHEN kind = 'payment' THEN amount ELSE -amount END), 0) FROM reseller_payments WHERE invoice_id = i.id) THEN
    PERFORM coreguard.fail('G26', 'a refund to a reseller is not more than it paid');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_payments ON public.reseller_payments;
CREATE TRIGGER cg_g26_reseller_payments BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_payments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_payments();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_credits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  i record;
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a credit to a reseller is never changed or deleted');
  END IF;
  SELECT * INTO i FROM reseller_invoices WHERE id = NEW.invoice_id FOR UPDATE;
  SELECT * INTO d FROM business_documents WHERE id = NEW.document_id;
  IF NEW.subtotal IS DISTINCT FROM public.reseller_credit_due(NEW.invoice_id, NEW.link_id) THEN
    PERFORM coreguard.fail('G26', 'a credit to a reseller is the unused days of a client that was moved');
  END IF;
  IF d.tenant_id IS DISTINCT FROM i.billing_tenant_id OR d.document_type IS DISTINCT FROM 'sales_return' OR d.posted_at IS NULL
     OR (d.subtotal, d.tax_total, d.total) IS DISTINCT FROM (NEW.subtotal, NEW.tax_total, NEW.total) THEN
    PERFORM coreguard.fail('G26', 'a credit to a reseller names a posted sales return of the billing company, with its amounts');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_credits ON public.reseller_credits;
CREATE TRIGGER cg_g26_reseller_credits BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_credits
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_credits();

CREATE OR REPLACE FUNCTION public.trg_reseller_invoice_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE reseller_invoices SET settled = public.reseller_invoice_settled(id) WHERE id = NEW.invoice_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS reseller_payment_applied ON public.reseller_payments;
CREATE TRIGGER reseller_payment_applied AFTER INSERT ON public.reseller_payments FOR EACH ROW EXECUTE FUNCTION public.trg_reseller_invoice_settle();
DROP TRIGGER IF EXISTS reseller_credit_applied ON public.reseller_credits;
CREATE TRIGGER reseller_credit_applied AFTER INSERT ON public.reseller_credits FOR EACH ROW EXECUTE FUNCTION public.trg_reseller_invoice_settle();

CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_overdue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'told_at') IS DISTINCT FROM (to_jsonb(OLD) - 'told_at') THEN
    PERFORM coreguard.fail('G26', 'the steps taken for an unpaid wholesale invoice are never changed or deleted');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_overdue ON public.reseller_overdue_events;
CREATE TRIGGER cg_g26_reseller_overdue BEFORE UPDATE OR DELETE ON public.reseller_overdue_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_overdue();

-- ---------- The daily run ----------

-- Planned changes on their day, unanswered proposals, partnerships that ended, and unpaid wholesale invoices: a reminder at
-- each reminder day, then the clients may move, then they are moved. The clients' access is never touched.
CREATE OR REPLACE FUNCTION public.reseller_sweep(p_today date DEFAULT public.colombo_today()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  b platform_billing_settings;
  r record;
  v_days integer;
  v_step text;
  n integer := 0;
  k integer;
BEGIN
  SELECT * INTO b FROM platform_billing_settings WHERE id = 1;
  FOR r IN SELECT id, coalesce(ended_by, 'system') AS who, coalesce(end_reason, 'The company left.') AS why, coalesce(end_kind, 'left') AS kind FROM reseller_links WHERE status = 'active' AND ends_on <= p_today LOOP
    PERFORM public.reseller_link_end(r.id, r.who, r.kind, r.why);
    n := n + 1;
  END LOOP;
  FOR r IN SELECT l.id FROM reseller_links l JOIN partner_orgs o ON o.id = l.partner_id
            WHERE l.status = 'active' AND (o.status = 'terminated' OR EXISTS (
              SELECT 1 FROM partner_roles x WHERE x.partner_id = l.partner_id AND x.role = 'reseller' AND x.status = 'terminated')) LOOP
    PERFORM public.reseller_link_end(r.id, 'system', 'partnership', 'The reseller''s partnership with BookOne ended.');
    n := n + 1;
  END LOOP;
  UPDATE reseller_links SET status = 'lapsed', ended_by = 'system', end_reason = 'The partner no longer sells BookOne.'
   WHERE status IN ('proposed', 'scheduled') AND NOT public.is_reseller(partner_id);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE reseller_links SET status = 'lapsed', ended_by = 'system', end_reason = 'Not answered in time.'
   WHERE status = 'proposed' AND created_at <= now() - make_interval(days => (SELECT proposal_days FROM support_settings WHERE id = 1));
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  -- A planned start waits while the company still owes BookOne an invoice.
  FOR r IN SELECT l.id FROM reseller_links l WHERE l.status = 'scheduled' AND l.starts_on <= p_today
              AND NOT EXISTS (SELECT 1 FROM reseller_links o WHERE o.tenant_id = l.tenant_id AND o.status = 'active')
              AND NOT EXISTS (SELECT 1 FROM platform_invoices i WHERE i.tenant_id = l.tenant_id AND i.kind = 'subscription' AND i.status = 'open') LOOP
    PERFORM public.reseller_link_start(r.id);
    n := n + 1;
  END LOOP;
  FOR r IN SELECT * FROM reseller_invoices WHERE status = 'open' AND due_date < p_today ORDER BY due_date, id LOOP
    v_days := p_today - r.due_date;
    FOR v_step IN
      SELECT 'reminder_' || max(d) FROM unnest(b.reminder_days) AS d WHERE d <= v_days HAVING max(d) IS NOT NULL
      UNION ALL SELECT 'direct_open' WHERE v_days >= b.reseller_direct_after_days
      UNION ALL SELECT 'moved' WHERE v_days >= b.reseller_move_after_days LOOP
      INSERT INTO reseller_overdue_events (invoice_id, partner_id, step, days_overdue) VALUES (r.id, r.partner_id, v_step, v_days)
      ON CONFLICT (invoice_id, step) DO NOTHING;
      GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
    END LOOP;
    IF v_days >= b.reseller_move_after_days THEN
      PERFORM public.reseller_link_end(l.id, 'system', 'overdue', 'The reseller has not paid BookOne.') FROM reseller_links l
       WHERE l.partner_id = r.partner_id AND l.status = 'active';
      UPDATE reseller_links SET status = 'lapsed', ended_by = 'system', end_reason = 'The reseller has not paid BookOne.'
       WHERE partner_id = r.partner_id AND status IN ('proposed', 'scheduled');
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Platform data: only the platform login reads and writes it (Control Room, the Hub and the billing job).
ALTER TABLE public.reseller_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_overdue_events ENABLE ROW LEVEL SECURITY;
