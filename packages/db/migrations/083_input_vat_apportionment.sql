-- Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md, roadmap item 5). A VAT-registered company that makes both
-- taxable and exempt supplies claims VAT on a purchase used only for taxable supplies in full, on one used only for exempt
-- supplies not at all (it is added to the cost), and on a common cost by the share of taxable supplies; once a year it adjusts
-- the common VAT to the year's actual share. Guard G20 keeps every apportionment as it was posted. Additive and idempotent.

-- What the VAT on a purchase document is for. Existing rows stay 'taxable', so nothing posted before changes.
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS input_vat_use varchar(10) NOT NULL DEFAULT 'taxable';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_documents_input_vat_use_ck') THEN
    ALTER TABLE business_documents ADD CONSTRAINT business_documents_input_vat_use_ck CHECK (input_vat_use IN ('taxable', 'exempt', 'common'));
  END IF;
END $$;

-- Company settings (design section 12): off by default; the ratio method, the provisional ratio, a de-minimis amount, where
-- VAT that cannot be claimed goes, and the year-end adjustment account. Saved settings apply from then on, never to the past.
CREATE TABLE IF NOT EXISTS input_vat_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  enabled boolean NOT NULL DEFAULT false,
  ratio_method varchar(20) NOT NULL DEFAULT 'fixed',
  -- Basis points of taxable supplies (4000 = 40 %). NULL: none set.
  provisional_ratio_bp integer,
  -- Below this much VAT on shared costs in a month, all of it is claimed. 0: off.
  de_minimis numeric(18, 2) NOT NULL DEFAULT 0,
  blocked_to varchar(10) NOT NULL DEFAULT 'cost',
  blocked_account_code varchar(20),
  adjustment_account_code varchar(20) NOT NULL DEFAULT '6970',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT input_vat_settings_values_ck CHECK (ratio_method IN ('month_to_date', 'fixed') AND blocked_to IN ('cost', 'account')
    AND (provisional_ratio_bp IS NULL OR provisional_ratio_bp BETWEEN 0 AND 10000) AND de_minimis >= 0
    AND (blocked_to = 'cost' OR blocked_account_code IS NOT NULL))
);

-- One row per apportioned purchase entry (exempt or common): the ratio it was posted at and what was and was not claimed.
CREATE TABLE IF NOT EXISTS input_vat_apportionments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  transaction_id uuid NOT NULL REFERENCES transactions(id),
  month varchar(7) NOT NULL,
  use varchar(10) NOT NULL,
  basis varchar(20) NOT NULL,
  -- Taxable supplies over total supplies in cents, or basis points over 10,000; a purchase return: the original's claimable over
  -- its VAT in cents (basis source_document); exempt: 0 / 1.
  ratio_num bigint NOT NULL,
  ratio_den bigint NOT NULL,
  vat_amount numeric(18, 2) NOT NULL,
  claimable numeric(18, 2) NOT NULL,
  blocked numeric(18, 2) NOT NULL,
  -- The net that belongs to each part, for the VAT summary.
  claimable_net numeric(18, 2) NOT NULL,
  blocked_net numeric(18, 2) NOT NULL,
  -- Written once, when the document is undone.
  reversed_transaction_id uuid REFERENCES transactions(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT input_vat_apportionments_choices_ck CHECK (use IN ('exempt', 'common')
    AND basis IN ('month_to_date', 'fixed', 'fallback_fixed', 'de_minimis', 'source_document', 'none') AND month ~ '^\d{4}-\d{2}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS input_vat_apportionments_transaction_uq ON input_vat_apportionments (transaction_id);
CREATE INDEX IF NOT EXISTS input_vat_apportionments_month_idx ON input_vat_apportionments (tenant_id, month);
CREATE INDEX IF NOT EXISTS input_vat_apportionments_document_idx ON input_vat_apportionments (document_id);

-- The year-end adjustment of common VAT to the year's actual share: one live row per financial year.
CREATE TABLE IF NOT EXISTS input_vat_true_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  year_start varchar(10) NOT NULL,
  year_end varchar(10) NOT NULL,
  taxable_supplies numeric(18, 2) NOT NULL,
  total_supplies numeric(18, 2) NOT NULL,
  common_vat numeric(18, 2) NOT NULL,
  claimed numeric(18, 2) NOT NULL,
  entitlement numeric(18, 2) NOT NULL,
  adjustment numeric(18, 2) NOT NULL,
  adjustment_account_code varchar(20) NOT NULL,
  transaction_id uuid REFERENCES transactions(id),
  reversed_transaction_id uuid REFERENCES transactions(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT input_vat_true_ups_dates_ck CHECK (year_start ~ '^\d{4}-\d{2}-\d{2}$' AND year_end ~ '^\d{4}-\d{2}-\d{2}$' AND year_start <= year_end)
);
CREATE UNIQUE INDEX IF NOT EXISTS input_vat_true_ups_live_uq ON input_vat_true_ups (tenant_id, year_end) WHERE reversed_transaction_id IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['input_vat_settings', 'input_vat_apportionments', 'input_vat_true_ups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- a × b / c half up to the cent, for amounts in cents (numeric, so large products cannot overflow).
CREATE OR REPLACE FUNCTION coreguard.half_up_share(a numeric, b numeric, c numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT floor((2 * a * b + c) / (2 * c)) $$;

-- Guard G20 (1): an apportionment is never deleted and never changes, except that the undo of its document writes the
-- reversal link once. The ratio is a share (0 ≤ num ≤ den, den > 0); claimable + blocked = VAT; exempt claims nothing;
-- de-minimis claims all; otherwise claimable is the half-up share. It names this company's document and entry.
CREATE OR REPLACE FUNCTION coreguard.trg_g20_apportionments() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  vat numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G20', 'VAT claimed on a shared cost stays as it was posted');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.reversed_transaction_id IS NOT NULL OR NEW.reversed_transaction_id IS NULL
       OR (to_jsonb(NEW) - 'reversed_transaction_id') <> (to_jsonb(OLD) - 'reversed_transaction_id') THEN
      PERFORM coreguard.fail('G20', 'VAT claimed on a shared cost stays as it was posted; only its undo is recorded, once');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM transactions x WHERE x.id = NEW.reversed_transaction_id AND x.tenant_id = NEW.tenant_id) THEN
      PERFORM coreguard.fail('G20', 'an apportionment is undone only by an entry of the same company');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.reversed_transaction_id IS NOT NULL THEN
    PERFORM coreguard.fail('G20', 'an apportionment is recorded before it is undone');
  END IF;
  IF NEW.ratio_den <= 0 OR NEW.ratio_num < 0 OR NEW.ratio_num > NEW.ratio_den THEN
    PERFORM coreguard.fail('G20', 'the ratio of taxable supplies is between 0 and 1');
  END IF;
  IF NEW.vat_amount < 0 OR NEW.claimable < 0 OR NEW.blocked < 0 OR NEW.claimable + NEW.blocked <> NEW.vat_amount THEN
    PERFORM coreguard.fail('G20', 'claimed and not claimed VAT add up to the VAT on the document');
  END IF;
  vat := round(NEW.vat_amount * 100);
  IF (NEW.use = 'exempt' AND NEW.claimable <> 0)
     OR (NEW.use = 'common' AND NEW.basis = 'de_minimis' AND NEW.claimable <> NEW.vat_amount)
     OR (NEW.use = 'common' AND NEW.basis IN ('month_to_date', 'fixed', 'fallback_fixed', 'source_document')
         AND round(NEW.claimable * 100) <> coreguard.half_up_share(vat, NEW.ratio_num, NEW.ratio_den))
     OR (NEW.use = 'common' AND NEW.basis = 'none')
     OR (NEW.use = 'exempt' AND NEW.basis <> 'none') THEN
    PERFORM coreguard.fail('G20', 'the VAT claimed is the share the ratio gives, half up to the cent');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM business_documents d WHERE d.id = NEW.document_id AND d.tenant_id = NEW.tenant_id AND d.input_vat_use = NEW.use)
     OR NOT EXISTS (SELECT 1 FROM transactions x WHERE x.id = NEW.transaction_id AND x.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G20', 'an apportionment names this company''s document, with the same use, and its entry');
  END IF;
  RETURN NEW;
END $$;

-- Guard G20 (2): a true-up is never deleted and never changes except its reversal link, written once; its entitlement is the
-- year's common VAT at the year's share, half up, and the adjustment is the entitlement less what was claimed.
CREATE OR REPLACE FUNCTION coreguard.trg_g20_true_ups() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G20', 'a year-end VAT adjustment stays as it was posted; undo it instead');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.reversed_transaction_id IS NOT NULL OR NEW.reversed_transaction_id IS NULL
       OR (to_jsonb(NEW) - 'reversed_transaction_id') <> (to_jsonb(OLD) - 'reversed_transaction_id') THEN
      PERFORM coreguard.fail('G20', 'a year-end VAT adjustment stays as it was posted; only its undo is recorded, once');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.reversed_transaction_id IS NOT NULL THEN
    PERFORM coreguard.fail('G20', 'a year-end VAT adjustment is recorded before it is undone');
  END IF;
  IF NEW.total_supplies <= 0 OR NEW.taxable_supplies < 0 OR NEW.taxable_supplies > NEW.total_supplies OR NEW.common_vat < 0 THEN
    PERFORM coreguard.fail('G20', 'the year''s ratio of taxable supplies is between 0 and 1');
  END IF;
  IF round(NEW.entitlement * 100) <> coreguard.half_up_share(round(NEW.common_vat * 100), round(NEW.taxable_supplies * 100), round(NEW.total_supplies * 100))
     OR NEW.adjustment <> NEW.entitlement - NEW.claimed THEN
    PERFORM coreguard.fail('G20', 'the adjustment is the year''s share of common VAT less what was claimed');
  END IF;
  IF NEW.transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.id = NEW.transaction_id AND x.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G20', 'a year-end VAT adjustment names this company''s entry');
  END IF;
  RETURN NEW;
END $$;

-- Guard G20 (3): what the VAT on a purchase document is for cannot change once the document is posted.
CREATE OR REPLACE FUNCTION coreguard.trg_g20_document_use() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF OLD.posted_at IS NOT NULL AND NEW.input_vat_use IS DISTINCT FROM OLD.input_vat_use THEN
    PERFORM coreguard.fail('G20', 'what the VAT on a posted document is for cannot change');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g20_apportionments ON public.input_vat_apportionments;
CREATE TRIGGER cg_g20_apportionments BEFORE INSERT OR UPDATE OR DELETE ON public.input_vat_apportionments
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g20_apportionments();
DROP TRIGGER IF EXISTS cg_g20_true_ups ON public.input_vat_true_ups;
CREATE TRIGGER cg_g20_true_ups BEFORE INSERT OR UPDATE OR DELETE ON public.input_vat_true_ups
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g20_true_ups();
DROP TRIGGER IF EXISTS cg_g20_document_use ON public.business_documents;
CREATE TRIGGER cg_g20_document_use BEFORE UPDATE OF input_vat_use ON public.business_documents
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g20_document_use();
