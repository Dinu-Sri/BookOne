-- Fixed assets, phase A (docs/ASSETS_MODULE_DESIGN.md sections 6, 9 and 10; golden GC-003 E02, E08b, E14, E19).
-- Categories with their accounts, the register, monthly depreciation and disposals. Guard G17 keeps the history.
-- Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS asset_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  depreciation_start varchar(12) NOT NULL DEFAULT 'next_month',
  tag_prefix varchar(10) NOT NULL DEFAULT 'AST',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_settings_ck CHECK (depreciation_start IN ('next_month', 'same_month') AND tag_prefix ~ '^[A-Z0-9]{1,10}$')
);

CREATE TABLE IF NOT EXISTS asset_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name varchar(80) NOT NULL,
  kind varchar(20) NOT NULL,
  cost_account_id uuid NOT NULL REFERENCES accounts(id),
  accumulated_account_id uuid REFERENCES accounts(id),
  expense_account_id uuid REFERENCES accounts(id),
  disposal_account_id uuid NOT NULL REFERENCES accounts(id),
  method varchar(20) NOT NULL,
  life_months integer,
  rate_bp integer,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_categories_kind_ck CHECK (kind IN ('equipment', 'vehicle', 'building', 'land', 'software', 'intangible')),
  CONSTRAINT asset_categories_method_ck CHECK (
    (method = 'none')
    OR (method = 'straight_line' AND life_months IS NOT NULL AND life_months BETWEEN 1 AND 1200 AND accumulated_account_id IS NOT NULL AND expense_account_id IS NOT NULL)
    OR (method = 'reducing_balance' AND rate_bp IS NOT NULL AND rate_bp BETWEEN 1 AND 10000 AND (life_months IS NULL OR life_months BETWEEN 1 AND 1200)
        AND accumulated_account_id IS NOT NULL AND expense_account_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_categories_name_uq ON asset_categories (tenant_id, lower(name));

CREATE TABLE IF NOT EXISTS assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  tag varchar(30) NOT NULL,
  name varchar(160) NOT NULL,
  category_id uuid NOT NULL REFERENCES asset_categories(id),
  quantity integer NOT NULL DEFAULT 1,
  acquired_on varchar(10) NOT NULL,
  start_month varchar(7) NOT NULL,
  cost numeric(18,2) NOT NULL,
  residual numeric(18,2) NOT NULL DEFAULT 0,
  life_months integer,
  method varchar(20) NOT NULL,
  rate_bp integer,
  source varchar(12) NOT NULL,
  source_transaction_id uuid REFERENCES transactions(id),
  source_document_id uuid REFERENCES business_documents(id),
  opening_accumulated numeric(18,2) NOT NULL DEFAULT 0,
  depreciated_through varchar(7),
  status varchar(10) NOT NULL DEFAULT 'active',
  disposed_on varchar(10),
  serial_number varchar(80),
  location_id uuid,
  note varchar(500),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assets_money_ck CHECK (cost > 0 AND residual >= 0 AND residual < cost AND quantity > 0
    AND opening_accumulated >= 0 AND opening_accumulated <= cost - residual),
  CONSTRAINT assets_method_ck CHECK (method IN ('straight_line', 'reducing_balance', 'none')
    AND (method <> 'straight_line' OR COALESCE(life_months BETWEEN 1 AND 1200, false))
    AND (method <> 'reducing_balance' OR COALESCE(rate_bp BETWEEN 1 AND 10000, false))),
  CONSTRAINT assets_dates_ck CHECK (acquired_on ~ '^\d{4}-\d{2}-\d{2}$' AND start_month ~ '^\d{4}-\d{2}$' AND start_month >= substr(acquired_on, 1, 7)),
  CONSTRAINT assets_source_ck CHECK (
    (source = 'purchase' AND source_transaction_id IS NOT NULL AND opening_accumulated = 0)
    OR (source = 'opening' AND source_transaction_id IS NOT NULL)
    OR (source = 'in_books' AND source_transaction_id IS NULL)
  ),
  CONSTRAINT assets_through_ck CHECK (depreciated_through IS NULL OR (source <> 'purchase' AND depreciated_through ~ '^\d{4}-\d{2}$')),
  CONSTRAINT assets_status_ck CHECK ((status = 'active' AND disposed_on IS NULL) OR (status = 'disposed' AND disposed_on IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS assets_tag_uq ON assets (tenant_id, tag);
CREATE INDEX IF NOT EXISTS assets_tenant_status_idx ON assets (tenant_id, status);
CREATE INDEX IF NOT EXISTS assets_source_idx ON assets (source_transaction_id);

CREATE TABLE IF NOT EXISTS asset_depreciation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  month varchar(7) NOT NULL,
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  amount numeric(18,2) NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_runs_ck CHECK (month ~ '^\d{4}-\d{2}$' AND amount > 0)
);
CREATE INDEX IF NOT EXISTS asset_runs_tenant_month_idx ON asset_depreciation_runs (tenant_id, month);

CREATE TABLE IF NOT EXISTS asset_depreciation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  run_id uuid NOT NULL REFERENCES asset_depreciation_runs(id),
  asset_id uuid NOT NULL REFERENCES assets(id),
  month varchar(7) NOT NULL,
  amount numeric(18,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_lines_ck CHECK (month ~ '^\d{4}-\d{2}$' AND amount > 0)
);
-- One line per asset per month (design section 10: cg_depreciation_once).
CREATE UNIQUE INDEX IF NOT EXISTS asset_depreciation_once ON asset_depreciation_lines (asset_id, month);
CREATE INDEX IF NOT EXISTS asset_lines_run_idx ON asset_depreciation_lines (run_id);

CREATE TABLE IF NOT EXISTS asset_disposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  asset_id uuid NOT NULL REFERENCES assets(id),
  disposed_on varchar(10) NOT NULL,
  kind varchar(12) NOT NULL,
  units integer NOT NULL,
  cost_removed numeric(18,2) NOT NULL,
  accumulated_removed numeric(18,2) NOT NULL DEFAULT 0,
  proceeds numeric(18,2) NOT NULL DEFAULT 0,
  proceeds_account_id uuid REFERENCES accounts(id),
  gain numeric(18,2) NOT NULL,
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  reason varchar(300),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_disposals_ck CHECK (kind IN ('sale', 'scrap', 'loss', 'donation', 'write_off') AND units > 0
    AND cost_removed > 0 AND accumulated_removed >= 0 AND accumulated_removed <= cost_removed AND proceeds >= 0
    AND gain = proceeds - (cost_removed - accumulated_removed) AND disposed_on ~ '^\d{4}-\d{2}-\d{2}$')
);
CREATE INDEX IF NOT EXISTS asset_disposals_asset_idx ON asset_disposals (asset_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_settings', 'asset_categories', 'assets', 'asset_depreciation_runs', 'asset_depreciation_lines', 'asset_disposals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- Guard G17: an asset's history is kept. Depreciation, disposals and runs are never changed or deleted; an asset is depreciated
-- from its first month while in use; its money facts stay once it has history; it is disposed when no units are left, for good.
CREATE OR REPLACE FUNCTION coreguard.trg_g17_assets() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE has_history boolean;
DECLARE units_out integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN PERFORM coreguard.fail('G17', 'a new asset is in use; it is disposed later'); END IF;
    RETURN NEW;
  END IF;
  has_history := EXISTS (SELECT 1 FROM asset_depreciation_lines WHERE asset_id = OLD.id) OR EXISTS (SELECT 1 FROM asset_disposals WHERE asset_id = OLD.id);
  IF TG_OP = 'DELETE' THEN
    IF has_history OR OLD.source = 'opening' THEN
      PERFORM coreguard.fail('G17', 'an asset with depreciation, a disposal or an opening entry is never deleted');
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.tag <> OLD.tag THEN
    PERFORM coreguard.fail('G17', 'an asset keeps its company and tag');
  END IF;
  IF has_history AND (NEW.cost <> OLD.cost OR NEW.quantity <> OLD.quantity OR NEW.residual <> OLD.residual
     OR NEW.life_months IS DISTINCT FROM OLD.life_months OR NEW.method <> OLD.method OR NEW.rate_bp IS DISTINCT FROM OLD.rate_bp
     OR NEW.start_month <> OLD.start_month OR NEW.acquired_on <> OLD.acquired_on OR NEW.category_id <> OLD.category_id
     OR NEW.source <> OLD.source OR NEW.source_transaction_id IS DISTINCT FROM OLD.source_transaction_id
     OR NEW.opening_accumulated <> OLD.opening_accumulated OR NEW.depreciated_through IS DISTINCT FROM OLD.depreciated_through) THEN
    PERFORM coreguard.fail('G17', 'the cost, life and method of an asset with depreciation or a disposal never change');
  END IF;
  IF OLD.status = 'disposed' AND (NEW.status <> OLD.status OR NEW.disposed_on IS DISTINCT FROM OLD.disposed_on) THEN
    PERFORM coreguard.fail('G17', 'a disposed asset stays disposed');
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'disposed' THEN
    SELECT COALESCE(SUM(units), 0) INTO units_out FROM asset_disposals WHERE asset_id = OLD.id;
    IF units_out <> OLD.quantity THEN
      PERFORM coreguard.fail('G17', 'an asset is disposed when all its units have left');
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g17_asset_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE a record;
DECLARE units_out integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G17', 'posted depreciation and disposals are never changed or deleted; reverse with a new entry');
  END IF;
  IF TG_TABLE_NAME = 'asset_depreciation_runs' THEN RETURN NEW; END IF;
  SELECT * INTO a FROM assets WHERE id = NEW.asset_id FOR UPDATE;
  IF a.id IS NULL OR a.tenant_id <> NEW.tenant_id THEN
    PERFORM coreguard.fail('G17', 'the asset is not in this company');
  END IF;
  IF a.status <> 'active' THEN
    PERFORM coreguard.fail('G17', 'a disposed asset is not depreciated or disposed again');
  END IF;
  IF TG_TABLE_NAME = 'asset_depreciation_lines' THEN
    IF NEW.month < a.start_month THEN
      PERFORM coreguard.fail('G17', 'an asset is depreciated from its first month');
    END IF;
    IF a.depreciated_through IS NOT NULL AND NEW.month <= a.depreciated_through THEN
      PERFORM coreguard.fail('G17', 'months up to the opening depreciation were depreciated before');
    END IF;
  ELSE
    SELECT COALESCE(SUM(units), 0) INTO units_out FROM asset_disposals WHERE asset_id = a.id;
    IF units_out + NEW.units > a.quantity THEN
      PERFORM coreguard.fail('G17', 'no more units leave than the asset has');
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g17_assets ON public.assets;
CREATE TRIGGER cg_g17_assets BEFORE INSERT OR UPDATE OR DELETE ON public.assets
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g17_assets();
DROP TRIGGER IF EXISTS cg_g17_asset_runs ON public.asset_depreciation_runs;
CREATE TRIGGER cg_g17_asset_runs BEFORE INSERT OR UPDATE OR DELETE ON public.asset_depreciation_runs
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g17_asset_history();
DROP TRIGGER IF EXISTS cg_g17_asset_lines ON public.asset_depreciation_lines;
CREATE TRIGGER cg_g17_asset_lines BEFORE INSERT OR UPDATE OR DELETE ON public.asset_depreciation_lines
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g17_asset_history();
DROP TRIGGER IF EXISTS cg_g17_asset_disposals ON public.asset_disposals;
CREATE TRIGGER cg_g17_asset_disposals BEFORE INSERT OR UPDATE OR DELETE ON public.asset_disposals
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g17_asset_history();
