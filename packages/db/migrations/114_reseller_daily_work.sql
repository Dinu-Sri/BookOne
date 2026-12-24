-- 114: resellers, part 2: the daily work (docs/PARTNER_PROGRAMME_DESIGN.md 6.6, 6.8, 11.5, 11.10; release P3b).
-- A reseller works on its clients from the Partner Hub: it creates a client company, sets the package (modules), adds extra
-- companies and websites, asks for people to be added, and answers tickets first. Its authority is the reseller link the company
-- accepted, never a membership, so it never opens the books. The company approves every person it asks for.
-- Guards G26 part 6 and G27. Platform data. Idempotent: runs on every start.

-- ---------- What the company agreed to ----------

ALTER TABLE public.reseller_links ADD COLUMN IF NOT EXISTS manages boolean NOT NULL DEFAULT false;
ALTER TABLE public.reseller_links ADD COLUMN IF NOT EXISTS manages_by uuid REFERENCES public.users(id);
ALTER TABLE public.reseller_links ADD COLUMN IF NOT EXISTS manages_at timestamptz;
-- The reseller created this company; nobody of the company has joined yet.
ALTER TABLE public.reseller_links ADD COLUMN IF NOT EXISTS created_company boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.reseller_links.manages IS
  'The company agreed that the reseller manages its package, add-ons and people requests (never its books). Links accepted before migration 114 start without it.';

ALTER TABLE public.platform_subscription_items ADD COLUMN IF NOT EXISTS reseller_link_id uuid REFERENCES public.reseller_links(id);

-- A person a reseller asked for: requested -> pending (approved by the company) -> accepted; or revoked.
ALTER TABLE public.tenant_invites ADD COLUMN IF NOT EXISTS partner_link_id uuid REFERENCES public.reseller_links(id);
ALTER TABLE public.tenant_invites ADD COLUMN IF NOT EXISTS requested_by text;
ALTER TABLE public.tenant_invites ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.users(id);
ALTER TABLE public.tenant_invites ADD COLUMN IF NOT EXISTS decided_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_invites_requested_email_uidx
  ON public.tenant_invites (tenant_id, lower(email)) WHERE status = 'requested' AND voided_at IS NULL;

-- Modules a reseller left out of a client's package. A row is closed when the module is on again, whoever turned it on.
CREATE TABLE IF NOT EXISTS public.reseller_modules_off (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES public.reseller_links(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  module varchar(20) NOT NULL CHECK (module IN ('sales', 'purchase', 'inventory', 'pos', 'rental', 'assets', 'ecommerce')),
  off_by text NOT NULL,
  off_at timestamptz NOT NULL DEFAULT now(),
  on_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS reseller_modules_off_open_uq ON public.reseller_modules_off (tenant_id, module) WHERE on_at IS NULL;
CREATE INDEX IF NOT EXISTS reseller_modules_off_link_idx ON public.reseller_modules_off (link_id);

-- What a reseller did for a client, in plain words. Both sides read it; written once, never changed.
CREATE TABLE IF NOT EXISTS public.reseller_client_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES public.reseller_links(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  by_user text NOT NULL,
  what varchar(300) NOT NULL,
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reseller_client_events_link_idx ON public.reseller_client_events (link_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reseller_client_events_untold_idx ON public.reseller_client_events (created_at) WHERE told_at IS NULL;

ALTER TABLE public.reseller_modules_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reseller_client_events ENABLE ROW LEVEL SECURITY;

-- ---------- Who may do what ----------

-- The link in force through which a partner manages a company: its own, or its licence company's (an extra company).
CREATE OR REPLACE FUNCTION public.reseller_client_link(p_partner uuid, p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id FROM reseller_links l JOIN platform_subscriptions s ON s.tenant_id = l.tenant_id
   WHERE l.partner_id = p_partner AND l.status = 'active' AND l.manages AND s.id = public.tenant_subscription_id(p_tenant)
     AND public.is_reseller(l.partner_id)
$$;

-- The same, for a person of the partner who may change things; refuses everyone else.
CREATE OR REPLACE FUNCTION public.reseller_client_link_for(p_partner uuid, p_tenant uuid, p_by text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_link uuid := public.reseller_client_link(p_partner, p_tenant);
BEGIN
  IF v_link IS NULL OR NOT public.partner_member_is(p_partner, p_by, ARRAY['owner', 'admin']) THEN
    PERFORM coreguard.fail('G27', 'a client is managed by an owner or admin of the reseller it agreed to');
  END IF;
  RETURN v_link;
END $$;

-- The companies a partner supports, or manages as their reseller (extra companies too). Counts and lists read it.
CREATE OR REPLACE FUNCTION public.partner_helped_companies(p_partner uuid) RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.tenant_id FROM support_links l WHERE l.partner_id = p_partner AND l.status = 'active'
  UNION
  SELECT l.tenant_id FROM reseller_links l WHERE l.partner_id = p_partner AND l.status = 'active' AND l.manages AND public.is_reseller(p_partner)
  UNION
  SELECT i.related_tenant_id FROM reseller_links l JOIN platform_subscriptions s ON s.tenant_id = l.tenant_id
    JOIN platform_subscription_items i ON i.subscription_id = s.id AND i.product_code = 'extra_company' AND i.starts_at <= now() AND (i.ends_at IS NULL OR i.ends_at > now())
   WHERE l.partner_id = p_partner AND l.status = 'active' AND l.manages AND public.is_reseller(p_partner)
$$;

-- Who answers a company's tickets first: its support partner, else the reseller that manages it.
CREATE OR REPLACE FUNCTION public.first_line_partner(p_tenant uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT partner_id FROM (
    SELECT l.partner_id, 1 AS rank FROM support_links l WHERE l.tenant_id = p_tenant AND l.status = 'active'
    UNION ALL
    SELECT l.partner_id, 2 FROM reseller_links l JOIN platform_subscriptions s ON s.tenant_id = l.tenant_id
     WHERE l.status = 'active' AND l.manages AND s.id = public.tenant_subscription_id(p_tenant) AND public.is_reseller(l.partner_id)
  ) x ORDER BY rank LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.access_grant_purpose_gap(g public.access_grants) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (g.purpose = 'bookone_support') <> (g.partner_id = public.bookone_partner_id()) THEN
    RETURN 'BookOne''s own access, and only that, is for BookOne support';
  END IF;
  -- 114: a reseller manages its client from the Partner Hub; that never opens the books.
  IF g.purpose = 'reseller_admin' THEN
    RETURN 'a reseller manages its client from the Partner Hub, never inside its books';
  END IF;
  IF g.purpose = 'ticket' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.partner_id = g.partner_id
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'ticket access names an open ticket of this company with this partner';
  END IF;
  IF g.purpose = 'support' AND NOT EXISTS (
    SELECT 1 FROM support_links l WHERE l.tenant_id = g.tenant_id AND l.partner_id = g.partner_id AND l.status = 'active') THEN
    RETURN 'support access is for the company''s support partner';
  END IF;
  IF g.purpose = 'bookone_support' AND g.requested_by_kind <> 'system' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.handler = 'bookone'
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'BookOne asks for access from an open ticket it is working on';
  END IF;
  RETURN NULL;
END $$;

-- ---------- The link: what the company agreed to, and companies the reseller creates ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_reseller_manages() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.manages OR NEW.manages_by IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'the company, not the reseller, agrees that it is managed');
    END IF;
    IF NEW.created_company THEN
      IF EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = NEW.tenant_id) THEN
        PERFORM coreguard.fail('G27', 'this company already has people; invite its owner instead');
      END IF;
      IF (SELECT count(*) FROM reseller_links l WHERE l.partner_id = NEW.partner_id AND l.status = 'proposed' AND l.created_company) >= 20 THEN
        PERFORM coreguard.fail('G27', 'twenty new companies wait for their owners; withdraw one, or wait for an answer');
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.created_company IS DISTINCT FROM OLD.created_company THEN
    PERFORM coreguard.fail('G27', 'who created a company never changes');
  END IF;
  -- Accepting the reseller is agreeing to it (the screen and the invitation say so).
  IF OLD.accepted_by IS NULL AND NEW.accepted_by IS NOT NULL THEN
    NEW.manages := true;
    NEW.manages_by := NEW.accepted_by;
    -- A company the reseller created has its free trial from the day its owner joins.
    IF NEW.created_company THEN
      UPDATE platform_subscriptions SET trial_ends_at = now() + make_interval(days => (SELECT trial_days FROM platform_billing_settings WHERE id = 1))
       WHERE tenant_id = NEW.tenant_id AND status = 'trial';
    END IF;
  END IF;
  IF (NEW.manages, NEW.manages_by) IS DISTINCT FROM (OLD.manages, OLD.manages_by) THEN
    IF NOT NEW.manages OR OLD.manages OR NEW.manages_by IS NULL OR NEW.status NOT IN ('scheduled', 'active')
       OR NOT public.access_grant_can_decide(NEW.tenant_id, NEW.manages_by, false) THEN
      PERFORM coreguard.fail('G27', 'an owner or admin of the company agrees once that its reseller manages it; it ends with the link');
    END IF;
    NEW.manages_at := now();
  ELSIF NEW.manages_at IS DISTINCT FROM OLD.manages_at THEN
    PERFORM coreguard.fail('G27', 'when a company agreed never changes');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_reseller_manages ON public.reseller_links;
CREATE TRIGGER cg_g27_reseller_manages BEFORE INSERT OR UPDATE ON public.reseller_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_reseller_manages();

-- Open tickets go to whoever answers first now, or to BookOne.
CREATE OR REPLACE FUNCTION public.reseller_tickets_home(p_partner uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN SELECT t.id, t.tenant_id, public.first_line_partner(t.tenant_id) AS next FROM support_tickets t
            WHERE t.partner_id IS NOT NULL AND t.status <> 'closed' AND (p_partner IS NULL OR t.partner_id = p_partner)
              AND t.partner_id IS DISTINCT FROM public.first_line_partner(t.tenant_id)
              AND NOT EXISTS (SELECT 1 FROM support_links l WHERE l.tenant_id = t.tenant_id AND l.partner_id = t.partner_id AND l.status IN ('active', 'scheduled')) LOOP
    INSERT INTO support_ticket_messages (ticket_id, tenant_id, kind, author_kind, author_name, body)
    VALUES (r.id, r.tenant_id, 'event', 'system', 'BookOne',
            CASE WHEN r.next IS NULL THEN 'The reseller no longer answers for this company. BookOne support has this ticket now.' ELSE 'Someone else answers for this company now, and has this ticket.' END);
    UPDATE support_tickets SET partner_id = r.next, handler = CASE WHEN r.next IS NULL OR handler = 'bookone' THEN 'bookone' ELSE 'partner' END,
           status = CASE WHEN status IN ('escalated', 'waiting_partner') AND r.next IS NULL THEN 'open' ELSE status END
     WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- A link that ends: every module is on again, requests for people lapse, and tickets leave the reseller. A company the reseller
-- created and nobody joined is put away when the link was never accepted.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_reseller_link_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  r record;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NULL; END IF;
  IF NEW.status = 'ended' THEN
    FOR r IN SELECT tenant_id, jsonb_object_agg(module, true) AS back FROM reseller_modules_off WHERE link_id = NEW.id AND on_at IS NULL GROUP BY tenant_id LOOP
      UPDATE tenants SET modules = coalesce(modules, '{}'::jsonb) || r.back, updated_at = now() WHERE id = r.tenant_id;
    END LOOP;
    UPDATE tenant_invites SET status = 'revoked', voided_at = now(), updated_at = now() WHERE partner_link_id = NEW.id AND status = 'requested';
    PERFORM public.reseller_tickets_home(NEW.partner_id);
  ELSIF NEW.created_company AND NEW.status = 'active' THEN
    -- What the reseller left out when it created the company comes back too when the link ends.
    INSERT INTO reseller_modules_off (link_id, tenant_id, module, off_by)
    SELECT NEW.id, NEW.tenant_id, m, NEW.proposed_by FROM unnest(ARRAY['sales', 'purchase', 'inventory', 'pos', 'ecommerce']) m JOIN tenants t ON t.id = NEW.tenant_id
     WHERE t.modules ->> m = 'false' AND public.partner_member_is(NEW.partner_id, NEW.proposed_by, ARRAY['owner', 'admin'])
       AND public.reseller_client_link(NEW.partner_id, NEW.tenant_id) = NEW.id
    ON CONFLICT (tenant_id, module) WHERE on_at IS NULL DO NOTHING;
  ELSIF NEW.created_company AND NEW.status IN ('declined', 'withdrawn', 'lapsed')
        AND NOT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = NEW.tenant_id) THEN
    UPDATE tenant_invites SET status = 'revoked', voided_at = now(), updated_at = now() WHERE partner_link_id = NEW.id AND status = 'pending';
    UPDATE platform_subscriptions SET status = 'cancelled', status_reason = 'cancelled', status_note = 'Its owner never joined' WHERE tenant_id = NEW.tenant_id;
    UPDATE tenants SET status = 'archived', voided_at = now(), updated_at = now() WHERE id = NEW.tenant_id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g27_reseller_link_over ON public.reseller_links;
CREATE TRIGGER cg_g27_reseller_link_over AFTER UPDATE OF status ON public.reseller_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_reseller_link_over();

-- ---------- The package ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_reseller_modules_off() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l reseller_links;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'what a reseller left out of a package is turned on again, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO l FROM reseller_links WHERE id = NEW.link_id;
    IF NEW.on_at IS NOT NULL OR public.reseller_client_link(l.partner_id, NEW.tenant_id) IS DISTINCT FROM NEW.link_id
       OR NOT public.partner_member_is(l.partner_id, NEW.off_by, ARRAY['owner', 'admin']) THEN
      PERFORM coreguard.fail('G27', 'only the reseller a company agreed to leaves a module out of its package');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.on_at IS NOT NULL OR (NEW.id, NEW.link_id, NEW.tenant_id, NEW.module, NEW.off_by, NEW.off_at) IS DISTINCT FROM (OLD.id, OLD.link_id, OLD.tenant_id, OLD.module, OLD.off_by, OLD.off_at) THEN
    PERFORM coreguard.fail('G27', 'the history of a package never changes');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_reseller_modules_off ON public.reseller_modules_off;
CREATE TRIGGER cg_g27_reseller_modules_off BEFORE INSERT OR UPDATE OR DELETE ON public.reseller_modules_off
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_reseller_modules_off();

-- Whoever turns a module on again closes the reseller's row.
CREATE OR REPLACE FUNCTION public.trg_reseller_module_back() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE reseller_modules_off SET on_at = now() WHERE tenant_id = NEW.id AND on_at IS NULL AND coalesce(NEW.modules, '{}'::jsonb) ->> module = 'true';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS reseller_module_back ON public.tenants;
CREATE TRIGGER reseller_module_back AFTER UPDATE OF modules ON public.tenants
  FOR EACH ROW WHEN (NEW.modules IS DISTINCT FROM OLD.modules) EXECUTE FUNCTION public.trg_reseller_module_back();

-- Turns one module of a client on or off. p_base: every module as the app reads it now (a company saved long ago has none stored,
-- and storing only one would switch the others to their defaults).
CREATE OR REPLACE FUNCTION public.reseller_module_set(p_partner uuid, p_tenant uuid, p_by text, p_module text, p_on boolean, p_base jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_link uuid := public.reseller_client_link_for(p_partner, p_tenant, p_by);
  v_now jsonb;
BEGIN
  IF p_module NOT IN ('sales', 'purchase', 'inventory', 'pos', 'rental', 'assets', 'ecommerce') THEN
    PERFORM coreguard.fail('G27', 'this module is not part of a reseller''s package');
  END IF;
  SELECT coalesce(p_base, '{}'::jsonb) || coalesce(modules, '{}'::jsonb) INTO v_now FROM tenants WHERE id = p_tenant AND entity_kind = 'company' FOR UPDATE;
  IF v_now IS NULL THEN
    PERFORM coreguard.fail('G27', 'a package is for a company');
  END IF;
  IF (v_now ->> p_module = 'true') = p_on THEN RETURN; END IF;
  IF NOT p_on THEN
    IF p_module IN ('pos', 'sales') AND EXISTS (SELECT 1 FROM pos_shifts WHERE tenant_id = p_tenant AND status = 'open') THEN
      PERFORM coreguard.fail('G27', 'a cashier has a shift open there; it must be closed first');
    END IF;
    IF p_module IN ('ecommerce', 'inventory', 'sales') AND EXISTS (SELECT 1 FROM storefront_sites WHERE tenant_id = p_tenant AND status = 'live' AND voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'its website is taking orders; the company pauses or closes it first');
    END IF;
    INSERT INTO reseller_modules_off (link_id, tenant_id, module, off_by) VALUES (v_link, p_tenant, p_module, p_by);
  END IF;
  UPDATE tenants SET modules = v_now || jsonb_build_object(p_module, p_on), updated_at = now() WHERE id = p_tenant;
  INSERT INTO reseller_client_events (link_id, tenant_id, by_user, what)
  VALUES (v_link, p_tenant, p_by, CASE WHEN p_on THEN 'Added to the package: ' ELSE 'Left out of the package: ' END || p_module);
END $$;

-- ---------- Add-ons ----------

-- On a subscription a reseller pays for, only that reseller adds: it gets the bill.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_reseller_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_link uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.reseller_link_id IS DISTINCT FROM OLD.reseller_link_id THEN
      PERFORM coreguard.fail('G26', 'who added an add-on never changes');
    END IF;
    RETURN NEW;
  END IF;
  SELECT l.id INTO v_link FROM platform_subscriptions s JOIN reseller_links l ON l.tenant_id = s.tenant_id AND l.status = 'active' WHERE s.id = NEW.subscription_id;
  IF NEW.reseller_link_id IS DISTINCT FROM v_link THEN
    PERFORM coreguard.fail('G26', 'this company is billed through its reseller, so its reseller adds companies and websites');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_reseller_items ON public.platform_subscription_items;
CREATE TRIGGER cg_g26_reseller_items BEFORE INSERT OR UPDATE ON public.platform_subscription_items
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_reseller_items();

-- 096's function; an extra company that changes its form keeps its place on a reseller's bill.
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
  INSERT INTO platform_subscription_items (subscription_id, product_code, related_tenant_id, price_id, created_by, reseller_link_id)
  SELECT i.subscription_id, i.product_code, p_to, i.price_id, p_actor,
         (SELECT l.id FROM platform_subscriptions s JOIN reseller_links l ON l.tenant_id = s.tenant_id AND l.status = 'active' WHERE s.id = i.subscription_id)
    FROM platform_subscription_items i WHERE i.id = v_item;
  RETURN v_sub;
END $$;

-- The reseller adds an extra company (p_new, just created) or an extra website for one of the client's companies.
CREATE OR REPLACE FUNCTION public.reseller_addon_add(p_partner uuid, p_tenant uuid, p_by text, p_product text, p_new uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_link uuid := public.reseller_client_link_for(p_partner, p_tenant, p_by);
  v_id uuid;
BEGIN
  IF p_product NOT IN ('extra_company', 'extra_website') OR (p_product = 'extra_company') <> (p_new IS NOT NULL) THEN
    PERFORM coreguard.fail('G26', 'a reseller adds an extra company or an extra website; AI credits the client buys itself');
  END IF;
  INSERT INTO platform_subscription_items (subscription_id, product_code, related_tenant_id, price_id, reseller_link_id)
  VALUES (public.tenant_subscription_id(p_tenant), p_product, coalesce(p_new, p_tenant),
          (SELECT id FROM platform_prices WHERE product_code = p_product AND audience = 'public' AND period = 'month' AND effective_from <= current_date ORDER BY effective_from DESC LIMIT 1),
          v_link)
  RETURNING id INTO v_id;
  INSERT INTO reseller_client_events (link_id, tenant_id, by_user, what)
  SELECT v_link, t.id, p_by, CASE WHEN p_new IS NULL THEN 'Added an extra website' ELSE 'Added an extra company: ' || t.name END FROM tenants t WHERE t.id = coalesce(p_new, p_tenant);
  RETURN v_id;
END $$;

-- Websites a company may have open: one, and each extra website on its subscription.
CREATE OR REPLACE FUNCTION public.company_website_slots(p_tenant uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 1 + coalesce(sum(i.quantity), 0)::integer FROM platform_subscription_items i
   WHERE i.subscription_id = public.tenant_subscription_id(p_tenant) AND i.product_code = 'extra_website' AND i.related_tenant_id = p_tenant
     AND i.starts_at <= now() AND (i.ends_at IS NULL OR i.ends_at > now())
$$;
CREATE OR REPLACE FUNCTION public.company_open_websites(p_tenant uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*)::integer FROM storefront_sites WHERE tenant_id = p_tenant AND status <> 'closed' AND voided_at IS NULL
$$;

CREATE OR REPLACE FUNCTION public.reseller_addon_end(p_partner uuid, p_item uuid, p_by text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  i platform_subscription_items;
  v_owner uuid;
  v_link uuid;
BEGIN
  SELECT * INTO i FROM platform_subscription_items WHERE id = p_item AND ends_at IS NULL FOR UPDATE;
  SELECT tenant_id INTO v_owner FROM platform_subscriptions WHERE id = i.subscription_id;
  v_link := public.reseller_client_link_for(p_partner, v_owner, p_by);
  IF i.product_code = 'extra_company' AND EXISTS (SELECT 1 FROM tenants WHERE id = i.related_tenant_id AND voided_at IS NULL AND status <> 'archived') THEN
    PERFORM coreguard.fail('G26', 'an extra company is on the bill while it is open; its owner closes it first');
  END IF;
  IF i.product_code = 'extra_website' AND public.company_open_websites(coalesce(i.related_tenant_id, v_owner)) >= public.company_website_slots(coalesce(i.related_tenant_id, v_owner)) THEN
    PERFORM coreguard.fail('G26', 'every website of this company is in use; it closes one first');
  END IF;
  UPDATE platform_subscription_items SET ends_at = greatest(now(), starts_at) WHERE id = i.id;
  INSERT INTO reseller_client_events (link_id, tenant_id, by_user, what)
  VALUES (v_link, coalesce(i.related_tenant_id, v_owner), p_by, CASE i.product_code WHEN 'extra_company' THEN 'Removed the extra company' ELSE 'Removed an extra website' END);
END $$;

-- ---------- People ----------

-- A reseller could let itself into the books by inviting someone, so the company approves every person it asks for, and never one
-- of the reseller's own people or a job that manages the team. The one exception: the first owner of a company it created.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_partner_invites() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l reseller_links;
  v_job text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.partner_link_id, NEW.requested_by) IS DISTINCT FROM (OLD.partner_link_id, OLD.requested_by) THEN
    PERFORM coreguard.fail('G27', 'who asked for a person never changes');
  END IF;
  IF NEW.partner_link_id IS NULL THEN
    IF NEW.status = 'requested' THEN
      PERFORM coreguard.fail('G27', 'only a reseller asks; the company invites its people itself');
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO l FROM reseller_links WHERE id = NEW.partner_link_id;
  IF NEW.status IN ('requested', 'pending') AND EXISTS (
    SELECT 1 FROM partner_members m WHERE m.partner_id = l.partner_id AND m.status = 'active' AND lower(m.email) = lower(NEW.email)) THEN
    PERFORM coreguard.fail('G27', 'a reseller never adds its own people to a client; ask the company for access to its books instead');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT public.partner_member_is(l.partner_id, NEW.requested_by, ARRAY['owner', 'admin']) OR NEW.invited_by IS NOT NULL OR NEW.decided_by IS NOT NULL OR NEW.accepted_at IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'an owner or admin of the reseller asks, and the company decides');
    END IF;
    SELECT coalesce(template_key, slug) INTO v_job FROM tenant_roles WHERE id = NEW.role_id AND tenant_id = NEW.tenant_id AND voided_at IS NULL;
    IF v_job IS NULL THEN
      PERFORM coreguard.fail('G27', 'the job is one of this company''s jobs');
    END IF;
    IF l.created_company AND l.status = 'proposed' AND l.tenant_id = NEW.tenant_id AND NEW.status = 'pending' AND v_job = 'owner'
       AND NOT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = NEW.tenant_id) THEN
      RETURN NEW;
    END IF;
    IF NEW.status <> 'requested' OR public.reseller_client_link(l.partner_id, NEW.tenant_id) IS DISTINCT FROM l.id THEN
      PERFORM coreguard.fail('G27', 'a reseller asks for a person; the company approves');
    END IF;
    IF v_job IN ('owner', 'admin') OR EXISTS (SELECT 1 FROM tenant_role_permissions rp WHERE rp.role_id = NEW.role_id
         AND rp.permission_key = 'team.people.write' AND rp.level = 'write' AND rp.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'the company itself adds owners, admins and anyone who manages its team');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, lower(NEW.email), NEW.role_id) IS DISTINCT FROM (OLD.tenant_id, lower(OLD.email), OLD.role_id) THEN
    PERFORM coreguard.fail('G27', 'the person and job asked for never change');
  END IF;
  IF OLD.status = 'requested' AND NEW.status <> 'requested' THEN
    IF NEW.status = 'pending' THEN
      IF NEW.decided_by IS NULL OR NOT public.access_grant_can_decide(NEW.tenant_id, NEW.decided_by, false) THEN
        PERFORM coreguard.fail('G27', 'an owner or admin of the company approves each person its reseller asks for');
      END IF;
      NEW.decided_at := now();
    ELSIF NEW.status <> 'revoked' THEN
      PERFORM coreguard.fail('G27', 'a person joins only after the company approves');
    END IF;
  ELSIF NEW.status = 'requested' AND OLD.status <> 'requested' OR (NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at) THEN
    PERFORM coreguard.fail('G27', 'an answer about a person never changes');
  ELSIF NEW.status = 'accepted' AND OLD.status NOT IN ('pending', 'accepted') THEN
    PERFORM coreguard.fail('G27', 'a person joins with an open invitation');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_partner_invites ON public.tenant_invites;
CREATE TRIGGER cg_g27_partner_invites BEFORE INSERT OR UPDATE ON public.tenant_invites
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_partner_invites();

-- The history of what a reseller did: only the time it was told may be set.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_reseller_client_events() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'told_at') IS DISTINCT FROM (to_jsonb(OLD) - 'told_at') THEN
    PERFORM coreguard.fail('G27', 'what a reseller did for a client is never changed or deleted');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_reseller_client_events ON public.reseller_client_events;
CREATE TRIGGER cg_g27_reseller_client_events BEFORE UPDATE OR DELETE ON public.reseller_client_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_reseller_client_events();

-- ---------- Tickets: 107's guard, with a reseller's client answered by its reseller first ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_tickets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s support_settings;
  linked uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'a ticket is closed, never deleted');
  END IF;
  SELECT * INTO s FROM support_settings WHERE id = 1;
  linked := public.first_line_partner(NEW.tenant_id);

  IF TG_OP = 'INSERT' THEN
    IF NEW.raised_by_kind = 'company' AND NOT EXISTS (
      SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = NEW.tenant_id AND m.user_id::text = NEW.raised_by
         AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'a ticket is raised by one of the company''s own people');
    END IF;
    IF NEW.raised_by_kind = 'partner' AND (linked IS NULL OR NEW.category = 'partner'
       OR NOT public.partner_member_is(linked, NEW.raised_by, ARRAY['owner', 'admin', 'agent'])) THEN
      PERFORM coreguard.fail('G27', 'a partner raises tickets only for a company it supports or bills');
    END IF;
    IF NEW.status <> 'new' OR NEW.first_responded_at IS NOT NULL OR NEW.escalated_at IS NOT NULL OR NEW.resolved_at IS NOT NULL
       OR NEW.closed_at IS NOT NULL OR NEW.csat_score IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'a ticket starts new');
    END IF;
    -- Routing (design 10.4): the company's support partner; complaints about the partner go to
    -- BookOne only, and so does billing, unless the partner is the reseller that bills the company.
    NEW.partner_id := CASE WHEN NEW.category = 'partner' OR (NEW.category = 'billing' AND public.reseller_client_link(linked, NEW.tenant_id) IS NULL) THEN NULL ELSE linked END;
    NEW.handler := CASE WHEN NEW.partner_id IS NULL THEN 'bookone' ELSE 'partner' END;
    NEW.created_at := now();
    NEW.updated_at := now();
    -- A partner's own ticket needs no first answer from itself.
    NEW.first_due := CASE WHEN NEW.raised_by_kind = 'partner' AND NEW.handler = 'partner' THEN NULL
                          ELSE public.support_business_add(now(), (s.targets -> NEW.priority ->> 'first')::integer) END;
    NEW.fix_due := public.support_business_add(now(), (s.targets -> NEW.priority ->> 'fix')::integer);
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.number, NEW.tenant_id, NEW.raised_by_kind, NEW.raised_by, NEW.category, NEW.priority, NEW.subject, NEW.description,
      NEW.recording_url, NEW.page, NEW.browser, NEW.app_version, NEW.first_due, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.number, OLD.tenant_id, OLD.raised_by_kind, OLD.raised_by, OLD.category, OLD.priority, OLD.subject, OLD.description,
      OLD.recording_url, OLD.page, OLD.browser, OLD.app_version, OLD.first_due, OLD.created_at) THEN
    PERFORM coreguard.fail('G27', 'what a ticket says when it is raised never changes; add a message');
  END IF;
  IF OLD.first_responded_at IS NOT NULL AND (NEW.first_responded_at, NEW.first_response_partner_id)
     IS DISTINCT FROM (OLD.first_responded_at, OLD.first_response_partner_id) THEN
    PERFORM coreguard.fail('G27', 'the first answer to a ticket never changes');
  END IF;
  IF OLD.csat_score IS NOT NULL AND (NEW.csat_score, NEW.csat_comment, NEW.csat_by, NEW.csat_at)
     IS DISTINCT FROM (OLD.csat_score, OLD.csat_comment, OLD.csat_by, OLD.csat_at) THEN
    PERFORM coreguard.fail('G27', 'a rating is given once and never changes');
  END IF;
  IF OLD.csat_score IS NULL AND NEW.csat_score IS NOT NULL THEN
    IF OLD.status NOT IN ('resolved', 'closed') OR NEW.csat_by IS NULL OR NOT public.support_ticket_company_can(NEW.id, NEW.csat_by::text) THEN
      PERFORM coreguard.fail('G27', 'help is rated once it is resolved, by the person who asked or an owner or admin');
    END IF;
    NEW.csat_at := now();
  END IF;

  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id AND NEW.partner_id IS NOT NULL AND NEW.partner_id IS DISTINCT FROM linked AND NOT EXISTS (
    SELECT 1 FROM support_links l WHERE l.tenant_id = NEW.tenant_id AND l.partner_id = NEW.partner_id AND l.status IN ('active', 'scheduled')) THEN
    PERFORM coreguard.fail('G27', 'a ticket goes only to the company''s own support partner');
  END IF;
  IF OLD.status = 'closed' AND NEW.partner_id IS NOT NULL AND NEW.partner_id IS DISTINCT FROM linked AND NEW.status = 'open' THEN
    NEW.partner_id := linked; -- reopened after the partner changed
    NEW.handler := CASE WHEN linked IS NULL THEN 'bookone' ELSE NEW.handler END;
  END IF;

  IF NEW.status <> OLD.status THEN
    IF NOT (CASE OLD.status
      WHEN 'new' THEN NEW.status IN ('open', 'waiting_customer', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'open' THEN NEW.status IN ('waiting_customer', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'waiting_customer' THEN NEW.status IN ('open', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'waiting_partner' THEN NEW.status IN ('open', 'waiting_customer', 'escalated', 'resolved')
      WHEN 'escalated' THEN NEW.status IN ('open', 'waiting_customer', 'waiting_partner', 'resolved')
      WHEN 'resolved' THEN NEW.status IN ('open', 'closed')
      WHEN 'closed' THEN NEW.status = 'open'
      ELSE false END) THEN
      PERFORM coreguard.fail('G27', format('a ticket does not move from %s to %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status = 'waiting_partner' AND (NEW.handler <> 'bookone' OR NEW.partner_id IS NULL) THEN
      PERFORM coreguard.fail('G27', 'only BookOne waits for the partner');
    END IF;
    IF NEW.status = 'resolved' THEN NEW.resolved_at := now(); END IF;
    IF NEW.status = 'closed' THEN NEW.closed_at := now(); END IF;
    IF OLD.status IN ('resolved', 'closed') AND NEW.status = 'open' THEN
      IF OLD.resolved_at < now() - make_interval(days => s.reopen_days) THEN
        PERFORM coreguard.fail('G27', format('a ticket is reopened within %s days; after that, raise a new one', s.reopen_days));
      END IF;
      NEW.resolved_at := NULL;
      NEW.closed_at := NULL;
      NEW.fix_due := public.support_business_add(now(), (s.targets -> NEW.priority ->> 'fix')::integer);
    END IF;
  END IF;
  -- Handing over: the partner passes it to BookOne with a summary; BookOne may hand it back to a live support partner.
  IF NEW.status = 'escalated' AND (NEW.handler <> 'bookone' OR NEW.partner_id IS NULL OR NEW.escalated_at IS NULL
     OR coalesce(NEW.escalated_by, '') = '' OR length(btrim(coalesce(NEW.escalation_summary, ''))) < 10) THEN
    PERFORM coreguard.fail('G27', 'a ticket goes to BookOne with a summary of what the partner tried');
  END IF;
  IF OLD.handler = 'partner' AND NEW.handler = 'bookone' AND NEW.partner_id IS NOT NULL AND NEW.status <> 'escalated' THEN
    PERFORM coreguard.fail('G27', 'a ticket goes to BookOne by escalating it');
  END IF;
  IF OLD.handler = 'bookone' AND NEW.handler = 'partner' AND (NEW.partner_id IS NULL OR NEW.status <> 'open') THEN
    PERFORM coreguard.fail('G27', 'BookOne hands a ticket back only to the company''s support partner');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
