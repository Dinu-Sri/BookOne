-- Inventory stocktake, Release B (docs/STOCKTAKE_DESIGN.md section 11, owner decision 2026-12-09).
-- 1. Stock with no location can be counted: a null place is held like a location (G14).
-- 2. A handed-over count is posted once (state 'posted', final); its stock documents and write-downs are permanent links (G15).
-- 3. Quarantine places: one per location (and one for no location) for damaged stock.
-- Additive and idempotent (runs on every start).

-- ── Quarantine places ──
ALTER TABLE locations ADD COLUMN IF NOT EXISTS quarantine_for_location_id uuid REFERENCES locations(id);
CREATE UNIQUE INDEX IF NOT EXISTS locations_quarantine_uq
  ON locations (tenant_id, coalesce(quarantine_for_location_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE location_type = 'quarantine' AND voided_at IS NULL;

-- ── No-location counts ──
ALTER TABLE stocktake_sessions ALTER COLUMN location_id DROP NOT NULL;
ALTER TABLE stocktake_holds ALTER COLUMN location_id DROP NOT NULL;
DROP INDEX IF EXISTS stocktake_holds_one_open_uq;
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_holds_one_place_uq
  ON stocktake_holds (tenant_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE released_at IS NULL;

-- ── Posting ──
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS posted_at timestamptz;
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS posted_by uuid REFERENCES users(id);
ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS posting_operation_key varchar(120);
-- Only when the check does not know 'posted' yet: 080 widens it (reversed), and this file runs before 080 on every start.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stocktake_sessions_state_ck' AND pg_get_constraintdef(oid) LIKE '%posted%') THEN
    ALTER TABLE stocktake_sessions DROP CONSTRAINT IF EXISTS stocktake_sessions_state_ck;
    ALTER TABLE stocktake_sessions ADD CONSTRAINT stocktake_sessions_state_ck
      CHECK (state IN ('counting', 'in_review', 'awaiting_posting', 'posted', 'closed', 'cancelled'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_sessions_posting_key_uq ON stocktake_sessions (tenant_id, posting_operation_key)
  WHERE posting_operation_key IS NOT NULL;

-- The stock documents a posting wrote, and why.
CREATE TABLE IF NOT EXISTS stocktake_postings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id),
  stock_doc_id uuid NOT NULL REFERENCES inventory_stock_docs(id),
  purpose varchar(20) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stocktake_postings_purpose_ck CHECK (purpose IN ('difference', 'damaged_move', 'write_down'))
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_postings_doc_uq ON stocktake_postings (stock_doc_id);
CREATE INDEX IF NOT EXISTS stocktake_postings_session_idx ON stocktake_postings (tenant_id, session_id);

-- A write-down of damaged stock to its net realisable value (FIFO): amount = cost of the lots issued - value.
CREATE TABLE IF NOT EXISTS stocktake_write_downs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id),
  line_id uuid NOT NULL REFERENCES stocktake_lines(id),
  product_id uuid NOT NULL REFERENCES inventory_products(id),
  stock_doc_id uuid NOT NULL REFERENCES inventory_stock_docs(id),
  qty numeric(18,4) NOT NULL,
  cost_total numeric(18,2) NOT NULL,
  nrv_unit numeric(18,2) NOT NULL,
  nrv_total numeric(18,2) NOT NULL,
  amount numeric(18,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stocktake_write_downs_qty_ck CHECK (qty > 0),
  CONSTRAINT stocktake_write_downs_value_ck CHECK (nrv_unit >= 0 AND nrv_total >= 0 AND nrv_total <= cost_total),
  CONSTRAINT stocktake_write_downs_amount_ck CHECK (amount = cost_total - nrv_total)
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_write_downs_line_uq ON stocktake_write_downs (line_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stocktake_postings', 'stocktake_write_downs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) '
        'WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- ── Guard G14, extended: null is the place "no location" ──
CREATE OR REPLACE FUNCTION coreguard.stock_hold_key(p_tenant uuid, p_location uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT hashtextextended('bookone.stock_hold:' || p_tenant || ':' || coalesce(p_location::text, 'none'), 0) $$;

-- p_location null: the stock with no location.
CREATE OR REPLACE FUNCTION coreguard.location_held(p_tenant uuid, p_location uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(coreguard.stock_hold_key(p_tenant, p_location));
  SELECT s.reference INTO r
    FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
   WHERE h.tenant_id = p_tenant AND h.location_id IS NOT DISTINCT FROM p_location AND h.released_at IS NULL
   LIMIT 1;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g14_stock_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE r text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'inventory_movements' THEN
    -- In a movement, an empty end is usually "outside the company" (a sale has no destination). Only a movement with
    -- both ends empty happens at the stock with no location; a transfer to or from it is held by its stock row.
    IF NEW.from_location_id IS NULL AND NEW.to_location_id IS NULL THEN
      r := coreguard.location_held(NEW.tenant_id, NULL);
    ELSE
      IF NEW.from_location_id IS NOT NULL THEN r := coreguard.location_held(NEW.tenant_id, NEW.from_location_id); END IF;
      IF r IS NULL AND NEW.to_location_id IS NOT NULL THEN r := coreguard.location_held(NEW.tenant_id, NEW.to_location_id); END IF;
    END IF;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.qty_on_hand = OLD.qty_on_hand AND NEW.location_id IS NOT DISTINCT FROM OLD.location_id THEN
      RETURN NEW;
    END IF;
    r := coreguard.location_held(NEW.tenant_id, NEW.location_id);
    IF r IS NULL AND TG_OP = 'UPDATE' AND NEW.location_id IS DISTINCT FROM OLD.location_id THEN
      r := coreguard.location_held(OLD.tenant_id, OLD.location_id);
    END IF;
  END IF;
  IF r IS NOT NULL THEN
    PERFORM coreguard.fail('G14', format('this location is being counted (%s); stock there changes after counting finishes', r));
  END IF;
  RETURN NEW;
END $$;

-- ── Guard G15, extended: posting ──
CREATE OR REPLACE FUNCTION coreguard.trg_g15_stocktake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_state text;
  v_current integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_TABLE_NAME IN ('stocktake_baselines', 'stocktake_count_attempts', 'stocktake_events', 'stocktake_postings', 'stocktake_write_downs') THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM coreguard.fail('G15', format('%s rows are permanent records; add a new row instead of %s', TG_TABLE_NAME, lower(TG_OP)));
    END IF;
    IF TG_TABLE_NAME = 'stocktake_count_attempts' THEN
      SELECT s.state, l.current_baseline INTO v_state, v_current
        FROM stocktake_lines l JOIN stocktake_sessions s ON s.id = l.session_id
       WHERE l.id = NEW.line_id AND l.tenant_id = NEW.tenant_id;
      IF v_state IS DISTINCT FROM 'counting' THEN
        PERFORM coreguard.fail('G15', 'counts are entered only while the stocktake is counting');
      END IF;
      IF NEW.baseline_revision <> v_current THEN
        PERFORM coreguard.fail('G15', format('a count is for the line''s current baseline (%s)', v_current));
      END IF;
    END IF;
    IF TG_TABLE_NAME IN ('stocktake_postings', 'stocktake_write_downs') THEN
      SELECT s.state INTO v_state FROM stocktake_sessions s WHERE s.id = NEW.session_id AND s.tenant_id = NEW.tenant_id;
      IF v_state IS DISTINCT FROM 'awaiting_posting' THEN
        PERFORM coreguard.fail('G15', 'postings belong to a stocktake that is awaiting posting, written in the same step that posts it');
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'stocktake_holds' THEN
    IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a count hold is released, never deleted'); END IF;
    IF TG_OP = 'UPDATE' AND (OLD.released_at IS NOT NULL OR NEW.session_id <> OLD.session_id OR NEW.location_id IS DISTINCT FROM OLD.location_id
       OR NEW.tenant_id <> OLD.tenant_id OR NEW.acquired_at <> OLD.acquired_at) THEN
      PERFORM coreguard.fail('G15', 'a count hold only changes once, when it is released');
    END IF;
    RETURN NEW;
  END IF;

  -- stocktake_sessions
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a stocktake is cancelled, never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'counting' THEN PERFORM coreguard.fail('G15', 'a new stocktake starts counting'); END IF;
    IF NEW.posted_at IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.posting_operation_key IS NOT NULL THEN
      PERFORM coreguard.fail('G15', 'a new stocktake is not posted');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('closed', 'cancelled', 'posted') THEN
    PERFORM coreguard.fail('G15', format('a %s stocktake is final', OLD.state));
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.count_type <> OLD.count_type
     OR NEW.cut_off_at <> OLD.cut_off_at OR NEW.reference <> OLD.reference OR NEW.scope <> OLD.scope THEN
    PERFORM coreguard.fail('G15', 'the location, type, scope and cut-off of a stocktake are fixed when it starts');
  END IF;
  IF NEW.state <> 'posted' AND (NEW.posted_at IS NOT NULL OR NEW.posted_by IS NOT NULL OR NEW.posting_operation_key IS NOT NULL) THEN
    PERFORM coreguard.fail('G15', 'posting details are written only when a stocktake is posted');
  END IF;
  IF NEW.state <> OLD.state THEN
    IF NOT (
      (OLD.state = 'counting' AND NEW.state IN ('in_review', 'cancelled'))
      OR (OLD.state = 'in_review' AND NEW.state IN ('counting', 'awaiting_posting', 'closed', 'cancelled'))
      OR (OLD.state = 'awaiting_posting' AND NEW.state IN ('posted', 'cancelled'))
    ) THEN
      PERFORM coreguard.fail('G15', format('a stocktake that is %s cannot become %s', OLD.state, NEW.state));
    END IF;
    IF OLD.state = 'counting' AND EXISTS (SELECT 1 FROM stocktake_holds WHERE session_id = NEW.id AND released_at IS NULL) THEN
      PERFORM coreguard.fail('G15', 'release the count hold before leaving counting');
    END IF;
    IF NEW.state = 'in_review' AND OLD.state = 'counting' AND NEW.finished_at IS NULL THEN
      PERFORM coreguard.fail('G15', 'finishing counting records when it finished');
    END IF;
    IF NEW.state = 'closed' AND (NEW.closed_at IS NULL OR NEW.closed_by IS NULL) THEN
      PERFORM coreguard.fail('G15', 'closing a stocktake records when and by whom');
    END IF;
    IF NEW.state = 'awaiting_posting' AND NEW.handed_over_at IS NULL THEN
      PERFORM coreguard.fail('G15', 'handing over differences records when');
    END IF;
    IF NEW.state = 'posted' AND (NEW.posted_at IS NULL OR NEW.posted_by IS NULL OR coalesce(trim(NEW.posting_operation_key), '') = '') THEN
      PERFORM coreguard.fail('G15', 'posting a stocktake records when, by whom and its operation key');
    END IF;
    IF NEW.state = 'cancelled' AND (NEW.cancelled_at IS NULL OR coalesce(trim(NEW.cancel_reason), '') = '') THEN
      PERFORM coreguard.fail('G15', 'a cancelled stocktake needs the time and a reason');
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g15_postings ON public.stocktake_postings;
CREATE TRIGGER cg_g15_postings BEFORE INSERT OR UPDATE OR DELETE ON public.stocktake_postings FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
DROP TRIGGER IF EXISTS cg_g15_write_downs ON public.stocktake_write_downs;
CREATE TRIGGER cg_g15_write_downs BEFORE INSERT OR UPDATE OR DELETE ON public.stocktake_write_downs FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
