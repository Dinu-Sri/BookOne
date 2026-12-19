-- Two-factor sign-in (docs/PARTNER_PROGRAMME_DESIGN.md 19.1, 19.3, 7.13; roadmap item 12, release P0 two-factor).
--
-- A person (a Better Auth login) can add an authenticator app (TOTP). Then every sign-in session, by password or Google,
-- must also give a code from the app or one of ten recovery codes before BookOne opens. Control Room operators must use it.
-- The app's secret is stored encrypted (AES-256-GCM, key from the environment, never in the database); recovery codes are
-- stored as keyed hashes and work once. Only the platform login reads or writes these tables: row-level security is on with
-- no policy, so a company connection sees nothing.
-- Idempotent: it runs on every start.

CREATE TABLE IF NOT EXISTS public.auth_user_mfa (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  method varchar(20) NOT NULL DEFAULT 'totp',
  -- v1.<iv>.<tag>.<ciphertext>, base64url: AES-256-GCM of the base32 secret.
  secret_enc text NOT NULL,
  -- pending (added, not yet confirmed with a code) -> active -> disabled; pending -> disabled. Disabled is final.
  status varchar(20) NOT NULL DEFAULT 'pending',
  -- The last 30-second step a code was accepted for: a code is never accepted twice.
  last_step bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  enabled_at timestamptz,
  disabled_at timestamptz,
  disabled_by text,
  disabled_reason text,
  CONSTRAINT auth_user_mfa_method_ck CHECK (method IN ('totp')),
  CONSTRAINT auth_user_mfa_status_ck CHECK (status IN ('pending', 'active', 'disabled')),
  CONSTRAINT auth_user_mfa_secret_ck CHECK (secret_enc ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  CONSTRAINT auth_user_mfa_enabled_ck CHECK ((status = 'pending') = (enabled_at IS NULL) OR status = 'disabled'),
  CONSTRAINT auth_user_mfa_disabled_ck CHECK (
    (status = 'disabled') = (disabled_at IS NOT NULL) AND (status <> 'disabled' OR length(trim(coalesce(disabled_reason, ''))) > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_user_mfa_live_uq ON public.auth_user_mfa (user_id) WHERE status <> 'disabled';
CREATE INDEX IF NOT EXISTS auth_user_mfa_user_idx ON public.auth_user_mfa (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.auth_mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mfa_id uuid NOT NULL REFERENCES public.auth_user_mfa(id) ON DELETE CASCADE,
  -- HMAC-SHA256 of the normalised code, hex.
  code_hash char(64) NOT NULL,
  -- A new set replaces the old one: the old codes are retired, never deleted.
  retired_at timestamptz,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_mfa_recovery_codes_hash_ck CHECK (code_hash ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_mfa_recovery_codes_uq ON public.auth_mfa_recovery_codes (mfa_id, code_hash);

-- A sign-in session that gave its second factor. Deleted with the session.
CREATE TABLE IF NOT EXISTS public.auth_session_mfa (
  session_id text PRIMARY KEY REFERENCES public.auth_sessions(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  mfa_id uuid NOT NULL REFERENCES public.auth_user_mfa(id) ON DELETE CASCADE,
  method varchar(20) NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_session_mfa_method_ck CHECK (method IN ('totp', 'recovery', 'enrolment'))
);

-- Every code tried, to slow guessing: five wrong codes in 15 minutes stop further tries for 15 minutes.
CREATE TABLE IF NOT EXISTS public.auth_mfa_attempts (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  ok boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_mfa_attempts_user_idx ON public.auth_mfa_attempts (user_id, at DESC);

ALTER TABLE public.auth_user_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_session_mfa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_mfa_attempts ENABLE ROW LEVEL SECURITY;

-- The rules a second factor keeps, whoever writes.
CREATE OR REPLACE FUNCTION public.trg_auth_user_mfa() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.enabled_at IS NOT NULL OR NEW.last_step <> 0 THEN
      RAISE EXCEPTION 'two-factor: a new authenticator starts pending' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.secret_enc IS DISTINCT FROM OLD.secret_enc
     OR NEW.method IS DISTINCT FROM OLD.method OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'two-factor: an authenticator keeps its person and secret; add a new one' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'disabled' THEN
    RAISE EXCEPTION 'two-factor: a turned-off authenticator stays off' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'pending' THEN
    RAISE EXCEPTION 'two-factor: an active authenticator is never pending again' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.enabled_at IS NOT NULL AND NEW.enabled_at IS DISTINCT FROM OLD.enabled_at THEN
    RAISE EXCEPTION 'two-factor: the day it was turned on is kept' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.last_step < OLD.last_step THEN
    RAISE EXCEPTION 'two-factor: a code is never accepted twice' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_user_mfa_rules ON public.auth_user_mfa;
CREATE TRIGGER auth_user_mfa_rules BEFORE INSERT OR UPDATE ON public.auth_user_mfa
  FOR EACH ROW EXECUTE FUNCTION public.trg_auth_user_mfa();

CREATE OR REPLACE FUNCTION public.trg_auth_mfa_recovery_codes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.used_at IS NOT NULL OR NEW.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'two-factor: a new recovery code is unused' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.mfa_id IS DISTINCT FROM OLD.mfa_id OR NEW.code_hash IS DISTINCT FROM OLD.code_hash OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'two-factor: a recovery code keeps its value' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN
    RAISE EXCEPTION 'two-factor: a recovery code works once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
    RAISE EXCEPTION 'two-factor: a retired recovery code stays retired' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.retired_at IS NOT NULL AND OLD.used_at IS NULL AND NEW.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'two-factor: a retired recovery code no longer works' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_mfa_recovery_codes_rules ON public.auth_mfa_recovery_codes;
CREATE TRIGGER auth_mfa_recovery_codes_rules BEFORE INSERT OR UPDATE ON public.auth_mfa_recovery_codes
  FOR EACH ROW EXECUTE FUNCTION public.trg_auth_mfa_recovery_codes();

CREATE OR REPLACE FUNCTION public.trg_auth_session_mfa() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'two-factor: a session''s second factor is recorded once' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_sessions s WHERE s.id = NEW.session_id AND s."userId" = NEW.user_id) THEN
    RAISE EXCEPTION 'two-factor: the session belongs to someone else' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_user_mfa m WHERE m.id = NEW.mfa_id AND m.user_id = NEW.user_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'two-factor: only a person''s active authenticator confirms a session' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_session_mfa_rules ON public.auth_session_mfa;
CREATE TRIGGER auth_session_mfa_rules BEFORE INSERT OR UPDATE ON public.auth_session_mfa
  FOR EACH ROW EXECUTE FUNCTION public.trg_auth_session_mfa();

-- Turning an authenticator off ends what it confirmed: every session it confirmed must give a new code (or sign in again).
CREATE OR REPLACE FUNCTION public.trg_auth_user_mfa_disabled() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.auth_session_mfa WHERE mfa_id = NEW.id;
  UPDATE public.auth_mfa_recovery_codes SET retired_at = now() WHERE mfa_id = NEW.id AND retired_at IS NULL AND used_at IS NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_user_mfa_disabled ON public.auth_user_mfa;
CREATE TRIGGER auth_user_mfa_disabled AFTER UPDATE ON public.auth_user_mfa
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'disabled')
  EXECUTE FUNCTION public.trg_auth_user_mfa_disabled();
