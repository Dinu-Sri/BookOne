-- 101: two-factor sign-in policy for Control Room operators (owner decision 2026-12-19, after v2.76.0).
-- A Control Room setting turns the operator requirement on (default) or off, and an operator without an authenticator may
-- press "Skip for now" during a grace period (default 7 days from their first prompt), one session at a time.
-- Idempotent: runs on every start.

CREATE TABLE IF NOT EXISTS public.auth_mfa_policy (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  operators_required boolean NOT NULL DEFAULT true,
  grace_days integer NOT NULL DEFAULT 7 CHECK (grace_days BETWEEN 0 AND 30),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO public.auth_mfa_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- When an operator was first asked to set up two-factor: the grace period counts from here and never restarts.
CREATE TABLE IF NOT EXISTS public.auth_mfa_prompts (
  user_id text PRIMARY KEY REFERENCES public.auth_users(id) ON DELETE CASCADE,
  first_prompted_at timestamptz NOT NULL DEFAULT now()
);

-- A session whose operator chose "Skip for now".
CREATE TABLE IF NOT EXISTS public.auth_session_mfa_skips (
  session_id text PRIMARY KEY REFERENCES public.auth_sessions(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  skipped_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.auth_mfa_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_mfa_prompts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_session_mfa_skips ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.auth_mfa_policy_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'two-factor: the policy is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_mfa_policy_rules ON public.auth_mfa_policy;
CREATE TRIGGER auth_mfa_policy_rules BEFORE UPDATE OR DELETE ON public.auth_mfa_policy
  FOR EACH ROW EXECUTE FUNCTION public.auth_mfa_policy_rules();

CREATE OR REPLACE FUNCTION public.auth_mfa_prompts_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'two-factor: the first prompt is kept, so the grace period never restarts' USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS auth_mfa_prompts_rules ON public.auth_mfa_prompts;
CREATE TRIGGER auth_mfa_prompts_rules BEFORE UPDATE ON public.auth_mfa_prompts
  FOR EACH ROW EXECUTE FUNCTION public.auth_mfa_prompts_rules();

-- A skip is recorded once, for the person's own session, only while they have no authenticator and are inside the grace
-- period (or the requirement is off).
CREATE OR REPLACE FUNCTION public.auth_session_mfa_skips_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p public.auth_mfa_policy;
  first_at timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'two-factor: a skip is recorded once' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_sessions s WHERE s.id = NEW.session_id AND s."userId" = NEW.user_id) THEN
    RAISE EXCEPTION 'two-factor: that session belongs to someone else' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.auth_user_mfa m WHERE m.user_id = NEW.user_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'two-factor: someone with an authenticator enters a code, never skips' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO p FROM public.auth_mfa_policy WHERE id = 1;
  IF p.operators_required THEN
    SELECT first_prompted_at INTO first_at FROM public.auth_mfa_prompts WHERE user_id = NEW.user_id;
    IF first_at IS NULL OR now() > first_at + make_interval(days => p.grace_days) THEN
      RAISE EXCEPTION 'two-factor: the time to skip has ended' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.skipped_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_session_mfa_skips_rules ON public.auth_session_mfa_skips;
CREATE TRIGGER auth_session_mfa_skips_rules BEFORE INSERT OR UPDATE ON public.auth_session_mfa_skips
  FOR EACH ROW EXECUTE FUNCTION public.auth_session_mfa_skips_rules();
