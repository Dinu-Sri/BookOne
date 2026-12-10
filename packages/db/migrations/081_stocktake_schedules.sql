-- Stocktake Release C2 (docs/STOCKTAKE_DESIGN.md section 13): scheduled and repeating counts, and campaigns (several places
-- counted together). Planning rows only: nothing here posts stock or money, and every count started from them runs through the
-- held, guarded path of Release A/B (G14, G15). Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS stocktake_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name varchar(120) NOT NULL,
  -- Location ids as text; 'none' is stock with no location.
  location_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  count_type varchar(12) NOT NULL DEFAULT 'full',
  category_id uuid REFERENCES inventory_product_categories(id),
  repeat_every varchar(10) NOT NULL DEFAULT 'month',
  next_due varchar(10),
  remind_days integer NOT NULL DEFAULT 3,
  active boolean NOT NULL DEFAULT true,
  note varchar(500),
  created_by uuid REFERENCES users(id),
  last_started_at timestamptz,
  last_campaign_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stocktake_schedules_due_idx ON stocktake_schedules (tenant_id, active, next_due);

CREATE TABLE IF NOT EXISTS stocktake_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  reference varchar(30) NOT NULL,
  name varchar(120) NOT NULL,
  schedule_id uuid REFERENCES stocktake_schedules(id),
  accounting_date varchar(10) NOT NULL,
  started_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stocktake_campaigns_reference_uq ON stocktake_campaigns (tenant_id, reference);

ALTER TABLE stocktake_sessions ADD COLUMN IF NOT EXISTS campaign_id uuid;
CREATE INDEX IF NOT EXISTS stocktake_sessions_campaign_idx ON stocktake_sessions (tenant_id, campaign_id) WHERE campaign_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'stocktake_schedules'::regclass AND conname = 'stocktake_schedules_ck') THEN
    ALTER TABLE stocktake_schedules ADD CONSTRAINT stocktake_schedules_ck CHECK (
      count_type IN ('full', 'category')
      AND (count_type <> 'category' OR category_id IS NOT NULL)
      AND repeat_every IN ('once', 'week', 'month', 'quarter', 'year')
      AND (next_due IS NULL OR next_due ~ '^\d{4}-\d{2}-\d{2}$')
      AND (NOT active OR next_due IS NOT NULL)
      AND remind_days BETWEEN 0 AND 60
      AND jsonb_typeof(location_ids) = 'array' AND jsonb_array_length(location_ids) BETWEEN 1 AND 50
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'stocktake_campaigns'::regclass AND conname = 'stocktake_campaigns_date_ck') THEN
    ALTER TABLE stocktake_campaigns ADD CONSTRAINT stocktake_campaigns_date_ck CHECK (accounting_date ~ '^\d{4}-\d{2}-\d{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'stocktake_sessions'::regclass AND conname = 'stocktake_sessions_campaign_fk') THEN
    ALTER TABLE stocktake_sessions ADD CONSTRAINT stocktake_sessions_campaign_fk FOREIGN KEY (campaign_id) REFERENCES stocktake_campaigns(id);
  END IF;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stocktake_schedules', 'stocktake_campaigns'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) '
        'WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
        t || '_isolation', t);
    END IF;
  END LOOP;
END $$;
