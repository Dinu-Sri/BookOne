-- Inventory stocktake, Release A: count and review (docs/STOCKTAKE_DESIGN.md). Nothing here posts stock or money.
-- Guard G14 holds the stock of a location while it is counted, for every writer (sales, purchases, POS, transfers,
-- adjustments, rental, imports, workers). Guard G15 keeps the count evidence: states move only along the agreed paths,
-- baselines and count attempts are never rewritten. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS stocktake_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  reference varchar(30) NOT NULL,
  count_type varchar(12) NOT NULL,
  state varchar(20) NOT NULL DEFAULT 'counting',
  location_id uuid NOT NULL REFERENCES locations(id),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  cut_off_at timestamptz NOT NULL DEFAULT now(),
  accounting_date varchar(10) NOT NULL,
  costing_method varchar(20) NOT NULL,
  note varchar(500),
  started_by uuid REFERENCES users(id),
  finished_at timestamptz,
  handed_over_at timestamptz,
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  cancel_reason varchar(200),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stocktake_sessions_type_ck CHECK (count_type IN ('full', 'selected', 'spot')),
  CONSTRAINT stocktake_sessions_state_ck CHECK (state IN ('counting', 'in_review', 'awaiting_posting', 'closed', 'cancelled')),
  CONSTRAINT stocktake_sessions_date_ck CHECK (accounting_date ~ '^\d{4}-\d{2}-\d{2}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_sessions_reference_uq ON stocktake_sessions (tenant_id, reference);
CREATE INDEX IF NOT EXISTS stocktake_sessions_open_idx ON stocktake_sessions (tenant_id, location_id, state);

-- The movement hold. One open hold per location: a second count of the same location is refused by the database.
CREATE TABLE IF NOT EXISTS stocktake_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id),
  location_id uuid NOT NULL REFERENCES locations(id),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by uuid REFERENCES users(id),
  release_reason varchar(200)
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_holds_one_open_uq ON stocktake_holds (tenant_id, location_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS stocktake_holds_session_idx ON stocktake_holds (tenant_id, session_id);

CREATE TABLE IF NOT EXISTS stocktake_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id),
  product_id uuid REFERENCES inventory_products(id),
  found_description varchar(200),
  source varchar(10) NOT NULL DEFAULT 'expected',
  current_baseline integer NOT NULL DEFAULT 1,
  resolution varchar(12) NOT NULL DEFAULT 'open',
  exclude_reason varchar(200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stocktake_lines_source_ck CHECK (source IN ('expected', 'found')),
  CONSTRAINT stocktake_lines_resolution_ck CHECK (resolution IN ('open', 'excluded')),
  CONSTRAINT stocktake_lines_item_ck CHECK (product_id IS NOT NULL OR coalesce(trim(found_description), '') <> ''),
  CONSTRAINT stocktake_lines_exclude_ck CHECK (resolution <> 'excluded' OR coalesce(trim(exclude_reason), '') <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_lines_product_uq ON stocktake_lines (session_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stocktake_lines_session_idx ON stocktake_lines (tenant_id, session_id);

-- Expected quantity at the cut-off (revision 1) and at each recount (revision n+1). Never rewritten.
CREATE TABLE IF NOT EXISTS stocktake_baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  line_id uuid NOT NULL REFERENCES stocktake_lines(id),
  revision integer NOT NULL,
  expected_qty numeric(18,4) NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now(),
  unit_cost_estimate numeric(18,2) NOT NULL DEFAULT 0,
  cost_basis varchar(20) NOT NULL DEFAULT 'product_cost',
  CONSTRAINT stocktake_baselines_basis_ck CHECK (cost_basis IN ('fifo_layers', 'product_cost', 'none'))
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_baselines_line_rev_uq ON stocktake_baselines (line_id, revision);

-- What a counter saw. Append-only; the latest attempt on the current baseline is the accepted one. Never summed.
CREATE TABLE IF NOT EXISTS stocktake_count_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  line_id uuid NOT NULL REFERENCES stocktake_lines(id),
  baseline_revision integer NOT NULL,
  counted_by uuid REFERENCES users(id),
  qty_good numeric(18,4) NOT NULL,
  qty_damaged numeric(18,4) NOT NULL DEFAULT 0,
  blind boolean NOT NULL DEFAULT true,
  note varchar(300),
  client_op_id varchar(80) NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stocktake_attempts_qty_ck CHECK (qty_good >= 0 AND qty_damaged >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_attempts_op_uq ON stocktake_count_attempts (tenant_id, client_op_id);
CREATE INDEX IF NOT EXISTS stocktake_attempts_line_idx ON stocktake_count_attempts (line_id, baseline_revision, observed_at);

CREATE TABLE IF NOT EXISTS stocktake_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES stocktake_sessions(id),
  line_id uuid REFERENCES stocktake_lines(id),
  actor uuid REFERENCES users(id),
  action varchar(40) NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stocktake_events_session_idx ON stocktake_events (tenant_id, session_id, created_at);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stocktake_sessions', 'stocktake_holds', 'stocktake_lines', 'stocktake_baselines', 'stocktake_count_attempts', 'stocktake_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) '
        'WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- ── Guard G14: stock at a held location does not change ──
-- Writers take a shared lock on (company, location); starting a count takes it exclusively, so a count starts only after
-- every running stock write there has finished, and no write slips in between the hold and its baselines.
CREATE OR REPLACE FUNCTION coreguard.stock_hold_key(p_tenant uuid, p_location uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$ SELECT hashtextextended('bookone.stock_hold:' || p_tenant || ':' || p_location, 0) $$;

-- Read as the definer: the hold is found even when the writer has no company set (workers, imports).
CREATE OR REPLACE FUNCTION coreguard.location_held(p_tenant uuid, p_location uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r text;
BEGIN
  IF p_location IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock_shared(coreguard.stock_hold_key(p_tenant, p_location));
  SELECT s.reference INTO r
    FROM stocktake_holds h JOIN stocktake_sessions s ON s.id = h.session_id
   WHERE h.tenant_id = p_tenant AND h.location_id = p_location AND h.released_at IS NULL
   LIMIT 1;
  RETURN r;
END $$;

-- Start a hold: waits for every running stock write at the location, then records the hold at that moment.
CREATE OR REPLACE FUNCTION coreguard.take_stock_hold(p_tenant uuid, p_session uuid, p_location uuid) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(coreguard.stock_hold_key(p_tenant, p_location));
  INSERT INTO stocktake_holds(tenant_id, session_id, location_id, acquired_at)
       VALUES (p_tenant, p_session, p_location, clock_timestamp())
    RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g14_stock_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE r text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'inventory_movements' THEN
    r := coalesce(coreguard.location_held(NEW.tenant_id, NEW.from_location_id), coreguard.location_held(NEW.tenant_id, NEW.to_location_id));
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.qty_on_hand = OLD.qty_on_hand AND NEW.location_id IS NOT DISTINCT FROM OLD.location_id THEN
      RETURN NEW;
    END IF;
    r := coreguard.location_held(NEW.tenant_id, NEW.location_id);
    IF r IS NULL AND TG_OP = 'UPDATE' THEN r := coreguard.location_held(OLD.tenant_id, OLD.location_id); END IF;
  END IF;
  IF r IS NOT NULL THEN
    PERFORM coreguard.fail('G14', format('this location is being counted (%s); stock there changes after counting finishes', r));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g14_stock_hold ON public.inventory_stock_levels;
CREATE TRIGGER cg_g14_stock_hold BEFORE INSERT OR UPDATE ON public.inventory_stock_levels FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g14_stock_hold();
DROP TRIGGER IF EXISTS cg_g14_movement_hold ON public.inventory_movements;
CREATE TRIGGER cg_g14_movement_hold BEFORE INSERT ON public.inventory_movements FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g14_stock_hold();

-- ── Guard G15: stocktake records ──
CREATE OR REPLACE FUNCTION coreguard.trg_g15_stocktake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_state text;
  v_current integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF TG_TABLE_NAME IN ('stocktake_baselines', 'stocktake_count_attempts', 'stocktake_events') THEN
    IF TG_OP <> 'INSERT' THEN
      PERFORM coreguard.fail('G15', format('%s rows are count evidence; add a new row instead of %s', TG_TABLE_NAME, lower(TG_OP)));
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
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'stocktake_holds' THEN
    IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a count hold is released, never deleted'); END IF;
    IF TG_OP = 'UPDATE' AND (OLD.released_at IS NOT NULL OR NEW.session_id <> OLD.session_id OR NEW.location_id <> OLD.location_id
       OR NEW.tenant_id <> OLD.tenant_id OR NEW.acquired_at <> OLD.acquired_at) THEN
      PERFORM coreguard.fail('G15', 'a count hold only changes once, when it is released');
    END IF;
    RETURN NEW;
  END IF;

  -- stocktake_sessions
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G15', 'a stocktake is cancelled, never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'counting' THEN PERFORM coreguard.fail('G15', 'a new stocktake starts counting'); END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('closed', 'cancelled') THEN
    PERFORM coreguard.fail('G15', format('a %s stocktake is final', OLD.state));
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.location_id <> OLD.location_id OR NEW.count_type <> OLD.count_type
     OR NEW.cut_off_at <> OLD.cut_off_at OR NEW.reference <> OLD.reference OR NEW.scope <> OLD.scope THEN
    PERFORM coreguard.fail('G15', 'the location, type, scope and cut-off of a stocktake are fixed when it starts');
  END IF;
  IF NEW.state <> OLD.state THEN
    IF NOT (
      (OLD.state = 'counting' AND NEW.state IN ('in_review', 'cancelled'))
      OR (OLD.state = 'in_review' AND NEW.state IN ('counting', 'awaiting_posting', 'closed', 'cancelled'))
      OR (OLD.state = 'awaiting_posting' AND NEW.state = 'cancelled')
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
    IF NEW.state = 'cancelled' AND (NEW.cancelled_at IS NULL OR coalesce(trim(NEW.cancel_reason), '') = '') THEN
      PERFORM coreguard.fail('G15', 'a cancelled stocktake needs the time and a reason');
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g15_sessions ON public.stocktake_sessions;
CREATE TRIGGER cg_g15_sessions BEFORE INSERT OR UPDATE OR DELETE ON public.stocktake_sessions FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
DROP TRIGGER IF EXISTS cg_g15_holds ON public.stocktake_holds;
CREATE TRIGGER cg_g15_holds BEFORE UPDATE OR DELETE ON public.stocktake_holds FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
DROP TRIGGER IF EXISTS cg_g15_baselines ON public.stocktake_baselines;
CREATE TRIGGER cg_g15_baselines BEFORE UPDATE OR DELETE ON public.stocktake_baselines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
DROP TRIGGER IF EXISTS cg_g15_attempts ON public.stocktake_count_attempts;
CREATE TRIGGER cg_g15_attempts BEFORE INSERT OR UPDATE OR DELETE ON public.stocktake_count_attempts FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
DROP TRIGGER IF EXISTS cg_g15_events ON public.stocktake_events;
CREATE TRIGGER cg_g15_events BEFORE UPDATE OR DELETE ON public.stocktake_events FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g15_stocktake();
