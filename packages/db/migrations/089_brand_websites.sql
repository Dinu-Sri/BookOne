-- Brand websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5–6 and 10, roadmap item 11 release R2): a channel can belong
-- to a brand; a BookOne website is a channel of kind bookone_site with its template, pages, delivery rules and addresses; a
-- website order keeps the price quote BookOne made for it. Guard G25 keeps a channel, its location and its website on one
-- brand, an address with its website, and a quote as it was written. Additive and idempotent (runs on every start).

ALTER TABLE commerce_connections ADD COLUMN IF NOT EXISTS brand_id uuid REFERENCES brands(id);
-- The server-side quote of a website order (lines, prices, delivery fee, VAT, total, price list). Written once (G25).
ALTER TABLE commerce_orders ADD COLUMN IF NOT EXISTS quote_json jsonb;

CREATE TABLE IF NOT EXISTS storefront_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id),
  -- The website's channel (kind bookone_site): its location, price list, posting mode, reservations and tax mode.
  connection_id uuid NOT NULL REFERENCES commerce_connections(id),
  -- The subdomain: {site_name}.bookone.lk. Unique across BookOne while the website is not closed.
  site_name varchar(40) NOT NULL,
  display_name varchar(120) NOT NULL,
  template_id varchar(40) NOT NULL DEFAULT 'mobile-shop',
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  pages jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivery_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- draft (preview only) → live → paused → closed (addresses released, kept for history).
  status varchar(20) NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  CONSTRAINT storefront_sites_status_ck CHECK (status IN ('draft', 'live', 'paused', 'closed')),
  CONSTRAINT storefront_sites_name_ck CHECK (site_name ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' AND position('--' IN site_name) = 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_sites_connection_uq ON storefront_sites (connection_id);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_sites_name_uq ON storefront_sites (site_name) WHERE status <> 'closed' AND voided_at IS NULL;
-- One open website per brand (design Q3).
CREATE UNIQUE INDEX IF NOT EXISTS storefront_sites_brand_open_uq ON storefront_sites (brand_id) WHERE status <> 'closed' AND voided_at IS NULL;
CREATE INDEX IF NOT EXISTS storefront_sites_tenant_idx ON storefront_sites (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS storefront_site_hosts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES storefront_sites(id),
  host varchar(253) NOT NULL,
  -- subdomain ({site}.bookone.lk) | custom (the brand's own domain, release R3)
  kind varchar(20) NOT NULL DEFAULT 'subdomain',
  is_primary boolean NOT NULL DEFAULT false,
  -- pending → active | failed; any → removed (kept for history).
  status varchar(20) NOT NULL DEFAULT 'pending',
  cloudflare_hostname_id varchar(80),
  last_check_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_site_hosts_kind_ck CHECK (kind IN ('subdomain', 'custom')),
  CONSTRAINT storefront_site_hosts_status_ck CHECK (status IN ('pending', 'active', 'failed', 'removed')),
  CONSTRAINT storefront_site_hosts_host_ck CHECK (host = lower(host) AND host ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$')
);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_site_hosts_host_uq ON storefront_site_hosts (host) WHERE status <> 'removed';
CREATE UNIQUE INDEX IF NOT EXISTS storefront_site_hosts_primary_uq ON storefront_site_hosts (site_id) WHERE is_primary AND status <> 'removed';
CREATE INDEX IF NOT EXISTS storefront_site_hosts_site_idx ON storefront_site_hosts (tenant_id, site_id);

ALTER TABLE storefront_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE storefront_site_hosts ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'storefront_sites' AND policyname = 'storefront_sites_isolation') THEN
    CREATE POLICY storefront_sites_isolation ON storefront_sites FOR ALL
      USING (tenant_id::text = current_setting('app.current_tenant_id', true))
      WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id', true));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'storefront_site_hosts' AND policyname = 'storefront_site_hosts_isolation') THEN
    CREATE POLICY storefront_site_hosts_isolation ON storefront_site_hosts FOR ALL
      USING (tenant_id::text = current_setting('app.current_tenant_id', true))
      WITH CHECK (tenant_id::text = current_setting('app.current_tenant_id', true));
  END IF;
END $$;

-- ---------- Cross-company reads (the only ones; design 5.3) ----------

-- Which company, website and channel a shop host belongs to: an active address of a live or paused website. Returns only the
-- three ids; every later read runs inside that company (withTenantContext) as the website's channel.
CREATE OR REPLACE FUNCTION public.storefront_resolve_host(p_host text)
RETURNS TABLE (tenant_id uuid, site_id uuid, connection_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.tenant_id, s.id, s.connection_id
    FROM public.storefront_site_hosts h
    JOIN public.storefront_sites s ON s.id = h.site_id AND s.tenant_id = h.tenant_id
   WHERE h.host = lower(btrim(p_host))
     AND h.status = 'active'
     AND s.status IN ('live', 'paused')
     AND s.voided_at IS NULL
   LIMIT 1;
$$;

-- Whether a site name is in use by any company (the New website screen checks as you type). Says nothing about whose.
CREATE OR REPLACE FUNCTION public.storefront_site_name_taken(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.storefront_sites s
     WHERE s.site_name = lower(btrim(p_name)) AND s.status <> 'closed' AND s.voided_at IS NULL
  );
$$;

-- ---------- Guard G25 ----------

-- G25 (1): a channel of a brand uses a location of that brand, and a website's channel keeps its brand and kind.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_connections() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  loc_brand uuid;
  loc_found boolean;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.brand_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM brands b WHERE b.id = NEW.brand_id AND b.tenant_id = NEW.tenant_id AND b.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G25', 'a channel belongs to a brand of the same company');
    END IF;
    IF NEW.location_id IS NOT NULL THEN
      SELECT true, l.brand_id INTO loc_found, loc_brand FROM locations l WHERE l.id = NEW.location_id AND l.tenant_id = NEW.tenant_id;
      IF loc_found IS NULL OR loc_brand IS DISTINCT FROM NEW.brand_id THEN
        PERFORM coreguard.fail('G25', 'a channel of a brand uses a location of that brand');
      END IF;
    END IF;
  END IF;
  -- CG-C02 holds every posted invoice of a channel of a brand to that brand, so the brand is chosen before the first one.
  IF TG_OP = 'UPDATE' AND NEW.brand_id IS DISTINCT FROM OLD.brand_id
     AND EXISTS (SELECT 1 FROM commerce_orders o WHERE o.connection_id = OLD.id AND o.document_id IS NOT NULL) THEN
    PERFORM coreguard.fail('G25', 'a channel''s brand is set before its first posted order');
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id)
     AND EXISTS (SELECT 1 FROM storefront_sites s WHERE s.connection_id = OLD.id AND s.status <> 'closed') THEN
    PERFORM coreguard.fail('G25', 'a website''s channel keeps its brand and kind');
  END IF;
  RETURN NEW;
END $$;

-- G25 (2): a location keeps its brand while a channel of a brand uses it.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_locations() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.brand_id IS DISTINCT FROM OLD.brand_id AND EXISTS (
    SELECT 1 FROM commerce_connections c
     WHERE c.location_id = OLD.id AND c.brand_id IS NOT NULL AND c.disconnected_at IS NULL AND c.brand_id IS DISTINCT FROM NEW.brand_id
  ) THEN
    PERFORM coreguard.fail('G25', 'this location is used by a channel of its brand; move the channel first');
  END IF;
  RETURN NEW;
END $$;

-- G25 (3): a website stands on a BookOne website channel of its company and brand, with a location; it keeps its company,
-- brand and channel; closed is final; it is never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_sites() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ch record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G25', 'a website is kept for history; close it instead');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.connection_id IS DISTINCT FROM OLD.connection_id THEN
      PERFORM coreguard.fail('G25', 'a website keeps its company, brand and channel');
    END IF;
    IF OLD.status = 'closed' AND NEW.status IS DISTINCT FROM 'closed' THEN
      PERFORM coreguard.fail('G25', 'a closed website stays closed; create a new one');
    END IF;
    RETURN NEW;
  END IF;
  SELECT c.tenant_id, c.kind, c.brand_id, c.location_id INTO ch FROM commerce_connections c WHERE c.id = NEW.connection_id;
  IF ch.tenant_id IS DISTINCT FROM NEW.tenant_id OR ch.kind IS DISTINCT FROM 'bookone_site' THEN
    PERFORM coreguard.fail('G25', 'a website stands on a BookOne website channel of the same company');
  END IF;
  IF ch.brand_id IS DISTINCT FROM NEW.brand_id THEN
    PERFORM coreguard.fail('G25', 'a website has the brand of its channel');
  END IF;
  IF ch.location_id IS NULL THEN
    PERFORM coreguard.fail('G25', 'a website''s channel has a location to sell from');
  END IF;
  RETURN NEW;
END $$;

-- G25 (4): an address belongs to a website of its company, keeps its host and website, stays removed once removed, and is
-- never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_hosts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G25', 'a website address is kept for history; remove it instead');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.site_id IS DISTINCT FROM OLD.site_id OR NEW.host IS DISTINCT FROM OLD.host THEN
      PERFORM coreguard.fail('G25', 'a website address keeps its host and website; add a new address instead');
    END IF;
    IF OLD.status = 'removed' AND NEW.status IS DISTINCT FROM 'removed' THEN
      PERFORM coreguard.fail('G25', 'a removed website address stays removed; add it again');
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storefront_sites s WHERE s.id = NEW.site_id AND s.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G25', 'a website address belongs to a website of the same company');
  END IF;
  RETURN NEW;
END $$;

-- G25 (5): an order's price quote is written once.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_order_quote() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF OLD.quote_json IS NOT NULL AND NEW.quote_json IS DISTINCT FROM OLD.quote_json THEN
    PERFORM coreguard.fail('G25', 'an order keeps the price quote it was placed at');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g25_connections ON public.commerce_connections;
CREATE TRIGGER cg_g25_connections BEFORE INSERT OR UPDATE ON public.commerce_connections
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_connections();
DROP TRIGGER IF EXISTS cg_g25_locations ON public.locations;
CREATE TRIGGER cg_g25_locations BEFORE UPDATE OF brand_id ON public.locations
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_locations();
DROP TRIGGER IF EXISTS cg_g25_sites ON public.storefront_sites;
CREATE TRIGGER cg_g25_sites BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_sites
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_sites();
DROP TRIGGER IF EXISTS cg_g25_hosts ON public.storefront_site_hosts;
CREATE TRIGGER cg_g25_hosts BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_site_hosts
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_hosts();
DROP TRIGGER IF EXISTS cg_g25_order_quote ON public.commerce_orders;
CREATE TRIGGER cg_g25_order_quote BEFORE UPDATE OF quote_json ON public.commerce_orders
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_order_quote();
