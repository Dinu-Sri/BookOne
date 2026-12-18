-- P0a: the access gate (docs/PARTNER_PROGRAMME_DESIGN.md section 6.10; CoreGuard G26 part 8, CG-R10).
-- A company is full, read-only or suspended. One function decides, and the database refuses postings into a company
-- that is not full, whatever the caller. Safe to re-run (every start runs every migration).

-- ---------- Company access state ----------

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS access_reason varchar(30);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS access_note varchar(500);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS access_changed_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS access_changed_by uuid;
COMMENT ON COLUMN tenants.status IS 'active | read_only | suspended | archived (access gate: PARTNER_PROGRAMME_DESIGN.md 6.10)';
COMMENT ON COLUMN tenants.access_reason IS 'Why the company is read-only or suspended: billing | operator | owner_request | abuse | trial_ended | paused | cancelled | baseline';

-- Before P0a, suspending a company also set voided_at, so a suspended owner could not even reach a page to pay or
-- export. Suspension no longer voids; nothing else ever set tenants.voided_at, so this only undoes old suspensions.
UPDATE tenants SET voided_at = NULL WHERE status = 'suspended' AND voided_at IS NOT NULL;

-- Every change of a company's access state, oldest first. Written only by the trigger below; never changed.
CREATE TABLE IF NOT EXISTS public.tenant_access_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  from_status varchar(20),
  to_status varchar(20) NOT NULL,
  reason varchar(30),
  note varchar(500),
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tenant_access_events_tenant_time_idx ON public.tenant_access_events (tenant_id, created_at);
ALTER TABLE public.tenant_access_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_access_events_tenant ON public.tenant_access_events;
CREATE POLICY tenant_access_events_tenant ON public.tenant_access_events
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));

-- The one decision: 'full', 'read_only' or 'suspended'. An unknown company is 'suspended' (fail closed).
-- Archived companies (a sole proprietorship after incorporation) keep their earlier behaviour: 'full'.
CREATE OR REPLACE FUNCTION public.tenant_access_state(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
           WHEN t.id IS NULL THEN 'suspended'
           WHEN t.status = 'read_only' THEN 'read_only'
           WHEN t.status = 'suspended' THEN 'suspended'
           ELSE 'full'
         END
    FROM (SELECT 1) one
    LEFT JOIN public.tenants t ON t.id = p_tenant;
$$;

-- Baseline: companies already read-only or suspended get a first event, so CG-R10 has a start for them.
INSERT INTO public.tenant_access_events (tenant_id, from_status, to_status, reason, note)
SELECT t.id, NULL, t.status, 'baseline', 'State when the access gate was installed'
  FROM tenants t
 WHERE t.status IN ('read_only', 'suspended')
   AND NOT EXISTS (SELECT 1 FROM public.tenant_access_events e WHERE e.tenant_id = t.id);

-- ---------- Guard G26 part 8 ----------

-- G26 (8a): a company's status is one of the known values, and read-only or suspended always says why.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_tenant_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.status IS NULL OR NEW.status NOT IN ('active', 'read_only', 'suspended', 'archived') THEN
    PERFORM coreguard.fail('G26', format('a company''s status is active, read_only, suspended or archived (got %L)', NEW.status));
  END IF;
  IF NEW.status IN ('read_only', 'suspended') AND (NEW.access_reason IS NULL OR NEW.access_reason NOT IN
       ('billing', 'operator', 'owner_request', 'abuse', 'trial_ended', 'paused', 'cancelled', 'baseline')) THEN
    PERFORM coreguard.fail('G26', 'a read-only or suspended company records why (billing, operator, owner_request, abuse, trial_ended, paused or cancelled)');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_tenant_status ON tenants;
CREATE TRIGGER cg_g26_tenant_status BEFORE INSERT OR UPDATE OF status, access_reason ON tenants
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_tenant_status();

-- G26 (8b): every change of status is recorded, by the database itself, so the history cannot be skipped.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_tenant_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('read_only', 'suspended') THEN
      INSERT INTO public.tenant_access_events (tenant_id, from_status, to_status, reason, note, actor_user_id)
      VALUES (NEW.id, NULL, NEW.status, NEW.access_reason, NEW.access_note, NEW.access_changed_by);
    END IF;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.tenant_access_events (tenant_id, from_status, to_status, reason, note, actor_user_id)
    VALUES (NEW.id, OLD.status, NEW.status, NEW.access_reason, NEW.access_note, NEW.access_changed_by);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_tenant_history ON tenants;
CREATE TRIGGER cg_g26_tenant_history AFTER INSERT OR UPDATE OF status ON tenants
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_tenant_history();

-- G26 (8c): the access history is never changed or deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_access_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G26', 'the access history of a company is never changed or deleted');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g26_access_events ON public.tenant_access_events;
CREATE TRIGGER cg_g26_access_events BEFORE UPDATE OR DELETE ON public.tenant_access_events
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_access_events();

-- G26 (8d): nothing is posted into a company that is read-only or suspended: no transaction, journal entry, stock
-- movement, settlement or document. Only the logged maintenance path (archive restore, CoreGuard clean-up) passes.
-- The triggers are named cg_g00_* so they fire before every other guard on these tables (PostgreSQL runs them in name order).
CREATE OR REPLACE FUNCTION coreguard.trg_g26_gate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_state text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  v_state := public.tenant_access_state(NEW.tenant_id);
  IF v_state <> 'full' THEN
    PERFORM coreguard.fail('G26', format('this company is %s, so nothing can be posted in it', replace(v_state, '_', '-')));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g00_gate_transactions ON transactions;
CREATE TRIGGER cg_g00_gate_transactions BEFORE INSERT ON transactions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_gate();
DROP TRIGGER IF EXISTS cg_g00_gate_entries ON journal_entries;
CREATE TRIGGER cg_g00_gate_entries BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_gate();
DROP TRIGGER IF EXISTS cg_g00_gate_movements ON inventory_movements;
CREATE TRIGGER cg_g00_gate_movements BEFORE INSERT ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_gate();
DROP TRIGGER IF EXISTS cg_g00_gate_allocations ON settlement_allocations;
CREATE TRIGGER cg_g00_gate_allocations BEFORE INSERT ON settlement_allocations
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_gate();
DROP TRIGGER IF EXISTS cg_g00_gate_documents ON business_documents;
CREATE TRIGGER cg_g00_gate_documents BEFORE INSERT ON business_documents
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_gate();
