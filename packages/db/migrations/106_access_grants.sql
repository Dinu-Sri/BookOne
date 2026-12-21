-- 106: access grants, partner slice P2a (docs/PARTNER_PROGRAMME_DESIGN.md section 8, 15.3; docs/changes/CHG-20261222-access-grants.md).
-- Who can see a company's books from outside it. A grant names the company, the partner, its members (all agents or
-- named ones), the purpose, the job and how long; while it is live each covered member may hold an external membership
-- in the company, which the session re-checks on every request. Everything an external member writes carries the grant
-- (audit_log.via_grant_id) and is listed in the company's access log.
-- Guard G27. Platform data, read by the company (Company -> Access) and the partner (Hub -> Clients). Idempotent.

-- ---------- Settings ----------

CREATE TABLE IF NOT EXISTS public.access_grant_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- The longest a grant may last, in days, by purpose (design 8.1). Shorter is always allowed.
  max_days jsonb NOT NULL DEFAULT '{"ticket": 7, "order": 37, "engagement": 366, "support": 366, "reseller_admin": 3660, "bookone_support": 3}',
  -- How many outside people may be in one company's books at once (design 8.7): a security limit, not a price.
  external_cap integer NOT NULL DEFAULT 10 CHECK (external_cap BETWEEN 1 AND 100),
  -- An unanswered request lapses after this many days (design 8.5).
  request_days integer NOT NULL DEFAULT 7 CHECK (request_days BETWEEN 1 AND 30),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO public.access_grant_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------- Grants ----------

CREATE TABLE IF NOT EXISTS public.access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- NULL: every agent of the partner (owners, admins and agents; not finance). Otherwise the named partner_members ids.
  member_ids uuid[],
  purpose varchar(16) NOT NULL CHECK (purpose IN ('ticket', 'order', 'engagement', 'support', 'reseller_admin', 'bookone_support')),
  purpose_id uuid,
  -- The job (tenant_roles) the members work as, and its brand or location limits (tenant_membership_scopes shape).
  role_id uuid NOT NULL REFERENCES public.tenant_roles(id),
  scopes jsonb NOT NULL DEFAULT '[]',
  -- Worked out by the app from the job: it can change things; it can change team, settings, banking or payments.
  write_access boolean NOT NULL DEFAULT false,
  sensitive boolean NOT NULL DEFAULT false,
  note text,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'active', 'declined', 'lapsed', 'revoked', 'expired')),
  requested_by_kind varchar(8) NOT NULL CHECK (requested_by_kind IN ('partner', 'company', 'system')),
  -- A partner member's sign-in id (auth_users), or the company person's users id.
  requested_by text NOT NULL,
  granted_by uuid REFERENCES public.users(id),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decline_reason text,
  ended_at timestamptz,
  ended_by text,
  end_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (member_ids IS NULL OR cardinality(member_ids) BETWEEN 1 AND 50)
);
CREATE INDEX IF NOT EXISTS access_grants_tenant_idx ON public.access_grants (tenant_id, status);
CREATE INDEX IF NOT EXISTS access_grants_partner_idx ON public.access_grants (partner_id, status);
CREATE INDEX IF NOT EXISTS access_grants_live_idx ON public.access_grants (ends_at) WHERE status = 'active';

-- ---------- External memberships ----------

ALTER TABLE public.tenant_memberships ADD COLUMN IF NOT EXISTS kind varchar(10) NOT NULL DEFAULT 'member';
ALTER TABLE public.tenant_memberships ADD COLUMN IF NOT EXISTS grant_id uuid REFERENCES public.access_grants(id);
ALTER TABLE public.tenant_memberships DROP CONSTRAINT IF EXISTS tenant_memberships_kind_ck;
ALTER TABLE public.tenant_memberships ADD CONSTRAINT tenant_memberships_kind_ck CHECK (
  (kind = 'member' AND grant_id IS NULL) OR (kind = 'external' AND grant_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS tenant_memberships_grant_idx ON public.tenant_memberships (grant_id) WHERE grant_id IS NOT NULL;

-- ---------- The access log ----------

CREATE TABLE IF NOT EXISTS public.external_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES public.access_grants(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  at timestamptz NOT NULL DEFAULT now(),
  kind varchar(5) NOT NULL CHECK (kind IN ('page', 'read', 'write')),
  what text NOT NULL,
  ref text
);
CREATE INDEX IF NOT EXISTS external_access_log_tenant_idx ON public.external_access_log (tenant_id, at DESC);
CREATE INDEX IF NOT EXISTS external_access_log_grant_idx ON public.external_access_log (grant_id, at DESC);

ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS via_grant_id uuid REFERENCES public.access_grants(id);

-- ---------- Functions ----------

-- Does the grant cover this BookOne person: an active member of the grant's partner, by sign-in email, and one of its
-- named members (or, with no names, any member but finance)?
CREATE OR REPLACE FUNCTION public.access_grant_covers(p_grant uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM access_grants g
      JOIN partner_members m ON m.partner_id = g.partner_id AND m.status = 'active'
      JOIN users u ON lower(u.email) = lower(m.email)
     WHERE g.id = p_grant AND u.id = p_user AND u.voided_at IS NULL
       AND ((g.member_ids IS NULL AND m.hub_role <> 'finance') OR m.id = ANY (g.member_ids)))
$$;

-- Is the grant live for this person now: active, between its start and end (database time), its partner active, and
-- the person still covered? The session asks this on every request of an external membership (design 8.2).
CREATE OR REPLACE FUNCTION public.access_grant_live(p_grant uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM access_grants g JOIN partner_orgs p ON p.id = g.partner_id
     WHERE g.id = p_grant AND g.status = 'active' AND now() >= g.starts_at AND now() < g.ends_at AND p.status = 'active')
    AND public.access_grant_covers(p_grant, p_user)
$$;

-- May this person of the company decide grants: an active member (not external) whose job is the owner's or an
-- admin's, or one with team.people.write; for a sensitive job only an owner (design 8.5).
CREATE OR REPLACE FUNCTION public.access_grant_can_decide(p_tenant uuid, p_user uuid, p_sensitive boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM tenant_memberships m
      LEFT JOIN tenant_roles r ON r.id = m.primary_role_id AND r.voided_at IS NULL
     WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL
       AND (
         coalesce(r.template_key, r.slug, m.role) = 'owner'
         OR (NOT p_sensitive AND (
           coalesce(r.template_key, r.slug, m.role) = 'admin'
           OR EXISTS (SELECT 1 FROM tenant_role_permissions rp
                       WHERE rp.role_id = r.id AND rp.permission_key = 'team.people.write' AND rp.level = 'write' AND rp.voided_at IS NULL)))))
$$;

-- ---------- Guard G27 ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_access_grants() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s access_grant_settings;
  max_days integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'an access grant is ended, never deleted');
  END IF;
  SELECT * INTO s FROM access_grant_settings WHERE id = 1;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM partner_orgs WHERE id = NEW.partner_id AND status = 'active') THEN
      PERFORM coreguard.fail('G27', 'access is given only to an active partner');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenant_roles WHERE id = NEW.role_id AND tenant_id = NEW.tenant_id AND voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'the job is one of this company''s jobs');
    END IF;
    IF NEW.member_ids IS NOT NULL AND EXISTS (
      SELECT 1 FROM unnest(NEW.member_ids) x(id)
       WHERE NOT EXISTS (SELECT 1 FROM partner_members m WHERE m.id = x.id AND m.partner_id = NEW.partner_id AND m.status = 'active')) THEN
      PERFORM coreguard.fail('G27', 'every named member is an active member of the partner');
    END IF;
    IF NEW.ended_at IS NOT NULL OR NEW.end_reason IS NOT NULL OR NEW.decline_reason IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'a new grant has not ended');
    END IF;
    IF NEW.status = 'requested' THEN
      IF NEW.requested_by_kind = 'company' OR NEW.granted_by IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
        PERFORM coreguard.fail('G27', 'a request waits for the company to decide');
      END IF;
      IF NEW.requested_by_kind = 'partner' AND NOT EXISTS (
        SELECT 1 FROM partner_members m WHERE m.partner_id = NEW.partner_id AND m.user_id = NEW.requested_by
           AND m.status = 'active' AND m.hub_role IN ('owner', 'admin', 'agent')) THEN
        PERFORM coreguard.fail('G27', 'access is requested by an owner, admin or agent of the partner');
      END IF;
    ELSIF NEW.status = 'active' THEN
      -- Given by the company itself (Company -> Access -> Give access).
      IF NEW.requested_by_kind <> 'company' OR NEW.granted_by IS NULL OR NEW.requested_by <> NEW.granted_by::text THEN
        PERFORM coreguard.fail('G27', 'access starts active only when the company gives it');
      END IF;
      IF NOT public.access_grant_can_decide(NEW.tenant_id, NEW.granted_by, NEW.sensitive) THEN
        PERFORM coreguard.fail('G27', CASE WHEN NEW.sensitive THEN 'only an owner of the company gives a job that can change team, settings, banking or payments'
                                           ELSE 'access is given by an owner or admin of the company' END);
      END IF;
      IF NEW.starts_at > now() + interval '5 minutes' OR NEW.starts_at < now() - interval '5 minutes' THEN
        PERFORM coreguard.fail('G27', 'access starts when it is given');
      END IF;
      NEW.decided_by := NEW.granted_by;
      NEW.decided_at := coalesce(NEW.decided_at, now());
    ELSE
      PERFORM coreguard.fail('G27', 'a grant starts requested or active');
    END IF;
    max_days := (s.max_days ->> NEW.purpose)::integer;
    IF max_days IS NULL OR NEW.ends_at - NEW.starts_at > make_interval(days => max_days) THEN
      PERFORM coreguard.fail('G27', format('access for this purpose lasts at most %s days', coalesce(max_days, 0)));
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: what the grant is never changes; only its decision and its end (design 8.1).
  IF (NEW.id, NEW.tenant_id, NEW.partner_id, NEW.member_ids, NEW.purpose, NEW.purpose_id, NEW.requested_by_kind, NEW.requested_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.partner_id, OLD.member_ids, OLD.purpose, OLD.purpose_id, OLD.requested_by_kind, OLD.requested_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G27', 'a grant''s company, partner, members and purpose never change');
  END IF;
  IF NEW.status = OLD.status THEN
    IF ROW(NEW.*) IS DISTINCT FROM ROW(OLD.*) THEN
      PERFORM coreguard.fail('G27', 'a grant never changes; widening it is a new grant');
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'requested' AND NEW.status = 'active' THEN
    -- Approved as asked, or narrower: another of the company's jobs, and no longer than asked (from now).
    IF NEW.decided_by IS NULL OR NEW.granted_by IS DISTINCT FROM NEW.decided_by THEN
      PERFORM coreguard.fail('G27', 'an approval names who approved it');
    END IF;
    IF NOT public.access_grant_can_decide(NEW.tenant_id, NEW.decided_by, NEW.sensitive) THEN
      PERFORM coreguard.fail('G27', CASE WHEN NEW.sensitive THEN 'only an owner of the company approves a job that can change team, settings, banking or payments'
                                         ELSE 'access is approved by an owner or admin of the company' END);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM partner_orgs WHERE id = NEW.partner_id AND status = 'active') THEN
      PERFORM coreguard.fail('G27', 'access is given only to an active partner');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenant_roles WHERE id = NEW.role_id AND tenant_id = NEW.tenant_id AND voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'the job is one of this company''s jobs');
    END IF;
    IF NEW.starts_at < now() - interval '5 minutes' OR NEW.starts_at > now() + interval '5 minutes'
       OR NEW.ends_at - NEW.starts_at > OLD.ends_at - OLD.starts_at THEN
      PERFORM coreguard.fail('G27', 'an approval starts now and lasts no longer than asked');
    END IF;
    max_days := (s.max_days ->> NEW.purpose)::integer;
    IF NEW.ends_at - NEW.starts_at > make_interval(days => coalesce(max_days, 0)) THEN
      PERFORM coreguard.fail('G27', format('access for this purpose lasts at most %s days', coalesce(max_days, 0)));
    END IF;
    IF NEW.decided_at IS NULL OR NEW.ended_at IS NOT NULL OR NEW.decline_reason IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'an approval is dated and has not ended');
    END IF;
    RETURN NEW;
  END IF;

  -- Every other move: nothing about the grant itself changes.
  IF (NEW.role_id, NEW.scopes, NEW.write_access, NEW.sensitive, NEW.starts_at, NEW.ends_at, NEW.granted_by, NEW.note)
     IS DISTINCT FROM (OLD.role_id, OLD.scopes, OLD.write_access, OLD.sensitive, OLD.starts_at, OLD.ends_at, OLD.granted_by, OLD.note) THEN
    PERFORM coreguard.fail('G27', 'a grant never changes; widening it is a new grant');
  END IF;
  IF OLD.status = 'requested' AND NEW.status = 'declined' THEN
    IF NEW.decided_by IS NULL OR NEW.decided_at IS NULL OR coalesce(btrim(NEW.decline_reason), '') = '' THEN
      PERFORM coreguard.fail('G27', 'a declined request names who declined it and why');
    END IF;
    IF NOT public.access_grant_can_decide(NEW.tenant_id, NEW.decided_by, false) THEN
      PERFORM coreguard.fail('G27', 'access is declined by an owner or admin of the company');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'requested' AND NEW.status = 'lapsed' THEN
    IF OLD.created_at > now() - make_interval(days => s.request_days) THEN
      PERFORM coreguard.fail('G27', 'a request lapses only once it has waited its days');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'revoked' THEN
    IF NEW.ended_at IS NULL OR coalesce(btrim(NEW.ended_by), '') = '' OR coalesce(btrim(NEW.end_reason), '') = '' THEN
      PERFORM coreguard.fail('G27', 'a revoked grant names when, by whom and why');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'expired' THEN
    IF OLD.ends_at > now() THEN
      PERFORM coreguard.fail('G27', 'a grant expires only at its end');
    END IF;
    NEW.ended_at := coalesce(NEW.ended_at, now());
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G27', format('a grant does not move from %s to %s', OLD.status, NEW.status));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_access_grants ON public.access_grants;
CREATE TRIGGER cg_g27_access_grants BEFORE INSERT OR UPDATE OR DELETE ON public.access_grants
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_access_grants();

-- When a grant ends, its external memberships end with it in the same transaction, or move to another live grant of
-- the same person in the same company (design 8.8, two grants overlapping).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_access_grants_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  m record;
  other access_grants;
BEGIN
  IF OLD.status = 'active' AND NEW.status IN ('revoked', 'expired') THEN
    FOR m IN SELECT * FROM tenant_memberships WHERE grant_id = NEW.id AND voided_at IS NULL LOOP
      SELECT g.* INTO other FROM access_grants g
       WHERE g.tenant_id = NEW.tenant_id AND g.id <> NEW.id AND public.access_grant_live(g.id, m.user_id)
       ORDER BY g.write_access DESC, g.ends_at DESC LIMIT 1;
      IF other.id IS NOT NULL THEN
        UPDATE tenant_memberships SET grant_id = other.id, primary_role_id = other.role_id,
               role = (SELECT slug FROM tenant_roles WHERE id = other.role_id), updated_at = now() WHERE id = m.id;
      ELSE
        UPDATE tenant_memberships SET status = 'ended', voided_at = now(), updated_at = now() WHERE id = m.id;
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g27_access_grants_end ON public.access_grants;
CREATE TRIGGER cg_g27_access_grants_end AFTER UPDATE ON public.access_grants
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_access_grants_end();

-- External memberships (design 8.2): only with a live grant of the same company covering the person, in the grant's
-- job, within the company's cap; never turned into or out of a member; ended, or moved to another live grant.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_external_memberships() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  g access_grants;
  cap integer;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.kind = 'external' THEN
      PERFORM coreguard.fail('G27', 'an external membership is ended, never deleted');
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.kind IS DISTINCT FROM OLD.kind OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.user_id IS DISTINCT FROM OLD.user_id)
     AND (NEW.kind = 'external' OR OLD.kind = 'external') THEN
    PERFORM coreguard.fail('G27', 'an external membership stays external, in its company, for its person');
  END IF;
  IF NEW.kind <> 'external' THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.voided_at IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'an ended external membership stays ended');
    END IF;
    IF NEW.voided_at IS NOT NULL THEN
      IF NEW.status <> 'ended' OR NEW.grant_id IS DISTINCT FROM OLD.grant_id THEN
        PERFORM coreguard.fail('G27', 'an external membership ends with its grant');
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.grant_id IS NOT DISTINCT FROM OLD.grant_id THEN
      IF (NEW.primary_role_id, NEW.role, NEW.status) IS DISTINCT FROM (OLD.primary_role_id, OLD.role, OLD.status) THEN
        PERFORM coreguard.fail('G27', 'an external member works in the job of its grant; a different job is a new grant');
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  -- A new external membership, or one moving to another grant.
  SELECT * INTO g FROM access_grants WHERE id = NEW.grant_id;
  IF g.id IS NULL OR g.tenant_id <> NEW.tenant_id OR NOT public.access_grant_live(g.id, NEW.user_id) THEN
    PERFORM coreguard.fail('G27', 'an external membership needs a live grant of this company for this person');
  END IF;
  IF NEW.primary_role_id IS DISTINCT FROM g.role_id OR NEW.status <> 'active' OR NEW.voided_at IS NOT NULL
     OR NEW.role IS DISTINCT FROM (SELECT slug FROM tenant_roles WHERE id = g.role_id) THEN
    PERFORM coreguard.fail('G27', 'an external member works in the job of its grant');
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT external_cap INTO cap FROM access_grant_settings WHERE id = 1;
    IF (SELECT count(*) FROM tenant_memberships
         WHERE tenant_id = NEW.tenant_id AND kind = 'external' AND status = 'active' AND voided_at IS NULL) >= cap THEN
      PERFORM coreguard.fail('G27', format('at most %s outside people can be in a company''s books at once', cap));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_external_memberships ON public.tenant_memberships;
CREATE TRIGGER cg_g27_external_memberships BEFORE INSERT OR UPDATE OR DELETE ON public.tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_external_memberships();

-- Everything an external member writes carries its grant and goes in the company's access log; after the grant ends
-- nothing more is written (design 8.3, 8.8).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_audit_via_grant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  m record;
BEGIN
  IF NEW.user_id IS NULL OR NEW.tenant_id IS NULL THEN RETURN NEW; END IF;
  SELECT id, grant_id INTO m FROM tenant_memberships
   WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id AND kind = 'external' AND voided_at IS NULL
   LIMIT 1;
  IF m.id IS NULL THEN RETURN NEW; END IF;
  IF coreguard.maintenance_reason() IS NULL AND NOT public.access_grant_live(m.grant_id, NEW.user_id) THEN
    PERFORM coreguard.fail('G27', 'your access to this company has ended');
  END IF;
  NEW.via_grant_id := m.grant_id;
  INSERT INTO external_access_log (grant_id, tenant_id, user_id, kind, what, ref)
  VALUES (m.grant_id, NEW.tenant_id, NEW.user_id, 'write', left(concat_ws(' ', NEW.action, NEW.table_name), 200), NEW.record_id::text);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_audit_via_grant ON public.audit_log;
CREATE TRIGGER cg_g27_audit_via_grant BEFORE INSERT ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_audit_via_grant();

-- The access log is never changed or deleted; a page or read row is written only for a live grant.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_access_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G27', 'the access log is never changed or deleted');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM access_grants WHERE id = NEW.grant_id AND tenant_id = NEW.tenant_id) THEN
    PERFORM coreguard.fail('G27', 'an access log row names a grant of its company');
  END IF;
  IF NEW.kind <> 'write' AND NOT public.access_grant_live(NEW.grant_id, NEW.user_id) THEN
    PERFORM coreguard.fail('G27', 'your access to this company has ended');
  END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_access_log ON public.external_access_log;
CREATE TRIGGER cg_g27_access_log BEFORE INSERT OR UPDATE OR DELETE ON public.external_access_log
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_access_log();

-- Settings change only within their limits (the checks above), and only as a whole row (one row, id 1).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_access_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'the access settings are never deleted');
  END IF;
  FOREACH k IN ARRAY ARRAY['ticket', 'order', 'engagement', 'support', 'reseller_admin', 'bookone_support'] LOOP
    IF (NEW.max_days ->> k) IS NULL OR (NEW.max_days ->> k) !~ '^[0-9]+$' OR (NEW.max_days ->> k)::integer NOT BETWEEN 1 AND 3660 THEN
      PERFORM coreguard.fail('G27', format('the longest %s access is 1 to 3660 days', k));
    END IF;
  END LOOP;
  IF (NEW.max_days ->> 'bookone_support')::integer > 3 THEN
    PERFORM coreguard.fail('G27', 'BookOne''s own support access lasts at most 3 days');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_access_settings ON public.access_grant_settings;
CREATE TRIGGER cg_g27_access_settings BEFORE INSERT OR UPDATE OR DELETE ON public.access_grant_settings
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_access_settings();

-- ---------- Housekeeping ----------

-- Run with the billing housekeeping (every few minutes): grants past their end expire, requests past their days
-- lapse, grants of a suspended or terminated partner are revoked, and a membership whose person left the partner ends.
-- Returns how many rows it changed. The session already refuses all of these on the next request.
CREATE OR REPLACE FUNCTION public.access_grants_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  n integer := 0;
  k integer;
  m record;
  other uuid;
BEGIN
  UPDATE access_grants g SET status = 'revoked', ended_at = now(), ended_by = 'system',
         end_reason = 'The partner is ' || p.status || '.'
    FROM partner_orgs p
   WHERE p.id = g.partner_id AND g.status = 'active' AND p.status IN ('suspended', 'terminated');
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE access_grants SET status = 'expired', ended_at = now(), ended_by = 'system', end_reason = 'Its time ended.'
   WHERE status = 'active' AND ends_at <= now();
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE access_grants SET status = 'lapsed', ended_at = now(), ended_by = 'system', end_reason = 'Not answered in time.'
   WHERE status = 'requested' AND created_at <= now() - make_interval(days => (SELECT request_days FROM access_grant_settings WHERE id = 1));
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  FOR m IN SELECT tm.* FROM tenant_memberships tm
            WHERE tm.kind = 'external' AND tm.voided_at IS NULL AND NOT public.access_grant_covers(tm.grant_id, tm.user_id) LOOP
    SELECT g.id INTO other FROM access_grants g
     WHERE g.tenant_id = m.tenant_id AND g.id <> m.grant_id AND public.access_grant_live(g.id, m.user_id)
     ORDER BY g.write_access DESC, g.ends_at DESC LIMIT 1;
    IF other IS NOT NULL THEN
      UPDATE tenant_memberships SET grant_id = other, primary_role_id = (SELECT role_id FROM access_grants WHERE id = other),
             role = (SELECT r.slug FROM access_grants g JOIN tenant_roles r ON r.id = g.role_id WHERE g.id = other), updated_at = now() WHERE id = m.id;
    ELSE
      UPDATE tenant_memberships SET status = 'ended', voided_at = now(), updated_at = now() WHERE id = m.id;
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- ---------- Row-level security: the company sees its grants and log; the partner its grants ----------

ALTER TABLE public.access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_access_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_grant_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_grants_company_read ON public.access_grants;
CREATE POLICY access_grants_company_read ON public.access_grants FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS access_grants_hub_read ON public.access_grants;
CREATE POLICY access_grants_hub_read ON public.access_grants FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS external_access_log_company_read ON public.external_access_log;
CREATE POLICY external_access_log_company_read ON public.external_access_log FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS access_grant_settings_read ON public.access_grant_settings;
CREATE POLICY access_grant_settings_read ON public.access_grant_settings FOR SELECT USING (true);

-- ---------- The fraud checks count only the company's own people (migration 105's functions, with kind = 'member') ----------
-- A partner's person in a referred company's books through a grant is not a shared person or a shell company's member.

CREATE OR REPLACE FUNCTION public.partner_shares_member(p_partner uuid, p_tenant uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM tenant_memberships tm
      JOIN users u ON u.id = tm.user_id
      JOIN auth_users a ON lower(a.email) = lower(u.email)
      JOIN partner_members pm ON pm.user_id = a.id
     WHERE tm.tenant_id = p_tenant AND tm.status = 'active' AND tm.voided_at IS NULL AND tm.kind = 'member'
       AND pm.partner_id = p_partner AND pm.status = 'active');
END $$;

CREATE OR REPLACE FUNCTION public.partner_fraud_scan() RETURNS integer
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
  v_hold uuid;
  v_shells integer;
BEGIN
  FOR r IN
    WITH live AS (
      SELECT a.id, a.partner_id, a.tenant_id, t.name AS company
        FROM referral_attributions a JOIN tenants t ON t.id = a.tenant_id
       WHERE a.status IN ('pending', 'active')
    ),
    company_domains AS (
      SELECT DISTINCT l.id, lower(split_part(u.email, '@', 2)) AS domain
        FROM live l
        JOIN tenant_memberships tm ON tm.tenant_id = l.tenant_id AND tm.status = 'active' AND tm.voided_at IS NULL AND tm.kind = 'member'
        JOIN users u ON u.id = tm.user_id
    ),
    partner_domains AS (
      SELECT DISTINCT pm.partner_id, lower(split_part(au.email, '@', 2)) AS domain
        FROM partner_members pm JOIN auth_users au ON au.id = pm.user_id WHERE pm.status = 'active'
      UNION
      SELECT o.id, lower(split_part(o.email, '@', 2)) FROM partner_orgs o
    )
    SELECT l.*, 'shared_member'::text AS rule, 'A person in ' || l.company || ' is also a member of the partner.' AS detail
      FROM live l WHERE public.partner_shares_member(l.partner_id, l.tenant_id)
    UNION ALL
    SELECT l.*, 'email_domain', l.company || ' and the partner share the email domain ' || min(cd.domain) || '.'
      FROM live l
      JOIN company_domains cd ON cd.id = l.id
      JOIN partner_domains pd ON pd.partner_id = l.partner_id AND pd.domain = cd.domain
     WHERE NOT public.is_public_email_domain(cd.domain)
     GROUP BY l.id, l.partner_id, l.tenant_id, l.company
    UNION ALL
    SELECT l.*, 'shell_company', l.company || ' pays but has no documents, no entries and one member, 90 days after its first payment.'
      FROM live l
     WHERE (SELECT min(p.cleared_on) FROM platform_payments p WHERE p.tenant_id = l.tenant_id AND p.kind = 'payment' AND p.cleared_on IS NOT NULL)
             <= (now() AT TIME ZONE 'Asia/Colombo')::date - 90
       AND NOT EXISTS (SELECT 1 FROM business_documents d WHERE d.tenant_id = l.tenant_id)
       AND NOT EXISTS (SELECT 1 FROM transactions x WHERE x.tenant_id = l.tenant_id)
       AND (SELECT count(*) FROM tenant_memberships tm WHERE tm.tenant_id = l.tenant_id AND tm.status = 'active' AND tm.voided_at IS NULL AND tm.kind = 'member') <= 1
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM partner_fraud_findings f WHERE f.partner_id = r.partner_id AND f.rule = r.rule AND f.tenant_id = r.tenant_id);
    v_hold := NULL;
    IF public.fraud_rule_holds(r.rule) THEN
      v_hold := public.partner_fraud_hold(r.partner_id);
    END IF;
    INSERT INTO partner_fraud_findings (partner_id, rule, tenant_id, attribution_id, detail, hold_id, created_by)
    VALUES (r.partner_id, r.rule, r.tenant_id, r.id, left(r.detail, 500), v_hold, 'fraud-scan');
    n := n + 1;
  END LOOP;

  -- Two or more shell companies of one partner, not cleared, hold its payouts.
  FOR r IN SELECT f.partner_id, count(*) AS c FROM partner_fraud_findings f
            WHERE f.rule = 'shell_company' AND f.status <> 'cleared'
            GROUP BY f.partner_id HAVING count(*) >= 2 LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM partner_fraud_findings f WHERE f.partner_id = r.partner_id AND f.rule = 'shell_pattern');
    v_hold := public.partner_fraud_hold(r.partner_id);
    v_shells := r.c;
    INSERT INTO partner_fraud_findings (partner_id, rule, detail, hold_id, created_by)
    VALUES (r.partner_id, 'shell_pattern', v_shells || ' companies referred by this partner look like shells.', v_hold, 'fraud-scan');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
