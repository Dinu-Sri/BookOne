-- Fixed assets, phase B (docs/ASSETS_MODULE_DESIGN.md sections 3, 8, 9, 11 and 12): where an asset is and who has it.
-- Departments and areas, brand/area/custodian on each asset, QR codes, the append-only history (asset_events), signed
-- acceptances, and photos and files. Guard G18 keeps places in the company, brand and location in agreement, and the history.
-- Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS asset_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name varchar(80) NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_departments_name_uq ON asset_departments (tenant_id, lower(name));

CREATE TABLE IF NOT EXISTS asset_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  location_id uuid NOT NULL REFERENCES locations(id),
  name varchar(80) NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_areas_name_uq ON asset_areas (location_id, lower(name));

ALTER TABLE assets ADD COLUMN IF NOT EXISTS brand_id uuid REFERENCES brands(id);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS area_id uuid REFERENCES asset_areas(id);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS custodian_party_id uuid REFERENCES parties(id);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS custodian_department_id uuid REFERENCES asset_departments(id);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS assigned_on varchar(10);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_location_fk') THEN
    ALTER TABLE assets ADD CONSTRAINT assets_location_fk FOREIGN KEY (location_id) REFERENCES locations(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_custodian_ck') THEN
    ALTER TABLE assets ADD CONSTRAINT assets_custodian_ck CHECK (custodian_party_id IS NULL OR custodian_department_id IS NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_area_ck') THEN
    ALTER TABLE assets ADD CONSTRAINT assets_area_ck CHECK (area_id IS NULL OR location_id IS NOT NULL);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS assets_location_idx ON assets (tenant_id, location_id);

-- The QR label's code: random, not the database id. A re-tag retires the old code, which still finds the asset.
CREATE TABLE IF NOT EXISTS asset_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  code varchar(24) NOT NULL DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  CONSTRAINT asset_codes_code_ck CHECK (code ~ '^[0-9a-z]{12,24}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_codes_code_uq ON asset_codes (code);
CREATE UNIQUE INDEX IF NOT EXISTS asset_codes_live_uq ON asset_codes (asset_id) WHERE retired_at IS NULL;

-- A request to the custodian to accept assigned items with a signature, on their phone (owner decision 2026-12-10).
CREATE TABLE IF NOT EXISTS asset_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  token varchar(64) NOT NULL,
  party_id uuid REFERENCES parties(id),
  department_id uuid REFERENCES asset_departments(id),
  requested_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  signer_name varchar(120),
  signature_key varchar(500),
  CONSTRAINT asset_acceptances_who_ck CHECK ((party_id IS NULL) <> (department_id IS NULL)),
  CONSTRAINT asset_acceptances_signed_ck CHECK ((accepted_at IS NULL) = (signer_name IS NULL) AND (accepted_at IS NULL) = (signature_key IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_acceptances_token_uq ON asset_acceptances (token);

-- Every event of an asset, append only (design section 9). A move between brands names its brand transfer entry.
CREATE TABLE IF NOT EXISTS asset_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind varchar(12) NOT NULL,
  happened_on varchar(10) NOT NULL,
  from_brand_id uuid REFERENCES brands(id),
  to_brand_id uuid REFERENCES brands(id),
  from_location_id uuid REFERENCES locations(id),
  to_location_id uuid REFERENCES locations(id),
  from_area_id uuid REFERENCES asset_areas(id),
  to_area_id uuid REFERENCES asset_areas(id),
  from_party_id uuid REFERENCES parties(id),
  to_party_id uuid REFERENCES parties(id),
  from_department_id uuid REFERENCES asset_departments(id),
  to_department_id uuid REFERENCES asset_departments(id),
  transaction_id uuid REFERENCES transactions(id),
  cost_moved numeric(18,2),
  accumulated_moved numeric(18,2),
  acceptance_id uuid REFERENCES asset_acceptances(id),
  file_id uuid,
  note varchar(500),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_events_kind_ck CHECK (kind IN ('moved', 'assigned', 'returned', 'accepted', 'retagged', 'photo', 'file', 'note')),
  CONSTRAINT asset_events_date_ck CHECK (happened_on ~ '^\d{4}-\d{2}-\d{2}$'),
  CONSTRAINT asset_events_transfer_ck CHECK (
    CASE WHEN kind = 'moved' AND from_brand_id IS DISTINCT FROM to_brand_id
      THEN transaction_id IS NOT NULL AND cost_moved > 0 AND accumulated_moved >= 0 AND accumulated_moved <= cost_moved
      ELSE transaction_id IS NULL AND cost_moved IS NULL AND accumulated_moved IS NULL END
  )
);
CREATE INDEX IF NOT EXISTS asset_events_asset_idx ON asset_events (asset_id, created_at);
CREATE INDEX IF NOT EXISTS asset_events_acceptance_idx ON asset_events (acceptance_id);

-- Photos and documents of an asset (R2 or the local fallback, as product images are stored).
CREATE TABLE IF NOT EXISTS asset_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind varchar(10) NOT NULL,
  storage_key varchar(500) NOT NULL,
  file_name varchar(200) NOT NULL,
  content_type varchar(100) NOT NULL,
  size_bytes integer NOT NULL,
  note varchar(300),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by uuid REFERENCES users(id),
  CONSTRAINT asset_files_ck CHECK (kind IN ('photo', 'document') AND size_bytes > 0)
);
CREATE INDEX IF NOT EXISTS asset_files_asset_idx ON asset_files (asset_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_departments', 'asset_areas', 'asset_codes', 'asset_acceptances', 'asset_events', 'asset_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- Every asset has a live code; new assets get one when they are added.
CREATE OR REPLACE FUNCTION public.asset_new_code() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO asset_codes(tenant_id, asset_id) VALUES (NEW.tenant_id, NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS asset_new_code ON public.assets;
CREATE TRIGGER asset_new_code AFTER INSERT ON public.assets FOR EACH ROW EXECUTE FUNCTION public.asset_new_code();
INSERT INTO asset_codes(tenant_id, asset_id)
  SELECT a.tenant_id, a.id FROM assets a WHERE NOT EXISTS (SELECT 1 FROM asset_codes c WHERE c.asset_id = a.id AND c.retired_at IS NULL);

-- An asset already in the register takes the brand its cost was posted under (the debit on the cost account of its entry).
UPDATE assets a SET brand_id = src.brand_id
  FROM (
    SELECT x.id, min(jl.brand_id::text)::uuid AS brand_id
      FROM assets x
      JOIN asset_categories c ON c.id = x.category_id
      JOIN journal_entries je ON je.transaction_id = x.source_transaction_id
      JOIN journal_lines jl ON jl.journal_entry_id = je.id AND jl.account_id = c.cost_account_id AND jl.side = 'debit'
     WHERE x.brand_id IS NULL AND x.location_id IS NULL AND jl.brand_id IS NOT NULL
     GROUP BY x.id
  ) src
 WHERE a.id = src.id AND a.brand_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM asset_events e WHERE e.asset_id = a.id);

-- Guard G18 (1): an asset's brand, location, area and custodian are its company's; the area is in its location; a location
-- with a brand gives the asset that brand (design section 3; check CG-F08 finds the same in existing data).
CREATE OR REPLACE FUNCTION coreguard.trg_g18_asset_places() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE loc_brand uuid;
DECLARE loc_found boolean;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.brand_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM brands WHERE id = NEW.brand_id AND tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G18', 'the brand is not in this company');
  END IF;
  IF NEW.custodian_party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.custodian_party_id AND tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G18', 'the custodian is not in this company');
  END IF;
  IF NEW.custodian_department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_departments WHERE id = NEW.custodian_department_id AND tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G18', 'the department is not in this company');
  END IF;
  IF NEW.location_id IS NOT NULL THEN
    SELECT true, brand_id INTO loc_found, loc_brand FROM locations WHERE id = NEW.location_id AND tenant_id = NEW.tenant_id;
    IF loc_found IS NULL THEN PERFORM coreguard.fail('G18', 'the location is not in this company'); END IF;
    IF loc_brand IS NOT NULL AND NEW.brand_id IS DISTINCT FROM loc_brand THEN
      PERFORM coreguard.fail('G18', 'an asset at a location of a brand belongs to that brand');
    END IF;
  END IF;
  IF NEW.area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_areas WHERE id = NEW.area_id AND tenant_id = NEW.tenant_id AND location_id = NEW.location_id) THEN
    PERFORM coreguard.fail('G18', 'the area is not in the asset''s location');
  END IF;
  RETURN NEW;
END $$;

-- Guard G18 (2): the history is append only and names only the company's places and people. When an asset added by mistake
-- is removed, its history goes with it, unless a brand transfer entry was posted for it.
CREATE OR REPLACE FUNCTION coreguard.trg_g18_asset_events() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.transaction_id IS NULL AND NOT EXISTS (SELECT 1 FROM assets WHERE id = OLD.asset_id) THEN RETURN OLD; END IF;
    PERFORM coreguard.fail('G18', 'an asset''s history is never changed or deleted');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM coreguard.fail('G18', 'an asset''s history is never changed or deleted');
  END IF;
  t := NEW.tenant_id;
  IF NOT EXISTS (SELECT 1 FROM assets WHERE id = NEW.asset_id AND tenant_id = t)
     OR (NEW.from_brand_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM brands WHERE id = NEW.from_brand_id AND tenant_id = t))
     OR (NEW.to_brand_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM brands WHERE id = NEW.to_brand_id AND tenant_id = t))
     OR (NEW.from_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM locations WHERE id = NEW.from_location_id AND tenant_id = t))
     OR (NEW.to_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM locations WHERE id = NEW.to_location_id AND tenant_id = t))
     OR (NEW.from_area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_areas WHERE id = NEW.from_area_id AND tenant_id = t))
     OR (NEW.to_area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_areas WHERE id = NEW.to_area_id AND tenant_id = t))
     OR (NEW.from_party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.from_party_id AND tenant_id = t))
     OR (NEW.to_party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.to_party_id AND tenant_id = t))
     OR (NEW.from_department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_departments WHERE id = NEW.from_department_id AND tenant_id = t))
     OR (NEW.to_department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_departments WHERE id = NEW.to_department_id AND tenant_id = t))
     OR (NEW.transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id AND tenant_id = t))
     OR (NEW.acceptance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_acceptances WHERE id = NEW.acceptance_id AND tenant_id = t)) THEN
    PERFORM coreguard.fail('G18', 'an asset''s history names only this company''s assets, places, people and entries');
  END IF;
  RETURN NEW;
END $$;

-- Guard G18 (3): a code keeps its asset and text, is never deleted while its asset exists, and once retired stays retired.
CREATE OR REPLACE FUNCTION coreguard.trg_g18_asset_codes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM assets WHERE id = OLD.asset_id) THEN RETURN OLD; END IF;
    PERFORM coreguard.fail('G18', 'an asset''s label codes are kept');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM assets WHERE id = NEW.asset_id AND tenant_id = NEW.tenant_id) THEN
      PERFORM coreguard.fail('G18', 'the asset is not in this company');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.asset_id <> OLD.asset_id OR NEW.code <> OLD.code OR NEW.created_at <> OLD.created_at
     OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at) THEN
    PERFORM coreguard.fail('G18', 'an asset''s label codes are kept; a retired code stays retired');
  END IF;
  RETURN NEW;
END $$;

-- Guard G18 (4): an acceptance is for this company's custodian; once signed it stays as signed; it is never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g18_asset_acceptances() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G18', 'a request for a signature is kept');
  END IF;
  IF (NEW.party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM parties WHERE id = NEW.party_id AND tenant_id = NEW.tenant_id))
     OR (NEW.department_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_departments WHERE id = NEW.department_id AND tenant_id = NEW.tenant_id)) THEN
    PERFORM coreguard.fail('G18', 'the custodian is not in this company');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.tenant_id <> OLD.tenant_id OR NEW.token <> OLD.token OR NEW.party_id IS DISTINCT FROM OLD.party_id
       OR NEW.department_id IS DISTINCT FROM OLD.department_id OR NEW.created_at <> OLD.created_at
       OR (OLD.accepted_at IS NOT NULL AND (NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.signer_name IS DISTINCT FROM OLD.signer_name
           OR NEW.signature_key IS DISTINCT FROM OLD.signature_key OR NEW.expires_at IS DISTINCT FROM OLD.expires_at)) THEN
      PERFORM coreguard.fail('G18', 'a signed acceptance stays as it was signed');
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g18_assets ON public.assets;
CREATE TRIGGER cg_g18_assets BEFORE INSERT OR UPDATE OF brand_id, location_id, area_id, custodian_party_id, custodian_department_id ON public.assets
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g18_asset_places();
DROP TRIGGER IF EXISTS cg_g18_asset_events ON public.asset_events;
CREATE TRIGGER cg_g18_asset_events BEFORE INSERT OR UPDATE OR DELETE ON public.asset_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g18_asset_events();
DROP TRIGGER IF EXISTS cg_g18_asset_codes ON public.asset_codes;
CREATE TRIGGER cg_g18_asset_codes BEFORE INSERT OR UPDATE OR DELETE ON public.asset_codes
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g18_asset_codes();
DROP TRIGGER IF EXISTS cg_g18_asset_acceptances ON public.asset_acceptances;
CREATE TRIGGER cg_g18_asset_acceptances BEFORE INSERT OR UPDATE OR DELETE ON public.asset_acceptances
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g18_asset_acceptances();
