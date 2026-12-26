-- Own web addresses (release R3) and card payments (release R4) of brand websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md 5.2, 5.6).
-- Guard G25 continued. Additive and idempotent (runs on every start).

-- The TXT record Cloudflare asks for, shown to staff until the address works.
ALTER TABLE storefront_site_hosts ADD COLUMN IF NOT EXISTS verify_name varchar(255);
ALTER TABLE storefront_site_hosts ADD COLUMN IF NOT EXISTS verify_value varchar(255);

-- The website's own merchant account at a payment gateway. The secret is encrypted by the app and bound to the website.
CREATE TABLE IF NOT EXISTS storefront_gateways (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES storefront_sites(id),
  provider varchar(20) NOT NULL DEFAULT 'payhere',
  merchant_id varchar(40) NOT NULL,
  secret_enc text NOT NULL,
  secret_tail varchar(4) NOT NULL,
  -- True: the gateway's practice service. Its payments are recorded as tests and never reach the books.
  sandbox boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  -- Where the money waits until the gateway pays out (E-commerce, Payouts).
  channel_id uuid NOT NULL REFERENCES settlement_channels(id),
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_gateways_site_uq ON storefront_gateways (site_id);

-- Every signed notice of money taken from a shopper, or taken back by the shopper's bank.
CREATE TABLE IF NOT EXISTS storefront_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES storefront_sites(id),
  order_id uuid NOT NULL REFERENCES commerce_orders(id),
  -- payment | chargeback
  kind varchar(12) NOT NULL DEFAULT 'payment',
  payment_ref varchar(120) NOT NULL,
  amount numeric(18,2) NOT NULL,
  currency varchar(3) NOT NULL,
  sandbox boolean NOT NULL,
  -- booked: the order posted. held: paid, but the order could not post yet. wrong_amount, extra, late: not booked, to be given back
  -- at the gateway. test: practice service. chargeback: to be recorded in Payouts.
  outcome varchar(14),
  received_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES users(id),
  resolved_note varchar(200)
);
CREATE UNIQUE INDEX IF NOT EXISTS storefront_payments_ref_uq ON storefront_payments (site_id, kind, payment_ref);
CREATE INDEX IF NOT EXISTS storefront_payments_order_idx ON storefront_payments (tenant_id, order_id);

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('storefront_gateways', 'storefront_gateways_provider_ck', $c$CHECK (provider = 'payhere')$c$),
    ('storefront_payments', 'storefront_payments_kind_ck', $c$CHECK (kind IN ('payment', 'chargeback'))$c$),
    ('storefront_payments', 'storefront_payments_amount_ck', $c$CHECK (amount > 0)$c$),
    ('storefront_payments', 'storefront_payments_outcome_ck', $c$CHECK (outcome IS NULL OR outcome IN ('booked', 'held', 'wrong_amount', 'extra', 'late', 'test', 'chargeback'))$c$)
  ) AS t(tbl, name, body)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', r.tbl, r.name, r.body);
    END IF;
  END LOOP;
  FOR r IN SELECT unnest(ARRAY['storefront_gateways', 'storefront_payments']) AS tbl LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.tbl AND policyname = r.tbl || '_isolation') THEN
      EXECUTE format($p$CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)$p$, r.tbl || '_isolation', r.tbl);
    END IF;
  END LOOP;
END $$;

-- ---------- Reads across companies (ids only; the caller then works inside that company) ----------

-- Whose website order a gateway's notice names. The notice still has to carry that website's signature.
CREATE OR REPLACE FUNCTION public.storefront_payment_order(p_order uuid)
RETURNS TABLE (tenant_id uuid, site_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT o.tenant_id, s.id
    FROM public.commerce_orders o
    JOIN public.storefront_sites s ON s.connection_id = o.connection_id AND s.tenant_id = o.tenant_id
   WHERE o.id = p_order
   LIMIT 1;
$$;

-- Own addresses due for a look: waiting ones every two minutes on their first day and every hour later, working ones once a day.
CREATE OR REPLACE FUNCTION public.storefront_hosts_due()
RETURNS TABLE (tenant_id uuid, host_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT h.tenant_id, h.id
    FROM public.storefront_site_hosts h
   WHERE h.kind = 'custom' AND h.cloudflare_hostname_id IS NOT NULL AND h.status <> 'removed'
     AND coalesce(h.last_check_at, 'epoch'::timestamptz) < now() - CASE
           WHEN h.status = 'active' THEN interval '1 day'
           WHEN h.created_at > now() - interval '1 day' THEN interval '2 minutes'
           ELSE interval '1 hour' END
   ORDER BY h.last_check_at NULLS FIRST
   LIMIT 20;
$$;

-- ---------- Guard G25 ----------

-- G25 (6): a website's card gateway belongs to its company and to a gateway channel of Payouts, and stays with its website.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_gateway() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G25', 'a website''s card payments are switched off, never deleted');
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.site_id <> OLD.site_id) THEN
    PERFORM coreguard.fail('G25', 'card payments stay with their website');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storefront_sites s WHERE s.id = NEW.site_id AND s.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G25', 'card payments belong to a website of the same company');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM settlement_channels c WHERE c.id = NEW.channel_id AND c.tenant_id = NEW.tenant_id AND c.kind = 'gateway') THEN
    PERFORM coreguard.fail('G25', 'card payments wait in the clearing account of a payment gateway in Payouts');
  END IF;
  RETURN NEW;
END $$;

-- G25 (7): what the gateway signed never changes and is never deleted; it names an order of that website.
CREATE OR REPLACE FUNCTION coreguard.trg_g25_payment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G25', 'a card payment is never deleted');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.tenant_id, NEW.site_id, NEW.order_id, NEW.kind, NEW.payment_ref, NEW.amount, NEW.currency, NEW.sandbox, NEW.received_at)
       IS DISTINCT FROM (OLD.tenant_id, OLD.site_id, OLD.order_id, OLD.kind, OLD.payment_ref, OLD.amount, OLD.currency, OLD.sandbox, OLD.received_at) THEN
      PERFORM coreguard.fail('G25', 'a card payment keeps what the gateway signed');
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM commerce_orders o JOIN storefront_sites s ON s.connection_id = o.connection_id AND s.tenant_id = o.tenant_id
     WHERE o.id = NEW.order_id AND s.id = NEW.site_id AND o.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G25', 'a card payment names an order of its website');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g25_gateway ON public.storefront_gateways;
CREATE TRIGGER cg_g25_gateway BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_gateways
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_gateway();
DROP TRIGGER IF EXISTS cg_g25_payment ON public.storefront_payments;
CREATE TRIGGER cg_g25_payment BEFORE INSERT OR UPDATE OR DELETE ON public.storefront_payments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g25_payment();
