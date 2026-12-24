-- Departments (roadmap item 14, release DP1; docs/DEPARTMENTS_DESIGN.md, guard G32). A department is an optional tag on an income or expense
-- line, beside brand and location. It is not an account and not a place: it holds no money and no stock. Off until a company
-- turns it on. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  code varchar(20),
  name varchar(120) NOT NULL,
  -- One level: a sub-department names its department.
  parent_id uuid REFERENCES public.departments(id),
  status varchar(20) NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS departments_tenant_idx ON public.departments (tenant_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS departments_name_uidx ON public.departments (tenant_id, lower(btrim(name))) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS departments_code_uidx ON public.departments (tenant_id, lower(btrim(code))) WHERE status = 'active' AND code IS NOT NULL;

-- off: no screen shows a department. warn: a form asks before it saves without one. required: a form does not save without one.
CREATE TABLE IF NOT EXISTS public.department_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  mode varchar(20) NOT NULL DEFAULT 'off',
  -- Since when every entry needs one (mode required); check CG-D02 looks at entries from then on.
  required_since timestamptz,
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Added by name: on a real installation the schema push has made the tables already, without checks.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('departments', 'departments_code_check', $c$code IS NULL OR btrim(code) <> ''$c$),
    ('departments', 'departments_name_check', $c$btrim(name) <> ''$c$),
    ('departments', 'departments_status_check', $c$status IN ('active', 'archived')$c$),
    ('department_settings', 'department_settings_mode_check', $c$mode IN ('off', 'optional', 'warn', 'required')$c$)
  ) AS v(tab, con, rule) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || c.tab)::regclass AND conname = c.con) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s)', c.tab, c.con, c.rule);
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.journal_lines ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id);
ALTER TABLE public.business_documents ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id);
ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS default_department_id uuid REFERENCES public.departments(id);
ALTER TABLE public.tenant_memberships ADD COLUMN IF NOT EXISTS default_department_id uuid REFERENCES public.departments(id);
-- An account that always needs a department (salaries, for example), whatever the company's setting, and since when. NULL: it does not.
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS requires_department_since timestamptz;
DO $$ BEGIN
  IF to_regclass('public.business_document_lines') IS NOT NULL THEN
    ALTER TABLE public.business_document_lines ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS cg_jl_department_idx ON public.journal_lines (tenant_id, department_id) WHERE department_id IS NOT NULL;

-- G32, the list: same company, one level, never deleted; a department with sub-departments in use stays in use.
CREATE OR REPLACE FUNCTION coreguard.trg_g32_departments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE p departments%ROWTYPE;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G32', 'a department is archived, not deleted'); END IF;
  IF TG_OP = 'UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    PERFORM coreguard.fail('G32', 'a department stays with its company');
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT * INTO p FROM departments WHERE id = NEW.parent_id;
    IF p.tenant_id IS DISTINCT FROM NEW.tenant_id THEN PERFORM coreguard.fail('G32', 'the main department belongs to another company'); END IF;
    IF NEW.parent_id = NEW.id OR p.parent_id IS NOT NULL OR EXISTS (SELECT 1 FROM departments c WHERE c.parent_id = NEW.id) THEN
      PERFORM coreguard.fail('G32', 'sub-departments go one level deep');
    END IF;
    IF NEW.status = 'active' AND p.status <> 'active' THEN PERFORM coreguard.fail('G32', 'the main department is archived'); END IF;
  END IF;
  IF NEW.status = 'archived' AND EXISTS (SELECT 1 FROM departments c WHERE c.parent_id = NEW.id AND c.status = 'active') THEN
    PERFORM coreguard.fail('G32', 'archive its sub-departments first');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g32_departments ON public.departments;
CREATE TRIGGER cg_g32_departments BEFORE INSERT OR UPDATE OR DELETE ON public.departments FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_departments();

-- G32, the ledger: only on income and expenses, of the same company, in use on the day it is posted, and fixed afterwards.
CREATE OR REPLACE FUNCTION coreguard.trg_g32_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE d departments%ROWTYPE; v_type text; v_code text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.department_id IS DISTINCT FROM OLD.department_id THEN
      PERFORM coreguard.fail('G32', format('journal line %s is posted; its department cannot change', OLD.id));
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO d FROM departments WHERE id = NEW.department_id;
  IF d.tenant_id IS DISTINCT FROM NEW.tenant_id THEN PERFORM coreguard.fail('G32', 'the department belongs to another company'); END IF;
  -- A reversal mirrors its entry, also when the department was archived or the account changed since.
  IF EXISTS (SELECT 1 FROM journal_entries je JOIN transactions t ON t.id = je.transaction_id
              WHERE je.id = NEW.journal_entry_id AND t.reverses_transaction_id IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  SELECT type, code INTO v_type, v_code FROM accounts WHERE id = NEW.account_id;
  IF v_type NOT IN ('revenue', 'income', 'expense') THEN
    PERFORM coreguard.fail('G32', format('account %s is not income or an expense, so it has no department', v_code));
  END IF;
  IF d.status <> 'active' THEN PERFORM coreguard.fail('G32', format('the department "%s" is archived', d.name)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g32_lines ON public.journal_lines;
CREATE TRIGGER cg_g32_lines BEFORE INSERT ON public.journal_lines FOR EACH ROW WHEN (NEW.department_id IS NOT NULL) EXECUTE FUNCTION coreguard.trg_g32_lines();
DROP TRIGGER IF EXISTS cg_g32_lines_fixed ON public.journal_lines;
CREATE TRIGGER cg_g32_lines_fixed BEFORE UPDATE OF department_id ON public.journal_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_lines();

-- G32, everything that only names a department: the column is the trigger's argument.
CREATE OR REPLACE FUNCTION coreguard.trg_g32_refs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE v_id uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
  IF v_id IS NOT NULL AND coreguard.maintenance_reason() IS NULL
     AND NOT EXISTS (SELECT 1 FROM departments d WHERE d.id = v_id AND d.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G32', 'the department belongs to another company');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g32_documents ON public.business_documents;
CREATE TRIGGER cg_g32_documents BEFORE INSERT OR UPDATE OF department_id, tenant_id ON public.business_documents FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_refs('department_id');
DROP TRIGGER IF EXISTS cg_g32_locations ON public.locations;
CREATE TRIGGER cg_g32_locations BEFORE INSERT OR UPDATE OF default_department_id, tenant_id ON public.locations FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_refs('default_department_id');
DROP TRIGGER IF EXISTS cg_g32_memberships ON public.tenant_memberships;
CREATE TRIGGER cg_g32_memberships BEFORE INSERT OR UPDATE OF default_department_id, tenant_id ON public.tenant_memberships FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_refs('default_department_id');
DO $$ BEGIN
  IF to_regclass('public.business_document_lines') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS cg_g32_document_lines ON public.business_document_lines;
    CREATE TRIGGER cg_g32_document_lines BEFORE INSERT OR UPDATE OF department_id, tenant_id ON public.business_document_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g32_refs('department_id');
  END IF;
END $$;

-- Company data: each company sees only its own.
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS departments_isolation ON public.departments;
CREATE POLICY departments_isolation ON public.departments USING (tenant_id::text = current_setting('app.current_tenant_id', true));
ALTER TABLE public.department_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS department_settings_isolation ON public.department_settings;
CREATE POLICY department_settings_isolation ON public.department_settings USING (tenant_id::text = current_setting('app.current_tenant_id', true));
