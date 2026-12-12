-- Reconciliation agent (docs/AI_AGENTS_DESIGN.md section 5, roadmap item 9 Release B). Additive and idempotent (runs on every
-- start). The agent only suggests: it writes reconciliation cases that a person confirms in the workbench, proposes saved rules a
-- person saves, and in shadow mode only records what it would have suggested. Guard G24 gains the rules for its suggestions.

-- ---------- Cases the agent suggests ----------

ALTER TABLE bank_reconciliation_cases ADD COLUMN IF NOT EXISTS ai_run_id uuid REFERENCES ai_runs(id);
-- What the agent suggests beyond the case itself: {"kind": "create", "accountCode": "6600"}, {"kind": "group", ...}, a question.
ALTER TABLE bank_reconciliation_cases ADD COLUMN IF NOT EXISTS ai_detail jsonb;
-- The database transaction that wrote the suggestion (set by G24): a person confirms it in a later one.
ALTER TABLE bank_reconciliation_cases ADD COLUMN IF NOT EXISTS ai_xact bigint;
CREATE INDEX IF NOT EXISTS bank_recon_cases_ai_run_idx ON bank_reconciliation_cases (ai_run_id) WHERE ai_run_id IS NOT NULL;
-- The deploy's schema sync may add ai_run_id before this file runs (without the reference): add the reference here.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_recon_cases_ai_run_fk') AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'bank_reconciliation_cases'::regclass AND contype = 'f'
       AND pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (ai_run_id)%') THEN
    ALTER TABLE bank_reconciliation_cases ADD CONSTRAINT bank_recon_cases_ai_run_fk FOREIGN KEY (ai_run_id) REFERENCES ai_runs(id);
  END IF;
END $$;

-- ---------- Runs of the agent ----------

ALTER TABLE ai_runs ADD COLUMN IF NOT EXISTS recon_session_id uuid REFERENCES bank_reconciliation_sessions(id);
-- How far a background run got: {"total": 41, "done": 38, "suggested": 30, "rules": 2}.
ALTER TABLE ai_runs ADD COLUMN IF NOT EXISTS progress jsonb NOT NULL DEFAULT '{}'::jsonb;
-- One reconciliation run per session at a time.
CREATE UNIQUE INDEX IF NOT EXISTS ai_runs_one_recon_uq ON ai_runs (recon_session_id) WHERE status = 'running' AND recon_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_runs_agent_idx ON ai_runs (tenant_id, agent, started_at DESC);

-- Shadow mode: the agent runs and its suggestions are kept here, hidden, to compare with what people confirm.
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS reconcile_shadow boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS ai_recon_shadow (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  run_id uuid NOT NULL REFERENCES ai_runs(id),
  session_id uuid NOT NULL REFERENCES bank_reconciliation_sessions(id),
  kind varchar(20) NOT NULL,
  bank_line_ids uuid[] NOT NULL DEFAULT '{}',
  transaction_ids uuid[] NOT NULL DEFAULT '{}',
  account_code varchar(20),
  strong boolean NOT NULL DEFAULT false,
  explanation varchar(400),
  reason_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_recon_shadow_kind_ck CHECK (kind IN ('match', 'create', 'transfer', 'outstanding', 'duplicate', 'unclear'))
);
CREATE INDEX IF NOT EXISTS ai_recon_shadow_session_idx ON ai_recon_shadow (session_id, created_at DESC);

-- ---------- Saved rules (the agent proposes; a person saves) ----------

CREATE TABLE IF NOT EXISTS bank_reconciliation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- NULL: every bank account of the company.
  bank_account_id uuid REFERENCES accounts(id),
  contains varchar(80) NOT NULL,
  direction varchar(3) NOT NULL,
  account_code varchar(20) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'proposed',
  source varchar(10) NOT NULL DEFAULT 'person',
  ai_run_id uuid REFERENCES ai_runs(id),
  example_count integer NOT NULL DEFAULT 0,
  note varchar(300),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  CONSTRAINT bank_recon_rules_direction_ck CHECK (direction IN ('in', 'out')),
  CONSTRAINT bank_recon_rules_status_ck CHECK (status IN ('proposed', 'active', 'dismissed', 'retired')),
  CONSTRAINT bank_recon_rules_source_ck CHECK (source IN ('ai', 'person') AND (source = 'ai') = (ai_run_id IS NOT NULL)),
  -- A rule works only once a person saved it.
  CONSTRAINT bank_recon_rules_decided_ck CHECK (status = 'proposed' OR decided_by IS NOT NULL),
  CONSTRAINT bank_recon_rules_contains_ck CHECK (length(btrim(contains)) >= 3)
);
CREATE UNIQUE INDEX IF NOT EXISTS bank_recon_rules_open_uq
  ON bank_reconciliation_rules (tenant_id, lower(contains), direction, coalesce(bank_account_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status IN ('proposed', 'active');

-- ---------- Feedback on a suggestion ----------

ALTER TABLE ai_feedback ALTER COLUMN message_id DROP NOT NULL;
ALTER TABLE ai_feedback ADD COLUMN IF NOT EXISTS case_id uuid REFERENCES bank_reconciliation_cases(id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ai_feedback_subject_ck') THEN
    ALTER TABLE ai_feedback ADD CONSTRAINT ai_feedback_subject_ck CHECK ((message_id IS NULL) <> (case_id IS NULL));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS ai_feedback_case_uq ON ai_feedback (case_id, user_id) WHERE case_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_recon_shadow', 'bank_reconciliation_rules'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- ---------- Guard G24 (7) and (8) ----------

-- G24 (7): the AI only suggests. A case with match_method 'ai' names its run and only those do; it is written by a running
-- reconciliation run of the same company and session, as suggested or needs review, with nothing confirmed or posted; it stays an
-- AI suggestion of that run; a person confirms it (confirmed_by), in a later database transaction than the one that wrote it,
-- and an entry is added from it only with that person's confirmation. An agent is not a user, so it can never be confirmed_by.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_ai_cases() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF (NEW.match_method IS NOT DISTINCT FROM 'ai') <> (NEW.ai_run_id IS NOT NULL) THEN
    PERFORM coreguard.fail('G24', 'a case suggested by the AI names its run, and only those do');
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id OR NEW.ai_xact IS DISTINCT FROM OLD.ai_xact
     OR ((OLD.match_method IS NOT DISTINCT FROM 'ai') <> (NEW.match_method IS NOT DISTINCT FROM 'ai'))) THEN
    PERFORM coreguard.fail('G24', 'an AI suggestion stays the suggestion of its run');
  END IF;
  IF NEW.ai_run_id IS NULL THEN
    IF TG_OP = 'INSERT' AND NEW.ai_xact IS NOT NULL THEN
      PERFORM coreguard.fail('G24', 'only an AI suggestion records the step that wrote it');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT tenant_id, agent, status, recon_session_id INTO r FROM ai_runs WHERE id = NEW.ai_run_id;
    IF NOT FOUND OR r.tenant_id <> NEW.tenant_id OR r.agent <> 'reconcile' OR r.recon_session_id IS DISTINCT FROM NEW.session_id THEN
      PERFORM coreguard.fail('G24', 'an AI suggestion comes from a reconciliation run of the same company and session');
    END IF;
    IF r.status <> 'running' THEN
      PERFORM coreguard.fail('G24', 'an AI suggestion is written while its run is running');
    END IF;
    IF NEW.state NOT IN ('suggested', 'needs_review') OR NEW.confirmed_by IS NOT NULL OR NEW.confirmed_at IS NOT NULL
       OR NEW.created_transaction_id IS NOT NULL THEN
      PERFORM coreguard.fail('G24', 'the AI only suggests: its case starts as suggested or needs review, with nothing confirmed or added');
    END IF;
    NEW.ai_xact := txid_current();
    RETURN NEW;
  END IF;

  IF NEW.state = 'confirmed' AND OLD.state IS DISTINCT FROM 'confirmed' THEN
    IF NEW.confirmed_by IS NULL THEN
      PERFORM coreguard.fail('G24', 'a person confirms an AI suggestion');
    END IF;
    IF OLD.ai_xact = txid_current() THEN
      PERFORM coreguard.fail('G24', 'an AI suggestion is confirmed in a later step than the one that wrote it');
    END IF;
  END IF;
  IF NEW.created_transaction_id IS DISTINCT FROM OLD.created_transaction_id AND NEW.created_transaction_id IS NOT NULL
     AND (NEW.state <> 'confirmed' OR NEW.confirmed_by IS NULL) THEN
    PERFORM coreguard.fail('G24', 'an entry is added from an AI suggestion only when a person confirms it');
  END IF;
  RETURN NEW;
END $$;

-- G24 (8): a reconciliation run is the reconcile agent's, for a session of the same company, and keeps that session.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_run_links() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.recon_session_id IS DISTINCT FROM OLD.recon_session_id THEN
      PERFORM coreguard.fail('G24', 'an AI run keeps the reconciliation it works on');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.recon_session_id IS NOT NULL THEN
    IF NEW.agent <> 'reconcile' OR NOT EXISTS (
      SELECT 1 FROM bank_reconciliation_sessions s WHERE s.id = NEW.recon_session_id AND s.tenant_id = NEW.tenant_id) THEN
      PERFORM coreguard.fail('G24', 'a reconciliation run is the reconcile agent''s, on a reconciliation of the same company');
    END IF;
  ELSIF NEW.agent = 'reconcile' THEN
    PERFORM coreguard.fail('G24', 'a reconciliation run names the reconciliation it works on');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g24_ai_cases ON public.bank_reconciliation_cases;
CREATE TRIGGER cg_g24_ai_cases BEFORE INSERT OR UPDATE ON public.bank_reconciliation_cases
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_ai_cases();
DROP TRIGGER IF EXISTS cg_g24_run_links ON public.ai_runs;
CREATE TRIGGER cg_g24_run_links BEFORE INSERT OR UPDATE ON public.ai_runs
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_run_links();
