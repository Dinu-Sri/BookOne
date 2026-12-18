-- P0b: the BookOne licence, its prices and subscriptions (docs/PARTNER_PROGRAMME_DESIGN.md 6.1, 6.5, 6.6, 6.11;
-- CoreGuard G26 parts 1 and 7, CG-R10 revision 2). The access gate (090) now reads a company's subscription too.
-- Invoices, payments and dunning come in P0c. Safe to re-run (every start runs every migration).

-- ---------- Products and prices ----------

CREATE TABLE IF NOT EXISTS public.platform_products (
  code varchar(40) PRIMARY KEY,
  kind varchar(20) NOT NULL CHECK (kind IN ('licence', 'addon', 'ai_pack')),
  name varchar(120) NOT NULL,
  credits integer CHECK (credits IS NULL OR credits > 0),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.platform_products (code, kind, name, credits, sort_order) VALUES
  ('licence', 'licence', 'BookOne licence', NULL, 1),
  ('extra_company', 'addon', 'Extra company', NULL, 2),
  ('extra_website', 'addon', 'Extra brand website', NULL, 3),
  ('ai_pack_small', 'ai_pack', 'AI credits, small pack', 1000, 4),
  ('ai_pack_medium', 'ai_pack', 'AI credits, medium pack', 5500, 5),
  ('ai_pack_large', 'ai_pack', 'AI credits, large pack', 12000, 6)
ON CONFLICT (code) DO NOTHING;

-- A price is a version: never changed, superseded by a newer row from its start date (G26 part 7).
CREATE TABLE IF NOT EXISTS public.platform_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_code varchar(40) NOT NULL REFERENCES public.platform_products(code),
  audience varchar(20) NOT NULL CHECK (audience IN ('public', 'wholesale')),
  period varchar(10) NOT NULL CHECK (period IN ('month', 'year', 'once')),
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  currency char(3) NOT NULL DEFAULT 'LKR',
  vat_rule varchar(20) NOT NULL DEFAULT 'standard' CHECK (vat_rule IN ('standard', 'exempt')),
  effective_from date NOT NULL,
  note varchar(300),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_prices_version_uq UNIQUE (product_code, audience, period, effective_from)
);
CREATE INDEX IF NOT EXISTS platform_prices_lookup_idx ON public.platform_prices (product_code, audience, period, effective_from DESC);

-- ---------- Subscriptions ----------

-- One per customer: its licence company. Extra companies are items on it (platform_subscription_items).
CREATE TABLE IF NOT EXISTS public.platform_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  status varchar(20) NOT NULL,
  billing_period varchar(10) NOT NULL DEFAULT 'month' CHECK (billing_period IN ('month', 'year')),
  billing_owner varchar(20) NOT NULL DEFAULT 'direct',
  reseller_partner_id uuid,
  licence_price_id uuid REFERENCES public.platform_prices(id),
  trial_ends_at timestamptz,
  current_period_start date,
  current_period_end date,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  paused_until date,
  status_reason varchar(30),
  status_note varchar(500),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  status_changed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_subscriptions_tenant_uq UNIQUE (tenant_id)
);
COMMENT ON COLUMN public.platform_subscriptions.status IS
  'trial | active | past_due | read_only | paused | suspended | cancelled | complimentary (PARTNER_PROGRAMME_DESIGN.md 6.1, 6.11)';

CREATE TABLE IF NOT EXISTS public.platform_subscription_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.platform_subscriptions(id),
  product_code varchar(40) NOT NULL REFERENCES public.platform_products(code),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  price_id uuid REFERENCES public.platform_prices(id),
  related_tenant_id uuid REFERENCES tenants(id),
  related_website_id uuid,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_subscription_items_sub_idx ON public.platform_subscription_items (subscription_id);
CREATE INDEX IF NOT EXISTS platform_subscription_items_tenant_idx ON public.platform_subscription_items (related_tenant_id) WHERE related_tenant_id IS NOT NULL;

-- Every change of a subscription's status, oldest first. Written only by the trigger below; never changed.
CREATE TABLE IF NOT EXISTS public.platform_subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigserial NOT NULL,
  subscription_id uuid NOT NULL REFERENCES public.platform_subscriptions(id),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  from_status varchar(20),
  to_status varchar(20) NOT NULL,
  reason varchar(30),
  note varchar(500),
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_subscription_events_sub_idx ON public.platform_subscription_events (subscription_id, created_at, seq);
CREATE INDEX IF NOT EXISTS platform_subscription_events_tenant_idx ON public.platform_subscription_events (tenant_id, created_at);

-- A company reads its own subscription, add-ons and history (Settings → Subscription); only the platform login
-- (Control Room, which bypasses row-level security) changes them. There is no write policy for the app login.
ALTER TABLE public.platform_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_subscription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_subscription_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_subscriptions_read ON public.platform_subscriptions;
CREATE POLICY platform_subscriptions_read ON public.platform_subscriptions FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS platform_subscription_events_read ON public.platform_subscription_events;
CREATE POLICY platform_subscription_events_read ON public.platform_subscription_events FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS platform_subscription_items_read ON public.platform_subscription_items;
CREATE POLICY platform_subscription_items_read ON public.platform_subscription_items FOR SELECT
  USING (related_tenant_id::text = current_setting('app.current_tenant_id', true)
     OR subscription_id IN (SELECT s.id FROM public.platform_subscriptions s
                             WHERE s.tenant_id::text = current_setting('app.current_tenant_id', true)));

-- ---------- The access gate reads the subscription ----------

CREATE OR REPLACE FUNCTION public.platform_subscription_state(p_status text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
           WHEN p_status IN ('read_only', 'paused', 'cancelled') THEN 'read_only'
           WHEN p_status = 'suspended' THEN 'suspended'
           ELSE 'full'
         END;
$$;

-- The subscription that covers a company: its own, or the one it is an open extra company on.
CREATE OR REPLACE FUNCTION public.tenant_subscription_id(p_tenant uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT id FROM (
    SELECT s.id, 1 AS rank FROM public.platform_subscriptions s WHERE s.tenant_id = p_tenant
    UNION ALL
    SELECT i.subscription_id, 2 FROM public.platform_subscription_items i
     WHERE i.related_tenant_id = p_tenant AND i.product_code = 'extra_company'
       AND i.starts_at <= now() AND (i.ends_at IS NULL OR i.ends_at > now())
  ) covering ORDER BY rank LIMIT 1;
$$;

-- The one decision (replaces 090's): the stricter of the company's own status and its subscription.
-- An unknown company is suspended (fail closed); an archived company stays full, as before; a company with no
-- subscription is full (every company has one from 096 on; Control Room lists any without).
CREATE OR REPLACE FUNCTION public.tenant_access_state(p_tenant uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
           WHEN t.id IS NULL THEN 'suspended'
           WHEN t.status = 'archived' THEN 'full'
           WHEN t.status = 'suspended' OR public.platform_subscription_state(s.status) = 'suspended' THEN 'suspended'
           WHEN t.status = 'read_only' OR public.platform_subscription_state(s.status) = 'read_only' THEN 'read_only'
           ELSE 'full'
         END
    FROM (SELECT 1) one
    LEFT JOIN public.tenants t ON t.id = p_tenant
    LEFT JOIN public.platform_subscriptions s ON s.id = public.tenant_subscription_id(p_tenant);
$$;

-- Why a company is in its state, for the banner and the suspended page: the company's own status wins when it is
-- at least as strict as the subscription's.
CREATE OR REPLACE FUNCTION public.tenant_access_detail(p_tenant uuid)
RETURNS TABLE (state text, source text, reason text, note text, subscription_status text, trial_ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH x AS (
    SELECT public.tenant_access_state(p_tenant) AS state, t.status AS company_status, t.access_reason, t.access_note,
           s.status AS sub_status, s.status_reason, s.status_note, s.trial_ends_at
      FROM (SELECT 1) one
      LEFT JOIN public.tenants t ON t.id = p_tenant
      LEFT JOIN public.platform_subscriptions s ON s.id = public.tenant_subscription_id(p_tenant)
  ), y AS (
    SELECT x.*, CASE WHEN x.state = 'full' THEN NULL
                     WHEN x.company_status = x.state THEN 'company'
                     ELSE 'subscription' END AS src
      FROM x
  )
  SELECT y.state, y.src,
         CASE y.src WHEN 'company' THEN y.access_reason WHEN 'subscription' THEN y.status_reason END,
         CASE y.src WHEN 'company' THEN y.access_note WHEN 'subscription' THEN y.status_note END,
         y.sub_status, y.trial_ends_at
    FROM y;
$$;

-- ---------- Guard G26 part 7: prices ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g26_prices() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_kind text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G26', 'a BookOne price is never changed or deleted; add a new price from a later date');
  END IF;
  SELECT kind INTO v_kind FROM public.platform_products WHERE code = NEW.product_code;
  IF v_kind = 'ai_pack' AND NEW.audience <> 'public' THEN
    PERFORM coreguard.fail('G26', 'AI credits are sold only by BookOne, so an AI pack has no wholesale price');
  END IF;
  IF v_kind = 'ai_pack' AND NEW.period <> 'once' THEN
    PERFORM coreguard.fail('G26', 'an AI pack is sold once, not by the month or year');
  END IF;
  IF v_kind IN ('licence', 'addon') AND NEW.period NOT IN ('month', 'year') THEN
    PERFORM coreguard.fail('G26', 'the licence and add-ons are priced by the month or by the year');
  END IF;
  IF NEW.effective_from < current_date AND EXISTS (
       SELECT 1 FROM public.platform_prices p
        WHERE p.product_code = NEW.product_code AND p.audience = NEW.audience AND p.period = NEW.period) THEN
    PERFORM coreguard.fail('G26', 'a new price version starts today or later, never in the past');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_prices ON public.platform_prices;
CREATE TRIGGER cg_g26_prices BEFORE INSERT OR UPDATE OR DELETE ON public.platform_prices
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_prices();

-- ---------- Guard G26 part 1: subscriptions ----------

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
  IF NEW.billing_owner <> 'direct' THEN
    PERFORM coreguard.fail('G26', 'a subscription is billed directly until resellers exist (P3)');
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
DROP TRIGGER IF EXISTS cg_g26_subscription ON public.platform_subscriptions;
CREATE TRIGGER cg_g26_subscription BEFORE INSERT OR UPDATE OR DELETE ON public.platform_subscriptions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_subscription();

-- Every change of status is recorded by the database itself, so the history cannot be skipped.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_subscription_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.platform_subscription_events (subscription_id, tenant_id, from_status, to_status, reason, note, actor_user_id)
    VALUES (NEW.id, NEW.tenant_id, NULL, NEW.status, NEW.status_reason, NEW.status_note, NEW.status_changed_by);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.platform_subscription_events (subscription_id, tenant_id, from_status, to_status, reason, note, actor_user_id)
    VALUES (NEW.id, NEW.tenant_id, OLD.status, NEW.status, NEW.status_reason, NEW.status_note, NEW.status_changed_by);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_subscription_history ON public.platform_subscriptions;
CREATE TRIGGER cg_g26_subscription_history AFTER INSERT OR UPDATE OF status ON public.platform_subscriptions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_subscription_history();

-- The subscription history is never changed or deleted (outside the logged maintenance path).
CREATE OR REPLACE FUNCTION coreguard.trg_g26_subscription_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G26', 'the subscription history of a company is never changed or deleted');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_subscription_events ON public.platform_subscription_events;
CREATE TRIGGER cg_g26_subscription_events BEFORE UPDATE OR DELETE ON public.platform_subscription_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_subscription_events();

-- Add-ons: only add-on products; an extra company names a company that has no subscription of its own and is not
-- already an open extra company; an add-on ends once (never before it started); nothing else changes; never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_subscription_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_kind text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G26', 'an add-on is never deleted; end it instead');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.ends_at IS NOT NULL THEN
      PERFORM coreguard.fail('G26', 'an add-on that has ended is never changed');
    END IF;
    IF (NEW.subscription_id, NEW.product_code, NEW.quantity, NEW.price_id, NEW.related_tenant_id, NEW.related_website_id, NEW.starts_at)
       IS DISTINCT FROM (OLD.subscription_id, OLD.product_code, OLD.quantity, OLD.price_id, OLD.related_tenant_id, OLD.related_website_id, OLD.starts_at) THEN
      PERFORM coreguard.fail('G26', 'only the end of an add-on can be set; to change it, end it and add a new one');
    END IF;
    IF NEW.ends_at IS NOT NULL AND NEW.ends_at < NEW.starts_at THEN
      PERFORM coreguard.fail('G26', 'an add-on never ends before it started');
    END IF;
    RETURN NEW;
  END IF;
  SELECT kind INTO v_kind FROM public.platform_products WHERE code = NEW.product_code;
  IF v_kind IS DISTINCT FROM 'addon' THEN
    PERFORM coreguard.fail('G26', 'only an add-on (extra company, extra website) is added to a subscription; AI credits are bought on their own');
  END IF;
  IF NEW.product_code = 'extra_company' THEN
    IF NEW.related_tenant_id IS NULL OR NEW.quantity <> 1 THEN
      PERFORM coreguard.fail('G26', 'an extra company names its one company');
    END IF;
    IF EXISTS (SELECT 1 FROM public.platform_subscriptions s WHERE s.tenant_id = NEW.related_tenant_id) THEN
      PERFORM coreguard.fail('G26', 'an extra company has no subscription of its own (and is not the licence company)');
    END IF;
    IF EXISTS (SELECT 1 FROM public.platform_subscription_items i
                WHERE i.related_tenant_id = NEW.related_tenant_id AND i.product_code = 'extra_company'
                  AND (i.ends_at IS NULL OR i.ends_at > now())) THEN
      PERFORM coreguard.fail('G26', 'this company is already an extra company on a subscription');
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_subscription_items ON public.platform_subscription_items;
CREATE TRIGGER cg_g26_subscription_items BEFORE INSERT OR UPDATE OR DELETE ON public.platform_subscription_items
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_subscription_items();

-- ---------- Default prices (owner, 2026-12-18; design 6.5, 6.6, 6.7) ----------
-- Inserted after the guard so it checks them too; the first version of each price may start before today.
-- Only when that product, audience and period has no price yet (the guard runs before any conflict check).

INSERT INTO public.platform_prices (product_code, audience, period, amount, effective_from, note)
SELECT v.product_code, v.audience, v.period, v.amount, v.effective_from, v.note
  FROM (VALUES
    ('licence', 'public', 'month', 7500, DATE '2026-12-01', 'Default (design 6.5)'),
    ('licence', 'public', 'year', 75000, DATE '2026-12-01', 'Default (design 6.5)'),
    ('licence', 'wholesale', 'month', 5000, DATE '2026-12-01', 'Default (design 6.5)'),
    ('licence', 'wholesale', 'year', 50000, DATE '2026-12-01', 'Default (design 6.5)'),
    ('extra_company', 'public', 'month', 3750, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_company', 'public', 'year', 37500, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_company', 'wholesale', 'month', 2500, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_company', 'wholesale', 'year', 25000, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_website', 'public', 'month', 2500, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_website', 'public', 'year', 25000, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_website', 'wholesale', 'month', 1650, DATE '2026-12-01', 'Default (design 6.6)'),
    ('extra_website', 'wholesale', 'year', 16500, DATE '2026-12-01', 'Default (design 6.6)'),
    ('ai_pack_small', 'public', 'once', 1000, DATE '2026-12-01', 'Default (design 6.7)'),
    ('ai_pack_medium', 'public', 'once', 5000, DATE '2026-12-01', 'Default (design 6.7)'),
    ('ai_pack_large', 'public', 'once', 10000, DATE '2026-12-01', 'Default (design 6.7)')
  ) AS v(product_code, audience, period, amount, effective_from, note)
 WHERE NOT EXISTS (SELECT 1 FROM public.platform_prices p
                    WHERE p.product_code = v.product_code AND p.audience = v.audience AND p.period = v.period);

-- ---------- Billing settings (Control Room → Billing) ----------

CREATE TABLE IF NOT EXISTS public.platform_billing_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  trial_days integer NOT NULL DEFAULT 14 CHECK (trial_days BETWEEN 1 AND 90),
  vat_rate_bp integer NOT NULL DEFAULT 1800 CHECK (vat_rate_bp BETWEEN 0 AND 5000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.platform_billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------- What the app calls (platform login; security invoker, so the app login cannot use them) ----------

-- A new customer's company starts a free trial of the licence (setting: trial days). Idempotent.
CREATE OR REPLACE FUNCTION public.platform_start_trial(p_tenant uuid, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_days integer;
  v_price uuid;
BEGIN
  SELECT id INTO v_id FROM platform_subscriptions WHERE tenant_id = p_tenant;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  SELECT trial_days INTO v_days FROM platform_billing_settings WHERE id = 1;
  SELECT id INTO v_price FROM platform_prices
   WHERE product_code = 'licence' AND audience = 'public' AND period = 'month' AND effective_from <= current_date
   ORDER BY effective_from DESC LIMIT 1;
  INSERT INTO platform_subscriptions (tenant_id, status, trial_ends_at, licence_price_id, status_note, status_changed_by)
  VALUES (p_tenant, 'trial', now() + make_interval(days => coalesce(v_days, 14)), v_price, 'Free trial', p_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- A customer adds another company: it becomes an extra company on the subscription that covers the company it was
-- made from (design 6.6). With no such subscription, the new company starts its own trial. Returns the subscription.
CREATE OR REPLACE FUNCTION public.platform_attach_extra_company(p_from uuid, p_new uuid, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_sub uuid;
  v_price uuid;
BEGIN
  v_sub := public.tenant_subscription_id(p_from);
  IF v_sub IS NULL THEN RETURN public.platform_start_trial(p_new, p_actor); END IF;
  SELECT id INTO v_price FROM platform_prices
   WHERE product_code = 'extra_company' AND audience = 'public' AND period = 'month' AND effective_from <= current_date
   ORDER BY effective_from DESC LIMIT 1;
  INSERT INTO platform_subscription_items (subscription_id, product_code, related_tenant_id, price_id, created_by)
  VALUES (v_sub, 'extra_company', p_new, v_price, p_actor);
  RETURN v_sub;
END $$;

-- A sole proprietorship becomes a company (entity lifecycle): the new company takes over the subscription, or the
-- extra-company place, of the old one. Returns the subscription, or NULL when the old company had none.
CREATE OR REPLACE FUNCTION public.platform_move_subscription(p_from uuid, p_to uuid, p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_sub uuid;
  v_item uuid;
BEGIN
  SELECT id INTO v_sub FROM platform_subscriptions WHERE tenant_id = p_from;
  IF v_sub IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM platform_subscriptions WHERE tenant_id = p_to) THEN RETURN v_sub; END IF;
    UPDATE platform_subscriptions SET tenant_id = p_to WHERE id = v_sub;
    RETURN v_sub;
  END IF;
  SELECT id, subscription_id INTO v_item, v_sub FROM platform_subscription_items
   WHERE related_tenant_id = p_from AND product_code = 'extra_company' AND (ends_at IS NULL OR ends_at > now())
   LIMIT 1;
  IF v_item IS NULL THEN RETURN NULL; END IF;
  UPDATE platform_subscription_items SET ends_at = greatest(now(), starts_at) WHERE id = v_item;
  INSERT INTO platform_subscription_items (subscription_id, product_code, related_tenant_id, price_id, created_by)
  SELECT subscription_id, product_code, p_to, price_id, p_actor FROM platform_subscription_items WHERE id = v_item;
  RETURN v_sub;
END $$;

-- Trials that have ended become read-only (reason trial_ended), each change written to the history by the database.
-- The billing job runs this every few minutes, and the app runs it for one company when it opens it.
CREATE OR REPLACE FUNCTION public.platform_expire_trials(p_tenant uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE platform_subscriptions
     SET status = 'read_only', status_reason = 'trial_ended', status_note = 'The free trial ended', status_changed_by = NULL
   WHERE status = 'trial' AND trial_ends_at <= now()
     AND (p_tenant IS NULL OR id = public.tenant_subscription_id(p_tenant));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- ---------- Existing companies start complimentary (owner, 2026-12-18) ----------
-- After the guards, so each gets its first history event. Once only: when billing is first installed (no subscription
-- exists yet). A company created later without a subscription stays without one and is listed in Control Room → Billing.

INSERT INTO public.platform_subscriptions (tenant_id, status, status_reason, status_note)
SELECT t.id, 'complimentary', 'existing_customer', 'Free of charge until BookOne tells you otherwise'
  FROM tenants t
 WHERE t.voided_at IS NULL
   AND coalesce(t.status, 'active') <> 'archived'
   AND NOT EXISTS (SELECT 1 FROM public.platform_subscriptions s WHERE s.tenant_id = t.id)
   AND NOT EXISTS (SELECT 1 FROM public.platform_subscriptions)
   AND NOT EXISTS (SELECT 1 FROM public.platform_subscription_items i WHERE i.related_tenant_id = t.id AND i.ends_at IS NULL);
