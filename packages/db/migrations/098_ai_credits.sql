-- AI credits (docs/PARTNER_PROGRAMME_DESIGN.md 6.7, 6.13; roadmap item 12, release P0 AI credits).
--
-- 1 AI credit = LKR 1 of usage at BookOne's AI price list: a run's provider cost in LKR times the markup. Every company
-- with full access gets a monthly allowance (a trial gets one allowance for the whole trial); more credits are bought
-- from BookOne only, as packs on a BookOne invoice, and are added when that invoice is paid. A run is charged when it
-- finishes: allowance first, then bought credits, oldest first. The balance never goes below zero except by the last
-- run's own cost, which the next credits cover. Guard G24 part 3 keeps the ledger whole.
-- Idempotent: it runs on every start.

-- ---------- Settings ----------

ALTER TABLE public.platform_ai_settings ADD COLUMN IF NOT EXISTS credit_markup numeric(6, 3) NOT NULL DEFAULT 1.5;
ALTER TABLE public.platform_ai_settings ADD COLUMN IF NOT EXISTS monthly_allowance_credits integer NOT NULL DEFAULT 1000;
ALTER TABLE public.platform_ai_settings ADD COLUMN IF NOT EXISTS trial_allowance_credits integer NOT NULL DEFAULT 300;
ALTER TABLE public.platform_ai_settings ADD COLUMN IF NOT EXISTS purchase_valid_months integer NOT NULL DEFAULT 12;
ALTER TABLE public.platform_ai_settings ADD COLUMN IF NOT EXISTS low_credit_warning integer NOT NULL DEFAULT 100;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_ai_settings_credits_ck') THEN
    ALTER TABLE public.platform_ai_settings ADD CONSTRAINT platform_ai_settings_credits_ck CHECK (
      credit_markup >= 1 AND credit_markup <= 10 AND monthly_allowance_credits >= 0 AND trial_allowance_credits >= 0
      AND purchase_valid_months BETWEEN 1 AND 60 AND low_credit_warning >= 0);
  END IF;
END $$;

-- Where a sold pack is posted in the billing company: a liability ("AI credits not yet used") until the credits are used.
ALTER TABLE public.platform_billing_settings ADD COLUMN IF NOT EXISTS ai_credit_account_code varchar(20) NOT NULL DEFAULT '2420';

-- ---------- The ledger ----------

-- A lot of credits: this month's allowance, a trial's allowance, a bought pack, or an operator's adjustment.
CREATE TABLE IF NOT EXISTS public.ai_credit_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  source varchar(12) NOT NULL CHECK (source IN ('allowance', 'trial', 'purchase', 'adjustment')),
  credits numeric(14, 2) NOT NULL CHECK (credits > 0),
  used numeric(14, 2) NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= credits),
  valid_from timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  -- The allowance's month ('YYYY-MM', Sri Lanka time).
  month varchar(7) CHECK (month IS NULL OR month ~ '^\d{4}-\d{2}$'),
  invoice_id uuid UNIQUE REFERENCES public.platform_invoices(id),
  note varchar(300),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_credit_lots_dates_ck CHECK (expires_at > valid_from),
  CONSTRAINT ai_credit_lots_source_ck CHECK (
    (source = 'allowance') = (month IS NOT NULL)
    AND (source = 'purchase') = (invoice_id IS NOT NULL)
    AND (source <> 'adjustment' OR (note IS NOT NULL AND created_by IS NOT NULL)))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_credit_lots_month_uq ON public.ai_credit_lots (tenant_id, month) WHERE source = 'allowance';
CREATE UNIQUE INDEX IF NOT EXISTS ai_credit_lots_trial_uq ON public.ai_credit_lots (tenant_id) WHERE source = 'trial';
CREATE INDEX IF NOT EXISTS ai_credit_lots_tenant_idx ON public.ai_credit_lots (tenant_id, expires_at);

-- What one finished AI run cost in credits: its LKR cost times the markup then in force.
CREATE TABLE IF NOT EXISTS public.ai_credit_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  run_id uuid NOT NULL UNIQUE REFERENCES ai_runs(id),
  cost_lkr numeric(14, 2) NOT NULL CHECK (cost_lkr >= 0),
  markup numeric(6, 3) NOT NULL CHECK (markup >= 1),
  credits numeric(14, 2) NOT NULL CHECK (credits >= 0),
  -- How much of it lots have paid; the rest is owed and paid by the next credits.
  covered numeric(14, 2) NOT NULL DEFAULT 0 CHECK (covered >= 0 AND covered <= credits),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_credit_usage_tenant_idx ON public.ai_credit_usage (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_credit_usage_owed_idx ON public.ai_credit_usage (tenant_id, created_at) WHERE covered < credits;

-- Which lot paid how much of which usage.
CREATE TABLE IF NOT EXISTS public.ai_credit_draws (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  usage_id uuid NOT NULL REFERENCES public.ai_credit_usage(id),
  lot_id uuid NOT NULL REFERENCES public.ai_credit_lots(id),
  credits numeric(14, 2) NOT NULL CHECK (credits > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_credit_draws_usage_idx ON public.ai_credit_draws (usage_id);
CREATE INDEX IF NOT EXISTS ai_credit_draws_lot_idx ON public.ai_credit_draws (lot_id);

ALTER TABLE public.ai_credit_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_credit_draws ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_credit_lots_read ON public.ai_credit_lots;
CREATE POLICY ai_credit_lots_read ON public.ai_credit_lots FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS ai_credit_usage_read ON public.ai_credit_usage;
CREATE POLICY ai_credit_usage_read ON public.ai_credit_usage FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS ai_credit_draws_read ON public.ai_credit_draws;
CREATE POLICY ai_credit_draws_read ON public.ai_credit_draws FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));

-- ---------- Guard G24 part 3 ----------

-- The credits a paid AI credits invoice bought: each pack's credits times its quantity.
CREATE OR REPLACE FUNCTION public.ai_credit_invoice_credits(p_invoice uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(p.credits * l.quantity), 0)::numeric(14, 2)
    FROM platform_invoice_lines l JOIN platform_products p ON p.code = l.product_code
   WHERE l.invoice_id = p_invoice AND p.kind = 'ai_pack'
$$;

-- A lot is added, never deleted; afterwards only what has been used changes, and only by its draws.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_credit_lots() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  inv record;
  st record;
  v_drawn numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G24', 'AI credits are never deleted; they expire');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.used <> 0 THEN
      PERFORM coreguard.fail('G24', 'AI credits start unused');
    END IF;
    SELECT * INTO st FROM platform_ai_settings WHERE id = 1;
    IF NEW.source = 'allowance' THEN
      IF public.tenant_access_state(NEW.tenant_id) <> 'full' THEN
        PERFORM coreguard.fail('G24', 'only a company with full access gets the monthly AI allowance');
      END IF;
      IF NEW.credits <> st.monthly_allowance_credits THEN
        PERFORM coreguard.fail('G24', format('the monthly AI allowance is %s credits', st.monthly_allowance_credits));
      END IF;
    ELSIF NEW.source = 'trial' THEN
      IF NOT EXISTS (SELECT 1 FROM platform_subscriptions s
                      WHERE s.id = public.tenant_subscription_id(NEW.tenant_id) AND s.status = 'trial') THEN
        PERFORM coreguard.fail('G24', 'the trial AI allowance is for a company on a free trial');
      END IF;
      IF NEW.credits <> st.trial_allowance_credits THEN
        PERFORM coreguard.fail('G24', format('the trial AI allowance is %s credits', st.trial_allowance_credits));
      END IF;
    ELSIF NEW.source = 'purchase' THEN
      SELECT * INTO inv FROM platform_invoices WHERE id = NEW.invoice_id;
      IF inv IS NULL OR inv.kind <> 'ai_credits' OR inv.status <> 'paid' OR inv.tenant_id <> NEW.tenant_id THEN
        PERFORM coreguard.fail('G24', 'bought AI credits come from a paid AI credits invoice of the same company');
      END IF;
      IF NEW.credits <> public.ai_credit_invoice_credits(NEW.invoice_id) THEN
        PERFORM coreguard.fail('G24', format('a paid AI credits invoice adds the credits of its packs (%s)',
          public.ai_credit_invoice_credits(NEW.invoice_id)));
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.source <> OLD.source OR NEW.credits <> OLD.credits
     OR NEW.valid_from <> OLD.valid_from OR NEW.expires_at <> OLD.expires_at OR NEW.month IS DISTINCT FROM OLD.month
     OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    PERFORM coreguard.fail('G24', 'AI credits are never changed; only what has been used of them grows');
  END IF;
  SELECT coalesce(sum(credits), 0) INTO v_drawn FROM ai_credit_draws WHERE lot_id = NEW.id;
  IF NEW.used <> v_drawn THEN
    PERFORM coreguard.fail('G24', format('what has been used of AI credits is the sum of its draws (%s)', v_drawn));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g24_credit_lots ON public.ai_credit_lots;
CREATE TRIGGER cg_g24_credit_lots BEFORE INSERT OR UPDATE OR DELETE ON public.ai_credit_lots
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_credit_lots();

-- A run is charged once, when it has finished, at its cost times the markup in force; afterwards only what lots have
-- covered of it grows, and only by draws.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_credit_usage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  r record;
  v_markup numeric;
  v_drawn numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G24', 'what an AI run cost in credits is never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT tenant_id, status, cost_lkr INTO r FROM ai_runs WHERE id = NEW.run_id;
    IF r IS NULL OR r.tenant_id <> NEW.tenant_id THEN
      PERFORM coreguard.fail('G24', 'AI credits are charged for a run of the same company');
    END IF;
    IF r.status = 'running' THEN
      PERFORM coreguard.fail('G24', 'an AI run is charged when it has finished');
    END IF;
    SELECT credit_markup INTO v_markup FROM platform_ai_settings WHERE id = 1;
    IF NEW.cost_lkr <> r.cost_lkr OR NEW.markup <> v_markup OR NEW.credits <> round(r.cost_lkr * v_markup, 2) THEN
      PERFORM coreguard.fail('G24', format('an AI run costs its LKR cost times the markup (%s × %s = %s credits)',
        r.cost_lkr, v_markup, round(r.cost_lkr * v_markup, 2)));
    END IF;
    IF NEW.covered <> 0 THEN
      PERFORM coreguard.fail('G24', 'an AI run''s credits are covered by draws, after it is charged');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.run_id <> OLD.run_id OR NEW.cost_lkr <> OLD.cost_lkr OR NEW.markup <> OLD.markup
     OR NEW.credits <> OLD.credits OR NEW.created_at <> OLD.created_at THEN
    PERFORM coreguard.fail('G24', 'what an AI run cost in credits is never changed');
  END IF;
  SELECT coalesce(sum(credits), 0) INTO v_drawn FROM ai_credit_draws WHERE usage_id = NEW.id;
  IF NEW.covered <> v_drawn THEN
    PERFORM coreguard.fail('G24', format('what is covered of an AI run''s credits is the sum of its draws (%s)', v_drawn));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g24_credit_usage ON public.ai_credit_usage;
CREATE TRIGGER cg_g24_credit_usage BEFORE INSERT OR UPDATE OR DELETE ON public.ai_credit_usage
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_credit_usage();

-- A draw takes credits from a lot of the same company that is valid now, never more than the lot has left or the usage
-- still owes. Draws are never changed or deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_credit_draws() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l record;
  u record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G24', 'a draw on AI credits is never changed or deleted');
  END IF;
  SELECT * INTO l FROM ai_credit_lots WHERE id = NEW.lot_id FOR UPDATE;
  SELECT * INTO u FROM ai_credit_usage WHERE id = NEW.usage_id FOR UPDATE;
  IF l IS NULL OR u IS NULL OR l.tenant_id <> NEW.tenant_id OR u.tenant_id <> NEW.tenant_id THEN
    PERFORM coreguard.fail('G24', 'a draw takes AI credits of the same company');
  END IF;
  IF NOT (now() >= l.valid_from AND now() < l.expires_at) THEN
    PERFORM coreguard.fail('G24', 'expired AI credits cannot be used');
  END IF;
  IF NEW.credits > l.credits - l.used THEN
    PERFORM coreguard.fail('G24', format('a draw takes at most what is left of the credits (%s)', l.credits - l.used));
  END IF;
  IF NEW.credits > u.credits - u.covered THEN
    PERFORM coreguard.fail('G24', format('a draw covers at most what the run still owes (%s)', u.credits - u.covered));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g24_credit_draws ON public.ai_credit_draws;
CREATE TRIGGER cg_g24_credit_draws BEFORE INSERT OR UPDATE OR DELETE ON public.ai_credit_draws
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_credit_draws();

-- A draw moves what is used of its lot and what is covered of its usage.
CREATE OR REPLACE FUNCTION public.trg_ai_credit_draw_applied() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE ai_credit_lots SET used = used + NEW.credits WHERE id = NEW.lot_id;
  UPDATE ai_credit_usage SET covered = covered + NEW.credits WHERE id = NEW.usage_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ai_credit_draw_applied ON public.ai_credit_draws;
CREATE TRIGGER ai_credit_draw_applied AFTER INSERT ON public.ai_credit_draws
  FOR EACH ROW EXECUTE FUNCTION public.trg_ai_credit_draw_applied();

-- ---------- Charging ----------

-- Draws from a company's valid lots for one usage, allowance first, then the oldest-expiring credits. Returns what it covered.
CREATE OR REPLACE FUNCTION public.ai_credit_cover(p_usage uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u record;
  l record;
  v_owed numeric;
  v_take numeric;
  v_done numeric := 0;
BEGIN
  SELECT * INTO u FROM ai_credit_usage WHERE id = p_usage FOR UPDATE;
  IF u IS NULL THEN RETURN 0; END IF;
  v_owed := u.credits - u.covered;
  FOR l IN
    SELECT * FROM ai_credit_lots
     WHERE tenant_id = u.tenant_id AND used < credits AND valid_from <= now() AND expires_at > now()
     ORDER BY (source IN ('allowance', 'trial')) DESC, expires_at, created_at
     FOR UPDATE
  LOOP
    EXIT WHEN v_owed <= 0;
    v_take := least(v_owed, l.credits - l.used);
    INSERT INTO ai_credit_draws (tenant_id, usage_id, lot_id, credits) VALUES (u.tenant_id, u.id, l.id, v_take);
    v_owed := v_owed - v_take;
    v_done := v_done + v_take;
  END LOOP;
  RETURN v_done;
END $$;

-- Charges a finished run once (a second call does nothing). Returns the credits it cost.
CREATE OR REPLACE FUNCTION public.ai_credit_charge(p_run uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  v_markup numeric;
  v_id uuid;
BEGIN
  SELECT id, tenant_id, status, cost_lkr INTO r FROM ai_runs WHERE id = p_run;
  IF r IS NULL OR r.status = 'running' THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM ai_credit_usage WHERE run_id = p_run) THEN RETURN 0; END IF;
  SELECT credit_markup INTO v_markup FROM platform_ai_settings WHERE id = 1;
  INSERT INTO ai_credit_usage (tenant_id, run_id, cost_lkr, markup, credits)
  VALUES (r.tenant_id, r.id, r.cost_lkr, v_markup, round(r.cost_lkr * v_markup, 2))
  ON CONFLICT (run_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN 0; END IF;
  PERFORM public.ai_credit_cover(v_id);
  RETURN round(r.cost_lkr * v_markup, 2);
END $$;

-- New credits first pay what earlier runs still owe, oldest first.
CREATE OR REPLACE FUNCTION public.trg_ai_credit_lot_added() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  u record;
BEGIN
  FOR u IN SELECT id FROM ai_credit_usage WHERE tenant_id = NEW.tenant_id AND covered < credits ORDER BY created_at LOOP
    PERFORM public.ai_credit_cover(u.id);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ai_credit_lot_added ON public.ai_credit_lots;
CREATE TRIGGER ai_credit_lot_added AFTER INSERT ON public.ai_credit_lots
  FOR EACH ROW EXECUTE FUNCTION public.trg_ai_credit_lot_added();

-- What a company has: allowance left this month, bought credits left, credits owed, and the total it can use.
CREATE OR REPLACE FUNCTION public.ai_credit_balance(p_tenant uuid, p_at timestamptz DEFAULT now())
RETURNS TABLE (allowance_left numeric, purchased_left numeric, owed numeric, available numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  -- Inside a company's context it answers only for that company.
  WITH me AS (
    SELECT p_tenant AS t WHERE coalesce(nullif(current_setting('app.current_tenant_id', true), ''), p_tenant::text) = p_tenant::text
  ), l AS (
    SELECT coalesce(sum(credits - used) FILTER (WHERE source IN ('allowance', 'trial')), 0) AS a,
           coalesce(sum(credits - used) FILTER (WHERE source IN ('purchase', 'adjustment')), 0) AS p
      FROM ai_credit_lots WHERE tenant_id IN (SELECT t FROM me) AND valid_from <= p_at AND expires_at > p_at
  ), o AS (
    SELECT coalesce(sum(credits - covered), 0) AS o FROM ai_credit_usage WHERE tenant_id IN (SELECT t FROM me) AND covered < credits
  )
  SELECT l.a::numeric(14, 2), l.p::numeric(14, 2), o.o::numeric(14, 2), (l.a + l.p - o.o)::numeric(14, 2) FROM l, o
$$;

-- ---------- Allowances ----------

-- Gives a company its allowance when it has none yet: a trial's once, for the whole trial; otherwise this month's, while
-- it has full access. Returns the credits given (0 when none were due).
CREATE OR REPLACE FUNCTION public.ai_credit_grant_allowance(p_tenant uuid, p_at timestamptz DEFAULT now())
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  st record;
  s record;
  v_month text := to_char(p_at AT TIME ZONE 'Asia/Colombo', 'YYYY-MM');
  v_start timestamptz;
  v_end timestamptz;
  v_rows integer;
BEGIN
  SELECT * INTO st FROM platform_ai_settings WHERE id = 1;
  IF st IS NULL OR public.tenant_access_state(p_tenant) <> 'full' THEN RETURN 0; END IF;
  SELECT * INTO s FROM platform_subscriptions WHERE id = public.tenant_subscription_id(p_tenant);
  IF s.status = 'trial' THEN
    IF st.trial_allowance_credits <= 0 OR s.trial_ends_at IS NULL OR s.trial_ends_at <= p_at THEN RETURN 0; END IF;
    INSERT INTO ai_credit_lots (tenant_id, source, credits, valid_from, expires_at)
    VALUES (p_tenant, 'trial', st.trial_allowance_credits, p_at, s.trial_ends_at)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN CASE WHEN v_rows > 0 THEN st.trial_allowance_credits ELSE 0 END;
  END IF;
  IF st.monthly_allowance_credits <= 0 THEN RETURN 0; END IF;
  v_start := (v_month || '-01')::date::timestamp AT TIME ZONE 'Asia/Colombo';
  v_end := ((v_month || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Colombo';
  INSERT INTO ai_credit_lots (tenant_id, source, credits, valid_from, expires_at, month)
  VALUES (p_tenant, 'allowance', st.monthly_allowance_credits, least(v_start, p_at), v_end, v_month)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN CASE WHEN v_rows > 0 THEN st.monthly_allowance_credits ELSE 0 END;
END $$;

-- An operator's goodwill credits (or a correction): with a note, for the purchase validity. Only the platform login (or
-- the owner) may give them; the app login, which serves companies, may not.
CREATE OR REPLACE FUNCTION public.ai_credit_adjust(p_tenant uuid, p_credits numeric, p_note text, p_by uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_months integer;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = session_user AND (r.rolsuper OR r.rolbypassrls))
     AND session_user IS DISTINCT FROM (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = 'public.ai_credit_lots'::regclass) THEN
    RAISE EXCEPTION 'AI credits are given from Control Room only' USING ERRCODE = '42501';
  END IF;
  SELECT purchase_valid_months INTO v_months FROM platform_ai_settings WHERE id = 1;
  INSERT INTO ai_credit_lots (tenant_id, source, credits, expires_at, note, created_by)
  VALUES (p_tenant, 'adjustment', p_credits, now() + make_interval(months => v_months), left(p_note, 300), p_by)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- ---------- BookOne invoices for AI credits ----------

-- An AI credits invoice may go to an extra company on the subscription (credits are bought by the company itself),
-- and its lines are AI packs only; a subscription invoice never carries a pack.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_ai_credit_invoice_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_kind text;
  v_pkind text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT kind INTO v_kind FROM platform_invoices WHERE id = NEW.invoice_id;
  SELECT kind INTO v_pkind FROM platform_products WHERE code = NEW.product_code;
  IF v_kind = 'ai_credits' AND v_pkind <> 'ai_pack' THEN
    PERFORM coreguard.fail('G26', 'an AI credits invoice sells AI credit packs only');
  END IF;
  IF v_kind = 'subscription' AND v_pkind = 'ai_pack' THEN
    PERFORM coreguard.fail('G26', 'AI credits are invoiced on their own, never on a subscription invoice');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_ai_credit_invoice_lines ON public.platform_invoice_lines;
CREATE TRIGGER cg_g26_ai_credit_invoice_lines BEFORE INSERT ON public.platform_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_ai_credit_invoice_lines();

-- 097's invoice guard, with one change: an AI credits invoice may be addressed to an extra company on the subscription.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('coreguard.trg_g26_platform_invoice()'::regprocedure) INTO v_src;
  IF position('tenant_subscription_id(NEW.tenant_id)' IN v_src) = 0 THEN
    v_src := replace(v_src,
      'IF s IS NULL OR s.tenant_id <> NEW.tenant_id THEN',
      'IF s IS NULL OR (s.tenant_id <> NEW.tenant_id AND NOT (NEW.kind = ''ai_credits'' AND public.tenant_subscription_id(NEW.tenant_id) = NEW.subscription_id)) THEN');
    EXECUTE v_src;
  END IF;
END $$;

-- Paying an invoice: 097's rules for a subscription invoice; a paid AI credits invoice adds its credits (valid for the
-- purchase validity) and never reactivates a company whose trial ended.
CREATE OR REPLACE FUNCTION public.trg_platform_invoice_paid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s record;
  v_months integer;
BEGIN
  IF NEW.status <> 'paid' OR OLD.status <> 'open' THEN RETURN NULL; END IF;
  IF NEW.kind = 'ai_credits' THEN
    SELECT purchase_valid_months INTO v_months FROM platform_ai_settings WHERE id = 1;
    INSERT INTO ai_credit_lots (tenant_id, source, credits, expires_at, invoice_id)
    VALUES (NEW.tenant_id, 'purchase', public.ai_credit_invoice_credits(NEW.id), now() + make_interval(months => coalesce(v_months, 12)), NEW.id)
    ON CONFLICT (invoice_id) DO NOTHING;
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM platform_subscriptions WHERE id = NEW.subscription_id;
  IF s.current_period_end IS NULL OR NEW.period_end > s.current_period_end THEN
    UPDATE platform_subscriptions
       SET current_period_start = NEW.period_start, current_period_end = NEW.period_end, billing_period = NEW.billing_period
     WHERE id = s.id;
  END IF;
  IF s.status = 'trial' OR s.status = 'past_due'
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

-- Only subscription invoices are chased: an unpaid AI credits invoice simply adds no credits.
CREATE OR REPLACE FUNCTION public.platform_overdue_invoices(p_subscription uuid, p_today date DEFAULT current_date)
RETURNS integer LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*)::integer FROM platform_invoices i, platform_billing_settings b
   WHERE b.id = 1 AND i.subscription_id = p_subscription AND i.kind = 'subscription' AND i.status = 'open'
     AND i.due_date + b.past_due_after_days <= p_today
$$;
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.platform_run_dunning(date)'::regprocedure) INTO v_src;
  IF position('i.kind = ''subscription'' AND i.status = ''open'' AND i.due_date < p_today' IN v_src) = 0 THEN
    v_src := replace(v_src, 'WHERE i.status = ''open'' AND i.due_date < p_today',
                            'WHERE i.kind = ''subscription'' AND i.status = ''open'' AND i.due_date < p_today');
    EXECUTE v_src;
  END IF;
END $$;
