-- Fixed assets, phase C (docs/ASSETS_MODULE_DESIGN.md sections 7 and 13): verification rounds. A round freezes the list of assets
-- in its scope, counters record what they found (with photos), a reviewer decides each difference, and a manager approves and
-- closes it, which posts write-offs and moves through the same code as Disposals and Move. Guard G19 keeps rounds as recorded.
-- Additive and idempotent (runs on every start).

ALTER TABLE asset_settings ADD COLUMN IF NOT EXISTS verify_every_months integer NOT NULL DEFAULT 12;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS condition varchar(12) NOT NULL DEFAULT 'good';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS last_verified_on varchar(10);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_settings_verify_ck') THEN
    ALTER TABLE asset_settings ADD CONSTRAINT asset_settings_verify_ck CHECK (verify_every_months BETWEEN 0 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_condition_ck') THEN
    ALTER TABLE assets ADD CONSTRAINT assets_condition_ck CHECK (condition IN ('good', 'damaged', 'under_repair'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assets_verified_ck') THEN
    ALTER TABLE assets ADD CONSTRAINT assets_verified_ck CHECK (last_verified_on IS NULL OR last_verified_on ~ '^\d{4}-\d{2}-\d{2}$');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS asset_verification_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  number varchar(20) NOT NULL,
  name varchar(120) NOT NULL,
  -- Scope: empty means the whole company.
  brand_id uuid REFERENCES brands(id),
  location_ids uuid[] NOT NULL DEFAULT '{}',
  category_ids uuid[] NOT NULL DEFAULT '{}',
  deadline varchar(10),
  -- Who may count: empty means anyone with count access.
  counter_ids uuid[] NOT NULL DEFAULT '{}',
  status varchar(10) NOT NULL DEFAULT 'counting',
  started_on varchar(10) NOT NULL,
  started_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  handed_over_at timestamptz,
  handed_over_by uuid REFERENCES users(id),
  closed_on varchar(10),
  closed_at timestamptz,
  closed_by uuid REFERENCES users(id),
  approver_name varchar(120),
  signature_key varchar(500),
  -- The company owner approved a round they counted in (design 13.3).
  owner_override boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES users(id),
  cancel_reason varchar(300),
  note varchar(500),
  CONSTRAINT asset_verification_rounds_status_ck CHECK (status IN ('counting', 'review', 'closed', 'cancelled')),
  CONSTRAINT asset_verification_rounds_dates_ck CHECK (started_on ~ '^\d{4}-\d{2}-\d{2}$'
    AND (deadline IS NULL OR deadline ~ '^\d{4}-\d{2}-\d{2}$') AND (closed_on IS NULL OR closed_on ~ '^\d{4}-\d{2}-\d{2}$')),
  CONSTRAINT asset_verification_rounds_closed_ck CHECK ((status = 'closed') = (closed_on IS NOT NULL AND closed_at IS NOT NULL
    AND approver_name IS NOT NULL AND signature_key IS NOT NULL)),
  CONSTRAINT asset_verification_rounds_cancelled_ck CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_verification_rounds_number_uq ON asset_verification_rounds (tenant_id, number);
CREATE INDEX IF NOT EXISTS asset_verification_rounds_status_idx ON asset_verification_rounds (tenant_id, status);

CREATE TABLE IF NOT EXISTS asset_verification_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  round_id uuid NOT NULL REFERENCES asset_verification_rounds(id),
  -- An asset frozen at the start, with where it was expected; or an unknown tag (no asset, the scanned text).
  asset_id uuid REFERENCES assets(id),
  tag varchar(40),
  name varchar(200),
  expected_brand_id uuid REFERENCES brands(id),
  expected_location_id uuid REFERENCES locations(id),
  expected_area_id uuid REFERENCES asset_areas(id),
  expected_party_id uuid REFERENCES parties(id),
  expected_department_id uuid REFERENCES asset_departments(id),
  scanned_text varchar(200),
  result varchar(10),
  found_location_id uuid REFERENCES locations(id),
  found_area_id uuid REFERENCES asset_areas(id),
  note varchar(500),
  counted_by uuid REFERENCES users(id),
  counted_at timestamptz,
  decision varchar(16),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  -- The write-off (disposal) or brand transfer entry made when the round closed.
  transaction_id uuid REFERENCES transactions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT asset_verification_items_kind_ck CHECK (
    (asset_id IS NOT NULL AND scanned_text IS NULL AND tag IS NOT NULL AND name IS NOT NULL)
    OR (asset_id IS NULL AND scanned_text IS NOT NULL AND result IS NULL)),
  CONSTRAINT asset_verification_items_result_ck CHECK (result IS NULL OR result IN ('found', 'elsewhere', 'damaged', 'not_found')),
  CONSTRAINT asset_verification_items_found_ck CHECK ((result = 'elsewhere') = (found_location_id IS NOT NULL) OR (result IS NULL AND found_location_id IS NULL)),
  CONSTRAINT asset_verification_items_area_ck CHECK (found_area_id IS NULL OR found_location_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_verification_items_asset_uq ON asset_verification_items (round_id, asset_id) WHERE asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS asset_verification_items_round_idx ON asset_verification_items (round_id);
CREATE INDEX IF NOT EXISTS asset_verification_items_assetid_idx ON asset_verification_items (asset_id);

-- Photos taken of an asset in a round (at most 5 per asset per round, checked by the writer).
ALTER TABLE asset_files ADD COLUMN IF NOT EXISTS round_id uuid REFERENCES asset_verification_rounds(id);
CREATE INDEX IF NOT EXISTS asset_files_round_idx ON asset_files (round_id) WHERE round_id IS NOT NULL;

-- The history gains 'verified' (counted in a closed round) and 'condition' (marked damaged, under repair or good again).
ALTER TABLE asset_events DROP CONSTRAINT IF EXISTS asset_events_kind_ck;
ALTER TABLE asset_events ADD CONSTRAINT asset_events_kind_ck
  CHECK (kind IN ('moved', 'assigned', 'returned', 'accepted', 'retagged', 'photo', 'file', 'note', 'verified', 'condition'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_verification_rounds', 'asset_verification_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- The decisions each result allows (design 13.3); lib/asset-verification.ts holds the same table.
CREATE OR REPLACE FUNCTION coreguard.asset_verification_decision_ok(is_unknown boolean, result text, decision text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN decision IS NULL THEN true
    WHEN is_unknown THEN decision = 'noted'
    WHEN result = 'found' THEN decision = 'confirmed'
    WHEN result = 'elsewhere' THEN decision IN ('update_location', 'leave')
    WHEN result = 'damaged' THEN decision IN ('under_repair', 'keep_using', 'write_off')
    WHEN result = 'not_found' THEN decision IN ('write_off', 'keep_looking')
    ELSE false END
$$;

-- Guard G19 (1): a round starts in counting with this company's scope, moves only counting -> review -> closed (review may go back
-- to counting; counting or review may be cancelled), is never deleted, and never changes once closed or cancelled. It goes to review
-- only when every asset has a result, and closes only when every item is decided and every write-off and move is done.
CREATE OR REPLACE FUNCTION coreguard.trg_g19_rounds() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE bad integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G19', 'a verification round is never deleted; cancel it instead');
  END IF;
  IF (NEW.brand_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM brands WHERE id = NEW.brand_id AND tenant_id = NEW.tenant_id))
     OR EXISTS (SELECT 1 FROM unnest(NEW.location_ids) x WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = x AND l.tenant_id = NEW.tenant_id))
     OR EXISTS (SELECT 1 FROM unnest(NEW.category_ids) x WHERE NOT EXISTS (SELECT 1 FROM asset_categories c WHERE c.id = x AND c.tenant_id = NEW.tenant_id)) THEN
    PERFORM coreguard.fail('G19', 'a verification round covers only this company''s brands, locations and categories');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'counting' THEN PERFORM coreguard.fail('G19', 'a verification round starts in counting'); END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('closed', 'cancelled') THEN
    PERFORM coreguard.fail('G19', 'a closed or cancelled verification round is kept as it was');
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.number <> OLD.number OR NEW.started_on <> OLD.started_on
     OR NEW.started_by IS DISTINCT FROM OLD.started_by OR NEW.created_at <> OLD.created_at
     OR NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.location_ids <> OLD.location_ids OR NEW.category_ids <> OLD.category_ids THEN
    PERFORM coreguard.fail('G19', 'a verification round keeps its number, start and scope');
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'counting' AND NEW.status IN ('review', 'cancelled'))
    OR (OLD.status = 'review' AND NEW.status IN ('counting', 'closed', 'cancelled'))) THEN
    PERFORM coreguard.fail('G19', 'a verification round moves from counting to review to closed');
  END IF;
  IF NEW.status IN ('review', 'closed') AND NEW.status <> OLD.status THEN
    SELECT count(*) INTO bad FROM asset_verification_items WHERE round_id = NEW.id AND asset_id IS NOT NULL AND result IS NULL;
    IF bad > 0 THEN PERFORM coreguard.fail('G19', 'every asset in the round has a result first'); END IF;
  END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN
    SELECT count(*) INTO bad FROM asset_verification_items i
     WHERE i.round_id = NEW.id AND (i.decision IS NULL OR NOT coreguard.asset_verification_decision_ok(i.asset_id IS NULL, i.result, i.decision));
    IF bad > 0 THEN PERFORM coreguard.fail('G19', 'every difference in the round has a decision before it closes'); END IF;
    SELECT count(*) INTO bad FROM asset_verification_items i JOIN assets a ON a.id = i.asset_id
     WHERE i.round_id = NEW.id AND i.decision = 'write_off'
       AND (i.transaction_id IS NULL OR a.status <> 'disposed'
            OR NOT EXISTS (SELECT 1 FROM asset_disposals d WHERE d.asset_id = a.id AND d.kind = 'write_off' AND d.transaction_id = i.transaction_id));
    IF bad > 0 THEN PERFORM coreguard.fail('G19', 'each write-off is posted before the round closes'); END IF;
    SELECT count(*) INTO bad FROM asset_verification_items i JOIN assets a ON a.id = i.asset_id
     WHERE i.round_id = NEW.id AND i.decision = 'update_location'
       AND (a.location_id IS DISTINCT FROM i.found_location_id OR a.area_id IS DISTINCT FROM i.found_area_id);
    IF bad > 0 THEN PERFORM coreguard.fail('G19', 'each asset found elsewhere is moved before the round closes'); END IF;
  END IF;
  RETURN NEW;
END $$;

-- Guard G19 (2): items are never deleted; their asset and frozen copy never change; results change only while counting, decisions
-- and their entries only in review, each decision one its result allows; places and entries are this company's.
CREATE OR REPLACE FUNCTION coreguard.trg_g19_items() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text;
DECLARE t uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G19', 'an asset in a verification round is never removed from it');
  END IF;
  SELECT status INTO st FROM asset_verification_rounds WHERE id = NEW.round_id AND tenant_id = NEW.tenant_id;
  IF st IS NULL THEN PERFORM coreguard.fail('G19', 'the round is not in this company'); END IF;
  IF st IN ('closed', 'cancelled') THEN
    PERFORM coreguard.fail('G19', 'a closed or cancelled verification round is kept as it was');
  END IF;
  t := NEW.tenant_id;
  IF (NEW.asset_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM assets WHERE id = NEW.asset_id AND tenant_id = t))
     OR (NEW.found_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM locations WHERE id = NEW.found_location_id AND tenant_id = t))
     OR (NEW.found_area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM asset_areas WHERE id = NEW.found_area_id AND tenant_id = t AND location_id = NEW.found_location_id))
     OR (NEW.transaction_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions WHERE id = NEW.transaction_id AND tenant_id = t)) THEN
    PERFORM coreguard.fail('G19', 'a verification round names only this company''s assets, places and entries');
  END IF;
  IF NOT coreguard.asset_verification_decision_ok(NEW.asset_id IS NULL, NEW.result, NEW.decision) THEN
    PERFORM coreguard.fail('G19', 'the decision does not fit what was found');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF st <> 'counting' THEN PERFORM coreguard.fail('G19', 'assets are added to a round while it is counted'); END IF;
    IF NEW.decision IS NOT NULL OR NEW.transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G19', 'decisions are taken in review');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.round_id <> OLD.round_id OR NEW.asset_id IS DISTINCT FROM OLD.asset_id
     OR NEW.tag IS DISTINCT FROM OLD.tag OR NEW.name IS DISTINCT FROM OLD.name OR NEW.scanned_text IS DISTINCT FROM OLD.scanned_text
     OR NEW.expected_brand_id IS DISTINCT FROM OLD.expected_brand_id OR NEW.expected_location_id IS DISTINCT FROM OLD.expected_location_id
     OR NEW.expected_area_id IS DISTINCT FROM OLD.expected_area_id OR NEW.expected_party_id IS DISTINCT FROM OLD.expected_party_id
     OR NEW.expected_department_id IS DISTINCT FROM OLD.expected_department_id OR NEW.created_at <> OLD.created_at THEN
    PERFORM coreguard.fail('G19', 'the list frozen at the start of a round is kept');
  END IF;
  IF (NEW.result IS DISTINCT FROM OLD.result OR NEW.found_location_id IS DISTINCT FROM OLD.found_location_id
      OR NEW.found_area_id IS DISTINCT FROM OLD.found_area_id) AND st <> 'counting' THEN
    PERFORM coreguard.fail('G19', 'what was found is entered while the round is counted');
  END IF;
  IF (NEW.decision IS DISTINCT FROM OLD.decision OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id) AND st <> 'review' THEN
    PERFORM coreguard.fail('G19', 'decisions are taken in review');
  END IF;
  IF OLD.transaction_id IS NOT NULL AND NEW.transaction_id IS DISTINCT FROM OLD.transaction_id THEN
    PERFORM coreguard.fail('G19', 'the entry a decision made is kept');
  END IF;
  IF NEW.transaction_id IS NOT NULL AND NEW.decision NOT IN ('write_off', 'update_location') THEN
    PERFORM coreguard.fail('G19', 'only a write-off or a move makes an entry');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g19_rounds ON public.asset_verification_rounds;
CREATE TRIGGER cg_g19_rounds BEFORE INSERT OR UPDATE OR DELETE ON public.asset_verification_rounds
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g19_rounds();
DROP TRIGGER IF EXISTS cg_g19_items ON public.asset_verification_items;
CREATE TRIGGER cg_g19_items BEFORE INSERT OR UPDATE OR DELETE ON public.asset_verification_items
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g19_items();
