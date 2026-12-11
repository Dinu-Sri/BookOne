-- Loyalty points at the POS (docs/LOYALTY_POINTS_DESIGN.md, roadmap item 7). A customer earns points on a POS sale and spends them
-- later as money at the till. The part of the sale the points stand for is not revenue yet: it waits in a liability (2430) until
-- the points are spent or expire. Guard G22 keeps the points register as recorded. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS loyalty_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  enabled boolean NOT NULL DEFAULT false,
  -- Earn: floor(base / earn_unit) x points_per_unit whole points.
  earn_unit numeric(18, 2) NOT NULL DEFAULT 100,
  points_per_unit integer NOT NULL DEFAULT 1,
  -- One point pays this much at the till.
  point_value numeric(18, 2) NOT NULL DEFAULT 1.00,
  earn_base varchar(20) NOT NULL DEFAULT 'total_incl_vat',
  earn_on_exempt boolean NOT NULL DEFAULT true,
  earn_on_points_paid boolean NOT NULL DEFAULT false,
  allocation varchar(20) NOT NULL DEFAULT 'face_value',
  breakage_rate_bp integer NOT NULL DEFAULT 0,
  -- NULL: points never expire.
  expiry_months integer DEFAULT 12,
  min_redeem_points integer NOT NULL DEFAULT 0,
  vat_on_points varchar(20) NOT NULL DEFAULT 'full_price',
  liability_account_code varchar(20) NOT NULL DEFAULT '2430',
  deferral_account_code varchar(20) NOT NULL DEFAULT '4070',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT loyalty_settings_values_ck CHECK (earn_unit > 0 AND points_per_unit > 0 AND point_value > 0
    AND breakage_rate_bp BETWEEN 0 AND 9000 AND (expiry_months IS NULL OR expiry_months BETWEEN 1 AND 120) AND min_redeem_points >= 0),
  CONSTRAINT loyalty_settings_choices_ck CHECK (earn_base IN ('total_incl_vat', 'net_excl_vat')
    AND allocation IN ('face_value', 'relative_ssp') AND vat_on_points IN ('full_price', 'cash_only'))
);

-- The points register: one row per earn, spend, return, expiry or correction. Never changed; a correction is an 'adjust' row.
-- Rows with positive points (earn, return_restore, adjust up) are lots that later rows use up oldest first (loyalty_consumptions).
CREATE TABLE IF NOT EXISTS loyalty_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  party_id uuid NOT NULL REFERENCES parties(id),
  kind varchar(20) NOT NULL,
  points integer NOT NULL,
  -- Money the points stand for in 2430: positive into the liability, negative out of it.
  value numeric(18, 2) NOT NULL,
  document_id uuid REFERENCES business_documents(id),
  transaction_id uuid REFERENCES transactions(id),
  entry_date varchar(10) NOT NULL,
  expires_on varchar(10),
  -- Earn rows keep what the rule used, so the check can redo it (CG-A17).
  base_amount numeric(18, 2),
  earn_unit numeric(18, 2),
  points_per_unit integer,
  operation_key varchar(200) NOT NULL,
  reason varchar(300),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loyalty_entries_kind_ck CHECK (kind IN ('earn', 'redeem', 'return_clawback', 'return_restore', 'expire', 'adjust')),
  CONSTRAINT loyalty_entries_dates_ck CHECK (entry_date ~ '^\d{4}-\d{2}-\d{2}$' AND (expires_on IS NULL OR expires_on ~ '^\d{4}-\d{2}-\d{2}$')),
  CONSTRAINT loyalty_entries_reason_ck CHECK (kind <> 'adjust' OR length(trim(coalesce(reason, ''))) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_entries_operation_uq ON loyalty_entries (tenant_id, operation_key);
CREATE INDEX IF NOT EXISTS loyalty_entries_party_idx ON loyalty_entries (tenant_id, party_id, entry_date);
CREATE INDEX IF NOT EXISTS loyalty_entries_document_idx ON loyalty_entries (tenant_id, document_id) WHERE document_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS loyalty_entries_transaction_idx ON loyalty_entries (transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS loyalty_entries_expiry_idx ON loyalty_entries (tenant_id, expires_on) WHERE points > 0;

-- Which lot a spend, take-back or expiry used up, and how much of its value.
CREATE TABLE IF NOT EXISTS loyalty_consumptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  consumer_entry_id uuid NOT NULL REFERENCES loyalty_entries(id),
  lot_entry_id uuid NOT NULL REFERENCES loyalty_entries(id),
  points integer NOT NULL,
  value numeric(18, 2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loyalty_consumptions_amounts_ck CHECK (points > 0 AND value >= 0)
);
CREATE INDEX IF NOT EXISTS loyalty_consumptions_lot_idx ON loyalty_consumptions (lot_entry_id);
CREATE INDEX IF NOT EXISTS loyalty_consumptions_consumer_idx ON loyalty_consumptions (consumer_entry_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['loyalty_settings', 'loyalty_entries', 'loyalty_consumptions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- Guard G22 (1): a points row is never changed or deleted. Kind and sign agree (earn and return_restore add points; redeem,
-- return_clawback and expire take them; adjust either way), points are non-zero and the value has the points' sign. It names
-- this company's customer, document and entry. An earn row records what the rule used.
CREATE OR REPLACE FUNCTION coreguard.trg_g22_entries() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G22', 'loyalty points are kept as recorded; correct them with an adjustment');
  END IF;
  IF NEW.points = 0 THEN PERFORM coreguard.fail('G22', 'a points row moves at least one point'); END IF;
  IF (NEW.kind IN ('earn', 'return_restore') AND NEW.points < 0)
     OR (NEW.kind IN ('redeem', 'return_clawback', 'expire') AND NEW.points > 0) THEN
    PERFORM coreguard.fail('G22', 'points earned or given back are added; points spent, taken back or expired are taken away');
  END IF;
  IF NEW.value <> 0 AND sign(NEW.value) <> sign(NEW.points) THEN
    PERFORM coreguard.fail('G22', 'the value of points moves the same way as the points');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM parties p WHERE p.id = NEW.party_id AND p.tenant_id = NEW.tenant_id
                   AND (p.is_customer = '1' OR p.kind IN ('customer', 'both'))) THEN
    PERFORM coreguard.fail('G22', 'points belong to one of this company''s customers');
  END IF;
  IF (NEW.document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM business_documents d WHERE d.id = NEW.document_id AND d.tenant_id = NEW.tenant_id))
     OR (NEW.transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.id = NEW.transaction_id AND x.tenant_id = NEW.tenant_id)) THEN
    PERFORM coreguard.fail('G22', 'points name only this company''s documents and entries');
  END IF;
  IF NEW.kind = 'earn' AND (NEW.base_amount IS NULL OR NEW.earn_unit IS NULL OR NEW.points_per_unit IS NULL) THEN
    PERFORM coreguard.fail('G22', 'earned points record the amount and rate they were earned on');
  END IF;
  RETURN NEW;
END $$;

-- Guard G22 (2): a consumption is never changed or deleted; it links a row that takes points to an earlier lot of the same
-- customer that adds points; it never uses more of a lot than the lot has left, nor more than the row takes; an expiry uses
-- only lots on or after their expiry date.
CREATE OR REPLACE FUNCTION coreguard.trg_g22_consumptions() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  c record;
  l record;
  used integer;
  taken integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G22', 'loyalty points are kept as recorded; correct them with an adjustment');
  END IF;
  SELECT * INTO c FROM loyalty_entries WHERE id = NEW.consumer_entry_id AND tenant_id = NEW.tenant_id;
  SELECT * INTO l FROM loyalty_entries WHERE id = NEW.lot_entry_id AND tenant_id = NEW.tenant_id;
  IF c.id IS NULL OR l.id IS NULL OR c.party_id <> l.party_id THEN
    PERFORM coreguard.fail('G22', 'points are used from the same customer''s own points');
  END IF;
  IF c.points >= 0 OR l.points <= 0 THEN
    PERFORM coreguard.fail('G22', 'only a row that takes points uses up a row that added them');
  END IF;
  SELECT COALESCE(SUM(points), 0) INTO used FROM loyalty_consumptions WHERE lot_entry_id = NEW.lot_entry_id;
  IF used + NEW.points > l.points THEN
    PERFORM coreguard.fail('G22', 'more points were used than the customer earned there');
  END IF;
  SELECT COALESCE(SUM(points), 0) INTO taken FROM loyalty_consumptions WHERE consumer_entry_id = NEW.consumer_entry_id;
  IF taken + NEW.points > -c.points THEN
    PERFORM coreguard.fail('G22', 'a row uses no more points than it takes');
  END IF;
  IF c.kind = 'expire' AND (l.expires_on IS NULL OR c.entry_date < l.expires_on) THEN
    PERFORM coreguard.fail('G22', 'points expire only on or after their expiry date');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g22_entries ON public.loyalty_entries;
CREATE TRIGGER cg_g22_entries BEFORE INSERT OR UPDATE OR DELETE ON public.loyalty_entries
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g22_entries();
DROP TRIGGER IF EXISTS cg_g22_consumptions ON public.loyalty_consumptions;
CREATE TRIGGER cg_g22_consumptions BEFORE INSERT OR UPDATE OR DELETE ON public.loyalty_consumptions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g22_consumptions();
