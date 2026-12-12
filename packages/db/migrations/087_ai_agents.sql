-- BookOne's built-in AI (docs/AI_AGENTS_DESIGN.md, roadmap item 9, Release A): the platform's providers, model catalog and
-- defaults (Control Room → AI), and per company the AI settings, chat sessions and messages, agent runs and their steps,
-- feedback and monthly usage. Guard G24 keeps the record of what the AI did as it happened. Additive and idempotent (runs on
-- every start). Release B adds the reconciliation agent's columns on bank_reconciliation_cases.

-- ---------- Platform (no company; written only by platform admins through Control Room → AI) ----------

CREATE TABLE IF NOT EXISTS platform_ai_providers (
  provider varchar(20) PRIMARY KEY,
  adapter varchar(30) NOT NULL,
  display_name varchar(80) NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  base_url varchar(300) NOT NULL,
  -- The API key, encrypted with AES-256-GCM under PLATFORM_SECRETS_KEY (server environment). The plain key is never stored.
  key_ciphertext bytea,
  key_nonce bytea,
  key_tag bytea,
  key_last4 varchar(4),
  key_set_at timestamptz,
  key_set_by uuid REFERENCES users(id),
  data_location varchar(160) NOT NULL,
  retention_note varchar(400) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT platform_ai_providers_ck CHECK (provider IN ('anthropic', 'openai', 'deepseek', 'openrouter')
    AND adapter IN ('anthropic', 'openai_compatible'))
);

CREATE TABLE IF NOT EXISTS platform_ai_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider varchar(20) NOT NULL REFERENCES platform_ai_providers(provider),
  model_id varchar(160) NOT NULL,
  display_name varchar(120) NOT NULL,
  -- USD per million tokens.
  price_input numeric(12, 4) NOT NULL,
  price_output numeric(12, 4) NOT NULL,
  price_cache_read numeric(12, 4) NOT NULL DEFAULT 0,
  price_cache_write numeric(12, 4) NOT NULL DEFAULT 0,
  context_tokens integer NOT NULL,
  max_output_tokens integer NOT NULL DEFAULT 16000,
  supports_tools boolean NOT NULL DEFAULT true,
  -- Adapter options: {"refusal_fallback": "default"} on Anthropic models that offer it, {"effort": "low"}, and
  -- {"long_price": {"above_tokens": n, "input": x, "output": y}} where a long prompt costs more (Claude Haiku 5.5).
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Roles this model passed the evals for: main, light, deep, reconcile.
  approved_roles text[] NOT NULL DEFAULT '{}',
  approved_at timestamptz,
  approved_by uuid REFERENCES users(id),
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT platform_ai_models_prices_ck CHECK (price_input >= 0 AND price_output >= 0 AND price_cache_read >= 0 AND price_cache_write >= 0
    AND context_tokens > 0 AND max_output_tokens > 0),
  CONSTRAINT platform_ai_models_roles_ck CHECK (approved_roles <@ ARRAY['main', 'light', 'deep', 'reconcile']::text[])
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_ai_models_uq ON platform_ai_models (provider, model_id);

CREATE TABLE IF NOT EXISTS platform_ai_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  -- The platform switch: off turns AI off for every company.
  enabled boolean NOT NULL DEFAULT true,
  -- {"main": ["<model id>", ...fallbacks], "light": [...], "deep": [...], "reconcile": [...]}
  roles jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Monthly AI budget per plan in LKR: {"default": 5000, "<plan>": n}.
  plan_budgets jsonb NOT NULL DEFAULT '{"default": 5000}'::jsonb,
  usd_to_lkr numeric(12, 4) NOT NULL DEFAULT 300,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT platform_ai_settings_one_ck CHECK (id = 1),
  CONSTRAINT platform_ai_settings_rate_ck CHECK (usd_to_lkr > 0)
);

INSERT INTO platform_ai_providers (provider, adapter, display_name, enabled, base_url, data_location, retention_note) VALUES
  ('anthropic', 'anthropic', 'Anthropic', true, 'https://api.anthropic.com', 'United States',
   'Anthropic''s commercial terms: API data is not used for training. See the provider''s data retention terms.'),
  ('openai', 'openai_compatible', 'OpenAI', false, 'https://api.openai.com/v1', 'United States',
   'See OpenAI''s API data usage and retention terms.'),
  ('deepseek', 'openai_compatible', 'DeepSeek', false, 'https://api.deepseek.com', 'China',
   'Requests are processed in China. See DeepSeek''s terms before turning it on.'),
  ('openrouter', 'openai_compatible', 'OpenRouter', false, 'https://openrouter.ai/api/v1', 'Depends on the model''s host',
   'OpenRouter passes each request to the company that hosts the chosen model. See its terms and the host''s.')
ON CONFLICT (provider) DO NOTHING;

-- Anthropic models (prices: USD per million tokens; cache write is 1.25 x input for the 5-minute cache).
INSERT INTO platform_ai_models (provider, model_id, display_name, price_input, price_output, price_cache_read, price_cache_write,
    context_tokens, max_output_tokens, options, approved_roles, approved_at) VALUES
  ('anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 2.0000, 10.0000, 0.1000, 2.5000, 1000000, 64000,
   '{"refusal_fallback": "default"}'::jsonb, ARRAY['main', 'reconcile'], now()),
  ('anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 0.1000, 0.5000, 0.0100, 0.1250, 1000000, 16000,
   '{"long_price": {"above_tokens": 100000, "input": 0.5, "output": 2.5}}'::jsonb, ARRAY['light'], now()),
  ('anthropic', 'claude-opus-5-5', 'Claude Opus 5.5', 4.0000, 20.0000, 0.2000, 5.0000, 1000000, 64000,
   '{"refusal_fallback": "default"}'::jsonb, ARRAY['deep'], now())
ON CONFLICT (provider, model_id) DO NOTHING;

INSERT INTO platform_ai_settings (id, roles)
SELECT 1, jsonb_build_object(
  'main', jsonb_build_array((SELECT id FROM platform_ai_models WHERE provider = 'anthropic' AND model_id = 'claude-sonnet-5-5')),
  'light', jsonb_build_array((SELECT id FROM platform_ai_models WHERE provider = 'anthropic' AND model_id = 'claude-haiku-5-5')),
  'deep', jsonb_build_array((SELECT id FROM platform_ai_models WHERE provider = 'anthropic' AND model_id = 'claude-opus-5-5')),
  'reconcile', jsonb_build_array((SELECT id FROM platform_ai_models WHERE provider = 'anthropic' AND model_id = 'claude-sonnet-5-5')))
ON CONFLICT (id) DO NOTHING;

-- ---------- Per company ----------

CREATE TABLE IF NOT EXISTS ai_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id),
  enabled boolean NOT NULL DEFAULT true,
  ask_books_enabled boolean NOT NULL DEFAULT true,
  reconcile_enabled boolean NOT NULL DEFAULT true,
  reconcile_after_import boolean NOT NULL DEFAULT false,
  -- Days a chat is kept after its last activity; NULL keeps chats.
  retention_days integer DEFAULT 90,
  -- Monthly limit in LKR: set by the super admin for this company (else the plan's), and lowered by the owner if they wish.
  platform_budget_lkr numeric(14, 2),
  owner_budget_lkr numeric(14, 2),
  -- Roles that differ from the platform defaults: {"main": ["<model id>", ...]}. Approved models only (G24).
  roles jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider_notice_at timestamptz,
  provider_notice_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id),
  CONSTRAINT ai_settings_values_ck CHECK ((retention_days IS NULL OR retention_days BETWEEN 1 AND 3650)
    AND (platform_budget_lkr IS NULL OR platform_budget_lkr >= 0) AND (owner_budget_lkr IS NULL OR owner_budget_lkr >= 0))
);

CREATE TABLE IF NOT EXISTS ai_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  kind varchar(10) NOT NULL DEFAULT 'chat',
  title varchar(200) NOT NULL DEFAULT 'New chat',
  -- The screen or record the chat was started from: {"path": "/reports/trial-balance", "label": "..."}.
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  pinned boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_sessions_kind_ck CHECK (kind IN ('chat', 'task'))
);
CREATE INDEX IF NOT EXISTS ai_sessions_user_idx ON ai_sessions (tenant_id, user_id, last_activity_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES ai_sessions(id),
  seq integer NOT NULL,
  role varchar(10) NOT NULL,
  -- Content blocks: text, tool chips, cards; for the model history, the provider-neutral blocks (docs section 8.4).
  content jsonb NOT NULL,
  run_id uuid,
  provider varchar(20),
  model varchar(160),
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_messages_role_ck CHECK (role IN ('user', 'assistant', 'tool')),
  CONSTRAINT ai_messages_tokens_ck CHECK (input_tokens >= 0 AND output_tokens >= 0 AND seq >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_messages_seq_uq ON ai_messages (session_id, seq);

CREATE TABLE IF NOT EXISTS ai_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid REFERENCES ai_sessions(id),
  agent varchar(40) NOT NULL,
  trigger varchar(20) NOT NULL DEFAULT 'chat',
  -- Who the agent acts as (the signed-in user, or bookone-agent:<agent>) and who started it.
  principal varchar(80) NOT NULL,
  started_by uuid NOT NULL REFERENCES users(id),
  status varchar(20) NOT NULL DEFAULT 'running',
  steps integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost_usd numeric(14, 6) NOT NULL DEFAULT 0,
  cost_lkr numeric(14, 2) NOT NULL DEFAULT 0,
  provider varchar(20),
  model varchar(160),
  fallbacks integer NOT NULL DEFAULT 0,
  error varchar(500),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT ai_runs_status_ck CHECK (status IN ('running', 'done', 'stopped', 'failed', 'over_budget')),
  CONSTRAINT ai_runs_trigger_ck CHECK (trigger IN ('chat', 'button', 'import', 'schedule')),
  CONSTRAINT ai_runs_finished_ck CHECK ((status = 'running') = (finished_at IS NULL))
);
CREATE INDEX IF NOT EXISTS ai_runs_tenant_idx ON ai_runs (tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS ai_runs_session_idx ON ai_runs (session_id) WHERE session_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ai_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  run_id uuid NOT NULL REFERENCES ai_runs(id),
  step_no integer NOT NULL,
  kind varchar(10) NOT NULL,
  tool varchar(80),
  input_summary jsonb,
  result_summary varchar(1000),
  result_hash varchar(64),
  provider varchar(20),
  model varchar(160),
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  duration_ms integer NOT NULL DEFAULT 0,
  error varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_steps_kind_ck CHECK (kind IN ('model', 'tool')),
  CONSTRAINT ai_steps_tool_ck CHECK ((kind = 'tool') = (tool IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_steps_no_uq ON ai_steps (run_id, step_no);

CREATE TABLE IF NOT EXISTS ai_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  message_id uuid NOT NULL REFERENCES ai_messages(id),
  user_id uuid NOT NULL REFERENCES users(id),
  rating smallint NOT NULL,
  reason varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_feedback_rating_ck CHECK (rating IN (-1, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_feedback_uq ON ai_feedback (message_id, user_id);

CREATE TABLE IF NOT EXISTS ai_usage_month (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  month varchar(7) NOT NULL,
  agent varchar(40) NOT NULL,
  calls integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost_usd numeric(14, 6) NOT NULL DEFAULT 0,
  cost_lkr numeric(14, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, month, agent),
  CONSTRAINT ai_usage_month_ck CHECK (month ~ '^\d{4}-\d{2}$')
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings', 'ai_sessions', 'ai_messages', 'ai_runs', 'ai_steps', 'ai_feedback', 'ai_usage_month'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_isolation') THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)
           WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)', t || '_isolation', t);
    END IF;
  END LOOP;
END $$;

-- ---------- Guard G24 ----------

-- A role list names only models approved for that role and not retired: {"main": ["<id>", ...], ...}.
CREATE OR REPLACE FUNCTION coreguard.g24_roles_ok(roles jsonb, what text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  r text;
  m text;
BEGIN
  IF roles IS NULL OR jsonb_typeof(roles) <> 'object' THEN
    PERFORM coreguard.fail('G24', what || ': the AI roles are a list per role');
  END IF;
  FOR r IN SELECT jsonb_object_keys(roles) LOOP
    IF r NOT IN ('main', 'light', 'deep', 'reconcile') THEN
      PERFORM coreguard.fail('G24', what || ': unknown AI role ' || r);
    END IF;
    IF jsonb_typeof(roles -> r) <> 'array' OR jsonb_array_length(roles -> r) = 0 THEN
      PERFORM coreguard.fail('G24', what || ': each AI role names at least one model');
    END IF;
    FOR m IN SELECT jsonb_array_elements_text(roles -> r) LOOP
      IF m !~ '^[0-9a-f-]{36}$' OR NOT EXISTS (
          SELECT 1 FROM platform_ai_models x WHERE x.id = m::uuid AND r = ANY (x.approved_roles) AND x.retired_at IS NULL) THEN
        PERFORM coreguard.fail('G24', what || ': the ' || r || ' role uses only models approved for it');
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- G24 (1): role lists, on the platform defaults and on a company's overrides.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_roles() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'platform_ai_settings' THEN
    PERFORM coreguard.g24_roles_ok(NEW.roles, 'platform AI defaults');
    IF NOT (NEW.roles ? 'main' AND NEW.roles ? 'light') THEN
      PERFORM coreguard.fail('G24', 'platform AI defaults: the main and light roles always have a model');
    END IF;
  ELSE
    PERFORM coreguard.g24_roles_ok(NEW.roles, 'company AI settings');
  END IF;
  RETURN NEW;
END $$;

-- G24 (2): a model keeps a role, and stays in service, while a default or a company uses it for that role.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_models() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r text;
  gone text[];
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' OR NEW.retired_at IS NOT NULL THEN
    gone := OLD.approved_roles;
  ELSE
    gone := ARRAY(SELECT unnest(OLD.approved_roles) EXCEPT SELECT unnest(NEW.approved_roles));
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.provider <> OLD.provider OR NEW.model_id <> OLD.model_id) THEN
    PERFORM coreguard.fail('G24', 'a catalog model keeps its provider and model id; add a new model instead');
  END IF;
  FOREACH r IN ARRAY coalesce(gone, '{}') LOOP
    IF EXISTS (SELECT 1 FROM platform_ai_settings s WHERE s.roles -> r ? OLD.id::text)
       OR EXISTS (SELECT 1 FROM ai_settings s WHERE s.roles -> r ? OLD.id::text) THEN
      PERFORM coreguard.fail('G24', 'this model is in use for the ' || r || ' role; choose another model there first');
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- G24 (3): a provider key is kept only encrypted: ciphertext, nonce and tag together, and at most its last four characters.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_providers() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NOT ((NEW.key_ciphertext IS NULL AND NEW.key_nonce IS NULL AND NEW.key_tag IS NULL AND NEW.key_last4 IS NULL)
       OR (NEW.key_ciphertext IS NOT NULL AND NEW.key_nonce IS NOT NULL AND NEW.key_tag IS NOT NULL
           AND length(NEW.key_nonce) = 12 AND length(NEW.key_tag) = 16 AND length(NEW.key_ciphertext) >= 8
           AND NEW.key_last4 IS NOT NULL AND length(NEW.key_last4) <= 4)) THEN
    PERFORM coreguard.fail('G24', 'a provider key is stored only encrypted, with at most its last four characters shown');
  END IF;
  IF (NEW.provider = 'anthropic') <> (NEW.adapter = 'anthropic') THEN
    PERFORM coreguard.fail('G24', 'Anthropic uses the Anthropic adapter; the other providers use the OpenAI-compatible one');
  END IF;
  RETURN NEW;
END $$;

-- G24 (4): messages and steps are written once. A message is removed only with its archived chat (retention), and belongs to
-- that chat's company; a step belongs to its run's company and is added only while the run is running.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_messages() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM coreguard.fail('G24', 'an AI message is kept as it was written');
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM ai_sessions s WHERE s.id = OLD.session_id AND s.archived_at IS NOT NULL) THEN
      PERFORM coreguard.fail('G24', 'AI messages are removed only with their archived chat');
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM ai_sessions s WHERE s.id = NEW.session_id AND s.tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G24', 'an AI message belongs to a chat of the same company');
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g24_steps() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G24', 'an AI step is kept as it was recorded');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = NEW.run_id AND r.tenant_id = NEW.tenant_id AND r.status = 'running') THEN
    PERFORM coreguard.fail('G24', 'an AI step is added to a running run of the same company');
  END IF;
  RETURN NEW;
END $$;

-- G24 (5): a run starts running and finishes once; a finished run never changes; its counts only grow; never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_runs() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G24', 'AI runs are kept');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'running' THEN PERFORM coreguard.fail('G24', 'an AI run starts as running'); END IF;
    IF NEW.session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_sessions s WHERE s.id = NEW.session_id AND s.tenant_id = NEW.tenant_id) THEN
      PERFORM coreguard.fail('G24', 'an AI run belongs to a chat of the same company');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'running' THEN
    PERFORM coreguard.fail('G24', 'a finished AI run is kept as it finished');
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.agent <> OLD.agent OR NEW.principal <> OLD.principal OR NEW.started_by <> OLD.started_by
     OR NEW.started_at <> OLD.started_at OR NEW.session_id IS DISTINCT FROM OLD.session_id THEN
    PERFORM coreguard.fail('G24', 'an AI run keeps who started it, for whom and when');
  END IF;
  IF NEW.steps < OLD.steps OR NEW.input_tokens < OLD.input_tokens OR NEW.output_tokens < OLD.output_tokens
     OR NEW.cache_read_tokens < OLD.cache_read_tokens OR NEW.cache_write_tokens < OLD.cache_write_tokens
     OR NEW.cost_usd < OLD.cost_usd OR NEW.cost_lkr < OLD.cost_lkr OR NEW.fallbacks < OLD.fallbacks THEN
    PERFORM coreguard.fail('G24', 'an AI run''s steps, tokens and cost only grow');
  END IF;
  RETURN NEW;
END $$;

-- G24 (6): a month's AI usage only grows and is never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g24_usage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G24', 'AI usage is kept for the bill and the budget');
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id <> OLD.tenant_id OR NEW.month <> OLD.month OR NEW.agent <> OLD.agent
     OR NEW.calls < OLD.calls OR NEW.input_tokens < OLD.input_tokens OR NEW.output_tokens < OLD.output_tokens
     OR NEW.cache_read_tokens < OLD.cache_read_tokens OR NEW.cache_write_tokens < OLD.cache_write_tokens
     OR NEW.cost_usd < OLD.cost_usd OR NEW.cost_lkr < OLD.cost_lkr) THEN
    PERFORM coreguard.fail('G24', 'AI usage for a month only grows');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g24_platform_roles ON public.platform_ai_settings;
CREATE TRIGGER cg_g24_platform_roles BEFORE INSERT OR UPDATE ON public.platform_ai_settings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_roles();
DROP TRIGGER IF EXISTS cg_g24_company_roles ON public.ai_settings;
CREATE TRIGGER cg_g24_company_roles BEFORE INSERT OR UPDATE ON public.ai_settings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_roles();
DROP TRIGGER IF EXISTS cg_g24_models ON public.platform_ai_models;
CREATE TRIGGER cg_g24_models BEFORE INSERT OR UPDATE OR DELETE ON public.platform_ai_models
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_models();
DROP TRIGGER IF EXISTS cg_g24_providers ON public.platform_ai_providers;
CREATE TRIGGER cg_g24_providers BEFORE INSERT OR UPDATE ON public.platform_ai_providers
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_providers();
DROP TRIGGER IF EXISTS cg_g24_messages ON public.ai_messages;
CREATE TRIGGER cg_g24_messages BEFORE INSERT OR UPDATE OR DELETE ON public.ai_messages
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_messages();
DROP TRIGGER IF EXISTS cg_g24_steps ON public.ai_steps;
CREATE TRIGGER cg_g24_steps BEFORE INSERT OR UPDATE OR DELETE ON public.ai_steps
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_steps();
DROP TRIGGER IF EXISTS cg_g24_runs ON public.ai_runs;
CREATE TRIGGER cg_g24_runs BEFORE INSERT OR UPDATE OR DELETE ON public.ai_runs
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_runs();
DROP TRIGGER IF EXISTS cg_g24_usage ON public.ai_usage_month;
CREATE TRIGGER cg_g24_usage BEFORE INSERT OR UPDATE OR DELETE ON public.ai_usage_month
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g24_usage();
