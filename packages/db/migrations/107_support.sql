-- 107: support partners, tickets and emergency access, partner slice P2b-1 (docs/PARTNER_PROGRAMME_DESIGN.md sections 8.6
-- and 10; docs/changes/CHG-20261222-support-partners.md).
-- A company links to one support partner; its people ask for help in tickets that go to that partner, or to BookOne;
-- each ticket has a first-response and a fix time on Colombo working hours; the partner can hand it to BookOne. Access
-- asked for from a ticket ends with the ticket. BookOne opens a locked-out customer's books only with two operators,
-- read-only, for at most 24 hours, and the customer is told.
-- Guard G27 part 2. The support share (money) is a later migration. Idempotent.

-- ---------- Settings and the holiday calendar ----------

CREATE TABLE IF NOT EXISTS public.support_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  day_start time NOT NULL DEFAULT '08:30',
  day_end time NOT NULL DEFAULT '17:30',
  -- ISO days: 1 Monday to 7 Sunday.
  workdays integer[] NOT NULL DEFAULT '{1,2,3,4,5}',
  -- Working minutes to the first response and to the fix, by priority (a default working day is 540 minutes).
  targets jsonb NOT NULL DEFAULT '{"urgent": {"first": 120, "fix": 540}, "high": {"first": 240, "fix": 1080}, "normal": {"first": 540, "fix": 2700}, "low": {"first": 1080, "fix": 5400}}',
  close_days integer NOT NULL DEFAULT 7 CHECK (close_days BETWEEN 1 AND 60),
  reopen_days integer NOT NULL DEFAULT 7 CHECK (reopen_days BETWEEN 1 AND 60),
  -- An invitation or a request nobody answers lapses after this many days.
  proposal_days integer NOT NULL DEFAULT 14 CHECK (proposal_days BETWEEN 1 AND 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  CHECK (day_end > day_start),
  CHECK (cardinality(workdays) BETWEEN 1 AND 7 AND workdays <@ '{1,2,3,4,5,6,7}'::integer[])
);
INSERT INTO public.support_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Public and Poya holidays: no support hours run on them. Kept by operators (Control Room -> Support -> Hours).
CREATE TABLE IF NOT EXISTS public.business_holidays (
  day date PRIMARY KEY,
  name varchar(120) NOT NULL CHECK (length(btrim(name)) >= 2),
  added_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 2027, from a published calendar; seven dates agree with the news report of gazette 2493/05. Seeded only into an empty
-- calendar, so a day an operator removed or moved is not brought back.
INSERT INTO public.business_holidays (day, name, added_by)
SELECT d.day::date, d.name, 'migration-107' FROM (VALUES
  ('2026-12-25', 'Christmas Day'),
  ('2027-01-15', 'Tamil Thai Pongal Day'), ('2027-01-22', 'Duruthu Full Moon Poya'), ('2027-02-04', 'National Day'),
  ('2027-02-20', 'Navam Full Moon Poya'), ('2027-03-06', 'Mahasivarathri Day'), ('2027-03-10', 'Id-Ul-Fitr'),
  ('2027-03-22', 'Madin Full Moon Poya'), ('2027-03-26', 'Good Friday'), ('2027-04-13', 'Day before Sinhala and Tamil New Year'),
  ('2027-04-14', 'Sinhala and Tamil New Year'), ('2027-04-20', 'Bak Full Moon Poya'), ('2027-05-01', 'May Day'),
  ('2027-05-17', 'Id-Ul-Alha'), ('2027-05-19', 'Vesak Full Moon Poya'), ('2027-05-20', 'Day after Vesak'),
  ('2027-06-18', 'Poson Full Moon Poya'), ('2027-07-18', 'Esala Full Moon Poya'), ('2027-08-15', 'Milad-Un-Nabi'),
  ('2027-08-16', 'Nikini Full Moon Poya'), ('2027-09-15', 'Binara Full Moon Poya'), ('2027-10-15', 'Vap Full Moon Poya'),
  ('2027-10-28', 'Deepavali'), ('2027-11-13', 'Il Full Moon Poya'), ('2027-12-13', 'Unduvap Full Moon Poya'),
  ('2027-12-25', 'Christmas Day')) AS d(day, name)
 WHERE NOT EXISTS (SELECT 1 FROM public.business_holidays);

-- A moment plus working minutes, on Colombo working hours, workdays and holidays.
CREATE OR REPLACE FUNCTION public.support_business_add(p_from timestamptz, p_minutes integer) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  s support_settings;
  at timestamp := p_from AT TIME ZONE 'Asia/Colombo';
  d date := (p_from AT TIME ZONE 'Asia/Colombo')::date;
  opens timestamp;
  left_min numeric := p_minutes;
  free numeric;
BEGIN
  SELECT * INTO s FROM support_settings WHERE id = 1;
  FOR i IN 0..730 LOOP
    IF extract(isodow FROM d)::integer = ANY (s.workdays) AND NOT EXISTS (SELECT 1 FROM business_holidays h WHERE h.day = d) THEN
      opens := greatest(at, d + s.day_start);
      free := extract(epoch FROM (d + s.day_end) - opens) / 60;
      IF free > 0 THEN
        IF left_min <= free THEN
          RETURN (opens + left_min * interval '1 minute') AT TIME ZONE 'Asia/Colombo';
        END IF;
        left_min := left_min - free;
      END IF;
    END IF;
    d := d + 1;
  END LOOP;
  RAISE EXCEPTION 'support: there are no working hours in the next two years' USING ERRCODE = 'check_violation';
END $$;

-- ---------- BookOne's own second line (design 8.6): the partner organisation of kind 'bookone' ----------

CREATE UNIQUE INDEX IF NOT EXISTS partner_orgs_bookone_uq ON public.partner_orgs ((kind)) WHERE kind = 'bookone';
INSERT INTO public.partner_orgs (kind, legal_name, trading_name, email, phone, address, status, created_by)
SELECT 'bookone', 'BookOne', 'BookOne', 'support@bookone.local', 'Control Room', 'Colombo, Sri Lanka', 'active', 'migration-107'
 WHERE NOT EXISTS (SELECT 1 FROM public.partner_orgs WHERE kind = 'bookone');

CREATE OR REPLACE FUNCTION public.bookone_partner_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM partner_orgs WHERE kind = 'bookone'
$$;

-- Is this sign-in (auth_users id) a BookOne operator now?
CREATE OR REPLACE FUNCTION public.is_bookone_operator(p_auth_user text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM auth_users a JOIN users u ON lower(u.email) = lower(a.email)
                  WHERE a.id::text = p_auth_user AND u.role = 'super_admin' AND u.voided_at IS NULL)
$$;

-- An operator's place in BookOne's own organisation, made on first use. Returns the partner_members id.
CREATE OR REPLACE FUNCTION public.bookone_operator_member(p_auth_user text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v uuid;
BEGIN
  SELECT id INTO v FROM partner_members WHERE partner_id = public.bookone_partner_id() AND user_id = p_auth_user AND status = 'active';
  IF v IS NULL THEN
    INSERT INTO partner_members (partner_id, user_id, email, hub_role, added_by)
    SELECT public.bookone_partner_id(), a.id, a.email, 'agent', p_auth_user FROM auth_users a WHERE a.id::text = p_auth_user
    RETURNING id INTO v;
  END IF;
  RETURN v;
END $$;

-- ---------- Support partner terms and profile ----------

DO $$
DECLARE
  terms text := 'BookOne Support Partner Terms, version 1. The partner gives first-line support to the companies that choose it: '
    || 'set-up, data import, training and questions about using BookOne. It answers tickets within the support hours and response '
    || 'times BookOne publishes, and passes to BookOne what it cannot solve, with a summary of what it tried. It does not say it is '
    || 'BookOne and never asks a client for a password: it works in a client''s books only with access the client gave, and everything '
    || 'it does there is recorded. Support share: 20 percent of what a client actually pays BookOne for its licence and add-ons (not '
    || 'AI credits) while the partner is its support partner, together with any referral commission at most 35 percent. If client '
    || 'satisfaction is under 80 percent or first responses on time are under 85 percent for two quarters, the share is 10 percent '
    || 'until both are met again. The share starts when BookOne announces it. A client may change its support partner at any time from its next billing period. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final terms.';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'support') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('support', 1, 'BookOne Support Partner Terms',
            '{"support_share_bp": 2000, "reduced_share_bp": 1000, "partner_share_cap_bp": 3500}'::jsonb,
            '{"csat_min_bp": 8000, "first_response_min_bp": 8500, "quality_window_days": 90}'::jsonb,
            terms, encode(sha256(convert_to(terms, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-107');
  END IF;
END $$;

-- What a company sees when it chooses a support partner.
CREATE TABLE IF NOT EXISTS public.support_profiles (
  partner_id uuid PRIMARY KEY REFERENCES public.partner_orgs(id),
  summary varchar(600) NOT NULL CHECK (length(btrim(summary)) >= 20),
  languages text[] NOT NULL CHECK (cardinality(languages) >= 1 AND languages <@ ARRAY['English', 'Sinhala', 'Tamil']),
  industries text[] NOT NULL DEFAULT '{}',
  -- Off: not in the directory, but it can still invite companies.
  listed boolean NOT NULL DEFAULT true,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.is_support_partner(p_partner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM partner_orgs o JOIN partner_roles r ON r.partner_id = o.id
                  WHERE o.id = p_partner AND o.kind <> 'bookone' AND o.status = 'active' AND r.role = 'support' AND r.status = 'active')
$$;

-- ---------- Support links: one active support partner per company (design 10.2) ----------

CREATE TABLE IF NOT EXISTS public.support_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- proposed -> active | scheduled (starts_on, the next billing period) | declined | withdrawn | lapsed ;
  -- scheduled -> active | withdrawn | lapsed ; active -> ended.
  status varchar(10) NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'scheduled', 'active', 'declined', 'withdrawn', 'lapsed', 'ended')),
  proposed_by_kind varchar(8) NOT NULL CHECK (proposed_by_kind IN ('company', 'partner')),
  -- A company person's users id, or a partner member's sign-in id.
  proposed_by text NOT NULL,
  note varchar(500),
  decided_by text,
  decided_at timestamptz,
  starts_on date,
  started_at timestamptz,
  ends_on date,
  ended_at timestamptz,
  ended_by text,
  end_reason varchar(500),
  -- When both sides were told of the last change (the housekeeping tells them once).
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS support_links_active_uq ON public.support_links (tenant_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS support_links_scheduled_uq ON public.support_links (tenant_id) WHERE status = 'scheduled';
CREATE UNIQUE INDEX IF NOT EXISTS support_links_pair_uq ON public.support_links (tenant_id, partner_id) WHERE status IN ('proposed', 'scheduled', 'active');
CREATE INDEX IF NOT EXISTS support_links_partner_idx ON public.support_links (partner_id, status);

-- When a change of support partner takes effect: the company's next billing period, or now when nothing is paid for.
CREATE OR REPLACE FUNCTION public.support_change_date(p_tenant uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT s.current_period_end FROM platform_subscriptions s
                    WHERE s.tenant_id = p_tenant AND s.status IN ('active', 'past_due')
                      AND s.current_period_end > (now() AT TIME ZONE 'Asia/Colombo')::date),
                  (now() AT TIME ZONE 'Asia/Colombo')::date)
$$;

-- ---------- Tickets (design 10.4) ----------

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  -- The support partner it belongs to; NULL: BookOne only (no partner, billing, or a complaint about the partner).
  partner_id uuid REFERENCES public.partner_orgs(id),
  -- Who is working on it now.
  handler varchar(8) NOT NULL DEFAULT 'bookone' CHECK (handler IN ('partner', 'bookone')),
  raised_by_kind varchar(8) NOT NULL CHECK (raised_by_kind IN ('company', 'partner')),
  raised_by text NOT NULL,
  category varchar(10) NOT NULL CHECK (category IN ('how_to', 'setup', 'data', 'bug', 'billing', 'partner', 'other')),
  priority varchar(8) NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent', 'high', 'normal', 'low')),
  subject varchar(160) NOT NULL CHECK (length(btrim(subject)) >= 3),
  description varchar(8000) NOT NULL CHECK (length(btrim(description)) >= 3),
  recording_url varchar(500) CHECK (recording_url IS NULL OR recording_url ~ '^https://'),
  page varchar(300),
  browser varchar(400),
  app_version varchar(40),
  status varchar(16) NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'open', 'waiting_customer', 'waiting_partner', 'escalated', 'resolved', 'closed')),
  first_due timestamptz,
  fix_due timestamptz NOT NULL DEFAULT now(),
  first_responded_at timestamptz,
  -- Who gave the first answer: the partner, or NULL for BookOne (the partner's service level counts only its own).
  first_response_partner_id uuid REFERENCES public.partner_orgs(id),
  escalated_at timestamptz,
  escalated_by text,
  escalation_summary varchar(4000),
  resolved_at timestamptz,
  closed_at timestamptz,
  csat_score smallint CHECK (csat_score BETWEEN 1 AND 5),
  csat_comment varchar(1000),
  csat_by uuid REFERENCES public.users(id),
  csat_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_tickets_number_uq UNIQUE (number),
  CHECK (handler = 'bookone' OR partner_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS support_tickets_tenant_idx ON public.support_tickets (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_partner_idx ON public.support_tickets (partner_id, status);
CREATE INDEX IF NOT EXISTS support_tickets_open_idx ON public.support_tickets (handler, fix_due) WHERE status <> 'closed';

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  kind varchar(8) NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'event')),
  author_kind varchar(8) NOT NULL CHECK (author_kind IN ('company', 'partner', 'bookone', 'system')),
  author_id text,
  author_name varchar(200) NOT NULL,
  -- Between the partner and BookOne only; the company never sees it.
  internal boolean NOT NULL DEFAULT false,
  body varchar(8000) NOT NULL CHECK (length(btrim(body)) >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_ticket_messages_idx ON public.support_ticket_messages (ticket_id, seq);

CREATE TABLE IF NOT EXISTS public.support_ticket_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  storage_key varchar(400) NOT NULL,
  file_name varchar(200) NOT NULL,
  content_type varchar(100) NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 12582912),
  uploaded_by_kind varchar(8) NOT NULL CHECK (uploaded_by_kind IN ('company', 'partner', 'bookone')),
  uploaded_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (storage_key LIKE 'support/' || ticket_id::text || '/%')
);
CREATE INDEX IF NOT EXISTS support_ticket_files_idx ON public.support_ticket_files (ticket_id, created_at);

-- ---------- Emergency access (design 8.6) ----------

CREATE TABLE IF NOT EXISTS public.emergency_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  reason varchar(1000) NOT NULL CHECK (length(btrim(reason)) >= 10),
  caller_name varchar(200) NOT NULL CHECK (length(btrim(caller_name)) >= 2),
  caller_phone varchar(30) NOT NULL CHECK (length(btrim(caller_phone)) >= 7),
  verified_how varchar(500) NOT NULL CHECK (length(btrim(verified_how)) >= 10),
  hours integer NOT NULL CHECK (hours BETWEEN 1 AND 24),
  -- Two different operators (auth_users ids): the one who asks and will open the books, and the one who approves.
  requested_by text NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined', 'cancelled', 'lapsed')),
  decided_by text,
  decided_at timestamptz,
  decision_note varchar(500),
  grant_id uuid REFERENCES public.access_grants(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS emergency_access_tenant_idx ON public.emergency_access_requests (tenant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS emergency_access_open_uq ON public.emergency_access_requests (tenant_id) WHERE status = 'requested';

-- Each owner and admin is told at every sign-in until that person has said they saw it.
CREATE TABLE IF NOT EXISTS public.emergency_access_acks (
  request_id uuid NOT NULL REFERENCES public.emergency_access_requests(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, user_id)
);

-- ---------- Who may do what ----------

CREATE OR REPLACE FUNCTION public.partner_member_is(p_partner uuid, p_auth_user text, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM partner_members m WHERE m.partner_id = p_partner AND m.user_id = p_auth_user
                    AND m.status = 'active' AND m.hub_role = ANY (p_roles))
$$;

-- The company side of a ticket: the person who raised it, and the company's owners and admins; never an outside person.
CREATE OR REPLACE FUNCTION public.support_ticket_company_can(p_ticket uuid, p_user text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM support_tickets t JOIN tenant_memberships m ON m.tenant_id = t.tenant_id AND m.user_id::text = p_user
     WHERE t.id = p_ticket AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL
       AND ((t.raised_by_kind = 'company' AND t.raised_by = p_user) OR public.access_grant_can_decide(t.tenant_id, m.user_id, false)))
$$;

-- What a purpose needs behind it: a ticket still being worked on, or a live support link. NULL when it is there.
CREATE OR REPLACE FUNCTION public.access_grant_purpose_gap(g public.access_grants) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (g.purpose = 'bookone_support') <> (g.partner_id = public.bookone_partner_id()) THEN
    RETURN 'BookOne''s own access, and only that, is for BookOne support';
  END IF;
  IF g.purpose = 'ticket' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.partner_id = g.partner_id
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'ticket access names an open ticket of this company with this partner';
  END IF;
  IF g.purpose = 'support' AND NOT EXISTS (
    SELECT 1 FROM support_links l WHERE l.tenant_id = g.tenant_id AND l.partner_id = g.partner_id AND l.status = 'active') THEN
    RETURN 'support access is for the company''s support partner';
  END IF;
  IF g.purpose = 'bookone_support' AND g.requested_by_kind <> 'system' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.handler = 'bookone'
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'BookOne asks for access from an open ticket it is working on';
  END IF;
  RETURN NULL;
END $$;

-- Is this grant emergency access: BookOne's, opened by two operators and not by the company?
CREATE OR REPLACE FUNCTION public.access_grant_is_emergency(p_grant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM access_grants WHERE id = p_grant AND purpose = 'bookone_support' AND requested_by_kind = 'system')
$$;

-- As in 106, and a member of BookOne's own organisation counts only while still an operator.
CREATE OR REPLACE FUNCTION public.access_grant_covers(p_grant uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM access_grants g
      JOIN partner_orgs p ON p.id = g.partner_id
      JOIN partner_members m ON m.partner_id = g.partner_id AND m.status = 'active'
      JOIN users u ON lower(u.email) = lower(m.email)
     WHERE g.id = p_grant AND u.id = p_user AND u.voided_at IS NULL
       AND (p.kind <> 'bookone' OR u.role = 'super_admin')
       AND ((g.member_ids IS NULL AND m.hub_role <> 'finance') OR m.id = ANY (g.member_ids)))
$$;

-- ---------- Guard G27 on grants: 106's functions, with purposes and emergency access ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_access_grants() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s access_grant_settings;
  max_days integer;
  gap text;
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
    ELSIF NEW.status = 'active' AND NEW.requested_by_kind = 'system' THEN
      -- Emergency access (design 8.6): two operators approved it; for the one who asked, read-only, at most 24 hours.
      IF NEW.purpose <> 'bookone_support' OR NEW.granted_by IS NOT NULL OR NEW.write_access OR NEW.sensitive OR NOT EXISTS (
        SELECT 1 FROM emergency_access_requests e
          JOIN partner_members m ON m.partner_id = NEW.partner_id AND m.user_id = e.requested_by AND m.status = 'active'
         WHERE e.id = NEW.purpose_id AND e.tenant_id = NEW.tenant_id AND e.status = 'approved' AND e.grant_id IS NULL
           AND e.decided_by <> e.requested_by AND e.requested_by = NEW.requested_by AND NEW.member_ids = ARRAY[m.id]
           AND NOT EXISTS (SELECT 1 FROM access_grants x WHERE x.purpose_id = e.id)) THEN
        PERFORM coreguard.fail('G27', 'emergency access is read-only and needs two BookOne operators');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM tenant_roles WHERE id = NEW.role_id AND template_key = 'viewer') THEN
        PERFORM coreguard.fail('G27', 'emergency access works in the Viewer job');
      END IF;
      IF NEW.starts_at < now() - interval '5 minutes' OR NEW.starts_at > now() + interval '5 minutes'
         OR NEW.ends_at - NEW.starts_at > interval '24 hours' THEN
        PERFORM coreguard.fail('G27', 'emergency access starts now and lasts at most 24 hours');
      END IF;
      NEW.decided_at := now();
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
    gap := public.access_grant_purpose_gap(NEW);
    IF gap IS NOT NULL THEN
      PERFORM coreguard.fail('G27', gap);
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
    gap := public.access_grant_purpose_gap(NEW);
    IF gap IS NOT NULL THEN
      PERFORM coreguard.fail('G27', gap);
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
    IF OLD.created_at > now() - make_interval(days => s.request_days) AND public.access_grant_purpose_gap(OLD) IS NULL THEN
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

-- As in 106; and emergency access changes nothing in the books.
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
  IF coreguard.maintenance_reason() IS NULL AND public.access_grant_is_emergency(m.grant_id)
     AND NEW.action !~* '^(view|read|export|print|download)' THEN
    PERFORM coreguard.fail('G27', 'emergency access is read-only');
  END IF;
  NEW.via_grant_id := m.grant_id;
  INSERT INTO external_access_log (grant_id, tenant_id, user_id, kind, what, ref)
  VALUES (m.grant_id, NEW.tenant_id, NEW.user_id, 'write', left(concat_ws(' ', NEW.action, NEW.table_name), 200), NEW.record_id::text);
  RETURN NEW;
END $$;

-- Only BookOne operators are members of BookOne's own organisation.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_bookone_members() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NULL AND NEW.partner_id = public.bookone_partner_id() AND NEW.status = 'active'
     AND NOT public.is_bookone_operator(NEW.user_id) THEN
    PERFORM coreguard.fail('G27', 'only BookOne operators belong to BookOne''s own support');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_bookone_members ON public.partner_members;
CREATE TRIGGER cg_g27_bookone_members BEFORE INSERT OR UPDATE ON public.partner_members
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_bookone_members();

-- ---------- Guard G27 part 2: support links ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Colombo')::date;
  other text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'a support partner link is ended, never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' OR NEW.decided_by IS NOT NULL OR NEW.started_at IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'a support partner link starts as a proposal the other side answers');
    END IF;
    IF NOT public.is_support_partner(NEW.partner_id) THEN
      PERFORM coreguard.fail('G27', 'only a live support partner can support a company');
    END IF;
    IF NEW.proposed_by_kind = 'company' AND NOT EXISTS (
      SELECT 1 FROM users u WHERE u.id::text = NEW.proposed_by AND public.access_grant_can_decide(NEW.tenant_id, u.id, false)) THEN
      PERFORM coreguard.fail('G27', 'a support partner is chosen by an owner or admin of the company');
    END IF;
    IF NEW.proposed_by_kind = 'partner' AND NOT public.partner_member_is(NEW.partner_id, NEW.proposed_by, ARRAY['owner', 'admin']) THEN
      PERFORM coreguard.fail('G27', 'a company is invited by an owner or admin of the partner');
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.tenant_id, NEW.partner_id, NEW.proposed_by_kind, NEW.proposed_by, NEW.note, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.partner_id, OLD.proposed_by_kind, OLD.proposed_by, OLD.note, OLD.created_at) THEN
    PERFORM coreguard.fail('G27', 'a support partner link names one company and one partner');
  END IF;
  IF NEW.status = OLD.status THEN
    -- Only the planned end of an active link, and when both sides were told, change without a move.
    IF (NEW.decided_by, NEW.decided_at, NEW.starts_on, NEW.started_at, NEW.ended_at) IS DISTINCT FROM
       (OLD.decided_by, OLD.decided_at, OLD.starts_on, OLD.started_at, OLD.ended_at)
       OR (OLD.status <> 'active' AND (NEW.ends_on, NEW.ended_by, NEW.end_reason) IS DISTINCT FROM (OLD.ends_on, OLD.ended_by, OLD.end_reason)) THEN
      PERFORM coreguard.fail('G27', 'a support partner link never changes; a new one is proposed');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'proposed' AND NEW.status IN ('active', 'scheduled', 'declined') THEN
    IF NEW.decided_by IS NULL OR NEW.decided_at IS NULL THEN
      PERFORM coreguard.fail('G27', 'an answer names who gave it');
    END IF;
    other := CASE OLD.proposed_by_kind WHEN 'company' THEN 'partner' ELSE 'company' END;
    IF (other = 'partner' AND NOT public.partner_member_is(NEW.partner_id, NEW.decided_by, ARRAY['owner', 'admin']))
       OR (other = 'company' AND NOT EXISTS (
         SELECT 1 FROM users u WHERE u.id::text = NEW.decided_by AND public.access_grant_can_decide(NEW.tenant_id, u.id, false))) THEN
      PERFORM coreguard.fail('G27', format('the %s''s owner or admin answers this', other));
    END IF;
  ELSIF NOT ((OLD.status = 'proposed' AND NEW.status IN ('withdrawn', 'lapsed'))
          OR (OLD.status = 'scheduled' AND NEW.status IN ('active', 'withdrawn', 'lapsed'))
          OR (OLD.status = 'active' AND NEW.status = 'ended')) THEN
    PERFORM coreguard.fail('G27', format('a support partner link does not move from %s to %s', OLD.status, NEW.status));
  END IF;
  IF NEW.status IN ('active', 'scheduled') AND NOT public.is_support_partner(NEW.partner_id) THEN
    PERFORM coreguard.fail('G27', 'only a live support partner can support a company');
  END IF;
  IF NEW.status = 'scheduled' AND (NEW.starts_on IS NULL OR NEW.starts_on <= today) THEN
    PERFORM coreguard.fail('G27', 'a planned change has a later date');
  END IF;
  IF NEW.status = 'active' THEN
    IF OLD.status = 'scheduled' AND OLD.starts_on > today THEN
      PERFORM coreguard.fail('G27', 'a planned change starts on its date');
    END IF;
    NEW.starts_on := today;
    NEW.started_at := now();
  END IF;
  IF NEW.status IN ('ended', 'withdrawn', 'lapsed') THEN
    IF coalesce(btrim(NEW.ended_by), '') = '' OR coalesce(btrim(NEW.end_reason), '') = '' THEN
      PERFORM coreguard.fail('G27', 'a support partner link that ends names by whom and why');
    END IF;
    NEW.ended_at := now();
  END IF;
  NEW.told_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_support_links ON public.support_links;
CREATE TRIGGER cg_g27_support_links BEFORE INSERT OR UPDATE OR DELETE ON public.support_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_links();

-- When a link ends: the partner's support and ticket access ends, and its open tickets go to the partner that starts
-- today, or to BookOne (design 10.2, 10.7).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_links_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  next_partner uuid;
BEGIN
  IF OLD.status = 'active' AND NEW.status = 'ended' THEN
    SELECT partner_id INTO next_partner FROM support_links
     WHERE tenant_id = NEW.tenant_id AND status = 'scheduled' AND starts_on <= (now() AT TIME ZONE 'Asia/Colombo')::date
       AND public.is_support_partner(partner_id);
    UPDATE access_grants SET status = 'revoked', ended_at = now(), ended_by = 'system', end_reason = 'The support partner changed.'
     WHERE tenant_id = NEW.tenant_id AND partner_id = NEW.partner_id AND purpose IN ('support', 'ticket') AND status = 'active';
    INSERT INTO support_ticket_messages (ticket_id, tenant_id, kind, author_kind, author_name, body)
    SELECT id, tenant_id, 'event', 'system', 'BookOne',
           CASE WHEN next_partner IS NULL THEN 'The support partner ended. BookOne support has this ticket now.' ELSE 'The support partner changed. The new partner has this ticket now.' END
      FROM support_tickets WHERE tenant_id = NEW.tenant_id AND partner_id = NEW.partner_id AND status <> 'closed';
    UPDATE support_tickets
       SET partner_id = next_partner,
           handler = CASE WHEN next_partner IS NULL OR handler = 'bookone' THEN 'bookone' ELSE 'partner' END,
           status = CASE WHEN status IN ('escalated', 'waiting_partner') AND next_partner IS NULL THEN 'open' ELSE status END
     WHERE tenant_id = NEW.tenant_id AND partner_id = NEW.partner_id AND status <> 'closed';
    -- Requests whose link or ticket is gone are not left waiting.
    UPDATE access_grants SET status = 'lapsed', ended_at = now(), ended_by = 'system', end_reason = 'The support partner changed.'
     WHERE tenant_id = NEW.tenant_id AND partner_id = NEW.partner_id AND purpose IN ('support', 'ticket') AND status = 'requested';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g27_support_links_end ON public.support_links;
CREATE TRIGGER cg_g27_support_links_end AFTER UPDATE ON public.support_links
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_links_end();

-- A partner, or its support role, that is suspended or ended: its companies fall back to BookOne at once (design 10.7).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_partner_stopped() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v_partner uuid;
BEGIN
  IF NEW.status = OLD.status OR NEW.status NOT IN ('suspended', 'terminated') THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'partner_roles' THEN
    IF to_jsonb(NEW) ->> 'role' <> 'support' THEN RETURN NULL; END IF;
    v_partner := (to_jsonb(NEW) ->> 'partner_id')::uuid;
  ELSE
    v_partner := NEW.id;
  END IF;
  UPDATE support_links SET status = 'ended', ended_by = 'system', end_reason = 'The partner no longer gives BookOne support.'
   WHERE partner_id = v_partner AND status = 'active';
  UPDATE support_links SET status = 'lapsed', ended_by = 'system', end_reason = 'The partner no longer gives BookOne support.'
   WHERE partner_id = v_partner AND status IN ('proposed', 'scheduled');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g27_support_partner_stopped ON public.partner_orgs;
CREATE TRIGGER cg_g27_support_partner_stopped AFTER UPDATE OF status ON public.partner_orgs
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_partner_stopped();
DROP TRIGGER IF EXISTS cg_g27_support_role_stopped ON public.partner_roles;
CREATE TRIGGER cg_g27_support_role_stopped AFTER UPDATE OF status ON public.partner_roles
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_partner_stopped();

-- ---------- Guard G27 part 2: tickets ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_tickets() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s support_settings;
  linked uuid;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'a ticket is closed, never deleted');
  END IF;
  SELECT * INTO s FROM support_settings WHERE id = 1;
  SELECT partner_id INTO linked FROM support_links WHERE tenant_id = NEW.tenant_id AND status = 'active';

  IF TG_OP = 'INSERT' THEN
    IF NEW.raised_by_kind = 'company' AND NOT EXISTS (
      SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = NEW.tenant_id AND m.user_id::text = NEW.raised_by
         AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G27', 'a ticket is raised by one of the company''s own people');
    END IF;
    IF NEW.raised_by_kind = 'partner' AND (linked IS NULL OR NEW.category = 'partner'
       OR NOT public.partner_member_is(linked, NEW.raised_by, ARRAY['owner', 'admin', 'agent'])) THEN
      PERFORM coreguard.fail('G27', 'a partner raises tickets only for a company it supports');
    END IF;
    IF NEW.status <> 'new' OR NEW.first_responded_at IS NOT NULL OR NEW.escalated_at IS NOT NULL OR NEW.resolved_at IS NOT NULL
       OR NEW.closed_at IS NOT NULL OR NEW.csat_score IS NOT NULL THEN
      PERFORM coreguard.fail('G27', 'a ticket starts new');
    END IF;
    -- Routing (design 10.4): the company's support partner; billing and complaints about the partner go to BookOne only.
    NEW.partner_id := CASE WHEN NEW.category IN ('billing', 'partner') THEN NULL ELSE linked END;
    NEW.handler := CASE WHEN NEW.partner_id IS NULL THEN 'bookone' ELSE 'partner' END;
    NEW.created_at := now();
    NEW.updated_at := now();
    -- A partner's own ticket needs no first answer from itself.
    NEW.first_due := CASE WHEN NEW.raised_by_kind = 'partner' AND NEW.handler = 'partner' THEN NULL
                          ELSE public.support_business_add(now(), (s.targets -> NEW.priority ->> 'first')::integer) END;
    NEW.fix_due := public.support_business_add(now(), (s.targets -> NEW.priority ->> 'fix')::integer);
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.number, NEW.tenant_id, NEW.raised_by_kind, NEW.raised_by, NEW.category, NEW.priority, NEW.subject, NEW.description,
      NEW.recording_url, NEW.page, NEW.browser, NEW.app_version, NEW.first_due, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.number, OLD.tenant_id, OLD.raised_by_kind, OLD.raised_by, OLD.category, OLD.priority, OLD.subject, OLD.description,
      OLD.recording_url, OLD.page, OLD.browser, OLD.app_version, OLD.first_due, OLD.created_at) THEN
    PERFORM coreguard.fail('G27', 'what a ticket says when it is raised never changes; add a message');
  END IF;
  IF OLD.first_responded_at IS NOT NULL AND (NEW.first_responded_at, NEW.first_response_partner_id)
     IS DISTINCT FROM (OLD.first_responded_at, OLD.first_response_partner_id) THEN
    PERFORM coreguard.fail('G27', 'the first answer to a ticket never changes');
  END IF;
  IF OLD.csat_score IS NOT NULL AND (NEW.csat_score, NEW.csat_comment, NEW.csat_by, NEW.csat_at)
     IS DISTINCT FROM (OLD.csat_score, OLD.csat_comment, OLD.csat_by, OLD.csat_at) THEN
    PERFORM coreguard.fail('G27', 'a rating is given once and never changes');
  END IF;
  IF OLD.csat_score IS NULL AND NEW.csat_score IS NOT NULL THEN
    IF OLD.status NOT IN ('resolved', 'closed') OR NEW.csat_by IS NULL OR NOT public.support_ticket_company_can(NEW.id, NEW.csat_by::text) THEN
      PERFORM coreguard.fail('G27', 'help is rated once it is resolved, by the person who asked or an owner or admin');
    END IF;
    NEW.csat_at := now();
  END IF;

  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id AND NEW.partner_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM support_links l WHERE l.tenant_id = NEW.tenant_id AND l.partner_id = NEW.partner_id AND l.status IN ('active', 'scheduled')) THEN
    PERFORM coreguard.fail('G27', 'a ticket goes only to the company''s own support partner');
  END IF;
  IF OLD.status = 'closed' AND NEW.partner_id IS NOT NULL AND NEW.partner_id IS DISTINCT FROM linked AND NEW.status = 'open' THEN
    NEW.partner_id := linked; -- reopened after the partner changed
    NEW.handler := CASE WHEN linked IS NULL THEN 'bookone' ELSE NEW.handler END;
  END IF;

  IF NEW.status <> OLD.status THEN
    IF NOT (CASE OLD.status
      WHEN 'new' THEN NEW.status IN ('open', 'waiting_customer', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'open' THEN NEW.status IN ('waiting_customer', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'waiting_customer' THEN NEW.status IN ('open', 'waiting_partner', 'escalated', 'resolved')
      WHEN 'waiting_partner' THEN NEW.status IN ('open', 'waiting_customer', 'escalated', 'resolved')
      WHEN 'escalated' THEN NEW.status IN ('open', 'waiting_customer', 'waiting_partner', 'resolved')
      WHEN 'resolved' THEN NEW.status IN ('open', 'closed')
      WHEN 'closed' THEN NEW.status = 'open'
      ELSE false END) THEN
      PERFORM coreguard.fail('G27', format('a ticket does not move from %s to %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status = 'waiting_partner' AND (NEW.handler <> 'bookone' OR NEW.partner_id IS NULL) THEN
      PERFORM coreguard.fail('G27', 'only BookOne waits for the partner');
    END IF;
    IF NEW.status = 'resolved' THEN NEW.resolved_at := now(); END IF;
    IF NEW.status = 'closed' THEN NEW.closed_at := now(); END IF;
    IF OLD.status IN ('resolved', 'closed') AND NEW.status = 'open' THEN
      IF OLD.resolved_at < now() - make_interval(days => s.reopen_days) THEN
        PERFORM coreguard.fail('G27', format('a ticket is reopened within %s days; after that, raise a new one', s.reopen_days));
      END IF;
      NEW.resolved_at := NULL;
      NEW.closed_at := NULL;
      NEW.fix_due := public.support_business_add(now(), (s.targets -> NEW.priority ->> 'fix')::integer);
    END IF;
  END IF;
  -- Handing over: the partner passes it to BookOne with a summary; BookOne may hand it back to a live support partner.
  IF NEW.status = 'escalated' AND (NEW.handler <> 'bookone' OR NEW.partner_id IS NULL OR NEW.escalated_at IS NULL
     OR coalesce(NEW.escalated_by, '') = '' OR length(btrim(coalesce(NEW.escalation_summary, ''))) < 10) THEN
    PERFORM coreguard.fail('G27', 'a ticket goes to BookOne with a summary of what the partner tried');
  END IF;
  IF OLD.handler = 'partner' AND NEW.handler = 'bookone' AND NEW.partner_id IS NOT NULL AND NEW.status <> 'escalated' THEN
    PERFORM coreguard.fail('G27', 'a ticket goes to BookOne by escalating it');
  END IF;
  IF OLD.handler = 'bookone' AND NEW.handler = 'partner' AND (NEW.partner_id IS NULL OR NEW.status <> 'open') THEN
    PERFORM coreguard.fail('G27', 'BookOne hands a ticket back only to the company''s support partner');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_support_tickets ON public.support_tickets;
CREATE TRIGGER cg_g27_support_tickets BEFORE INSERT OR UPDATE OR DELETE ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_tickets();

-- Access asked for from a ticket ends when it closes, moves to someone else, or BookOne hands it back (design 10.4).
CREATE OR REPLACE FUNCTION coreguard.trg_g27_support_tickets_end() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  closed boolean := NEW.status = 'closed' AND OLD.status <> 'closed';
  why text := CASE WHEN NEW.status = 'closed' THEN 'The ticket was closed.' ELSE 'The ticket went to someone else.' END;
BEGIN
  IF NOT closed AND NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id AND NEW.handler = OLD.handler THEN RETURN NULL; END IF;
  UPDATE access_grants SET status = CASE status WHEN 'active' THEN 'revoked' ELSE 'lapsed' END,
         ended_at = now(), ended_by = 'system', end_reason = why
   WHERE purpose_id = NEW.id AND status IN ('active', 'requested')
     AND ((purpose = 'ticket' AND (closed OR partner_id IS DISTINCT FROM NEW.partner_id))
       OR (purpose = 'bookone_support' AND requested_by_kind <> 'system' AND (closed OR NEW.handler = 'partner')));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g27_support_tickets_end ON public.support_tickets;
CREATE TRIGGER cg_g27_support_tickets_end AFTER UPDATE ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_support_tickets_end();

-- Messages and files: added by the people of the ticket, never changed.
CREATE OR REPLACE FUNCTION coreguard.trg_g27_ticket_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  t support_tickets;
  n jsonb;
  by_kind text;
  by_id text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM coreguard.fail('G27', 'a ticket''s messages and files are never changed or deleted');
  END IF;
  n := to_jsonb(NEW);
  by_kind := coalesce(n ->> 'author_kind', n ->> 'uploaded_by_kind');
  by_id := coalesce(n ->> 'author_id', n ->> 'uploaded_by');
  SELECT * INTO t FROM support_tickets WHERE id = NEW.ticket_id;
  IF t.id IS NULL OR t.tenant_id <> NEW.tenant_id THEN
    PERFORM coreguard.fail('G27', 'a message belongs to a ticket of its company');
  END IF;
  IF by_kind = 'system' THEN
    IF n ->> 'kind' <> 'event' THEN
      PERFORM coreguard.fail('G27', 'a message has an author');
    END IF;
    RETURN NEW;
  END IF;
  IF t.status = 'closed' AND coalesce(n ->> 'kind', 'file') <> 'event' THEN
    PERFORM coreguard.fail('G27', 'this ticket is closed; reopen it or raise a new one');
  END IF;
  IF by_kind = 'company' AND ((n ->> 'internal')::boolean IS TRUE OR NOT public.support_ticket_company_can(t.id, by_id)) THEN
    PERFORM coreguard.fail('G27', 'a ticket is answered by the person who raised it or an owner or admin of the company');
  END IF;
  IF by_kind = 'partner' THEN
    IF t.partner_id IS NULL OR NOT public.partner_member_is(t.partner_id, by_id, ARRAY['owner', 'admin', 'agent']) THEN
      PERFORM coreguard.fail('G27', 'a ticket is answered by the company''s support partner');
    END IF;
    IF t.handler = 'bookone' AND t.status <> 'waiting_partner' AND coalesce(n ->> 'kind', 'file') <> 'event' THEN
      PERFORM coreguard.fail('G27', 'BookOne has this ticket now; you can follow it, and answer when BookOne asks you');
    END IF;
  END IF;
  IF by_kind = 'bookone' AND NOT public.is_bookone_operator(by_id) THEN
    PERFORM coreguard.fail('G27', 'only a BookOne operator answers for BookOne');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_ticket_messages ON public.support_ticket_messages;
CREATE TRIGGER cg_g27_ticket_messages BEFORE INSERT OR UPDATE OR DELETE ON public.support_ticket_messages
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_ticket_history();
DROP TRIGGER IF EXISTS cg_g27_ticket_files ON public.support_ticket_files;
CREATE TRIGGER cg_g27_ticket_files BEFORE INSERT OR UPDATE OR DELETE ON public.support_ticket_files
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_ticket_history();

-- The first answer the company can see stops the first-response clock.
CREATE OR REPLACE FUNCTION public.trg_support_first_response() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.kind = 'message' AND NOT NEW.internal AND NEW.author_kind IN ('partner', 'bookone') THEN
    UPDATE support_tickets SET first_responded_at = now(),
           first_response_partner_id = CASE WHEN NEW.author_kind = 'partner' THEN partner_id END
     WHERE id = NEW.ticket_id AND first_responded_at IS NULL AND first_due IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_support_first_response ON public.support_ticket_messages;
CREATE TRIGGER trg_support_first_response AFTER INSERT ON public.support_ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_support_first_response();

-- ---------- Guard G27 part 2: emergency access ----------

CREATE OR REPLACE FUNCTION coreguard.trg_g27_emergency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G27', 'an emergency access request is never deleted');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'requested' OR NEW.decided_by IS NOT NULL OR NEW.grant_id IS NOT NULL OR NOT public.is_bookone_operator(NEW.requested_by) THEN
      PERFORM coreguard.fail('G27', 'emergency access is asked for by a BookOne operator and waits for a second one');
    END IF;
    NEW.created_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.reason, NEW.caller_name, NEW.caller_phone, NEW.verified_how, NEW.hours, NEW.requested_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.reason, OLD.caller_name, OLD.caller_phone, OLD.verified_how, OLD.hours, OLD.requested_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G27', 'an emergency access request never changes');
  END IF;
  IF NEW.status = OLD.status THEN
    -- Only the grant an approval opened is added, once.
    IF OLD.status <> 'approved' OR OLD.grant_id IS NOT NULL OR (NEW.decided_by, NEW.decided_at, NEW.decision_note) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at, OLD.decision_note) THEN
      PERFORM coreguard.fail('G27', 'an emergency access request never changes');
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'requested' THEN
    PERFORM coreguard.fail('G27', 'an emergency access request is decided once');
  END IF;
  IF NEW.status IN ('approved', 'declined') THEN
    IF NEW.decided_by IS NULL OR NOT public.is_bookone_operator(NEW.decided_by) OR NEW.decided_by = NEW.requested_by THEN
      PERFORM coreguard.fail('G27', 'emergency access needs a second BookOne operator, not the one who asked');
    END IF;
    IF NEW.status = 'approved' AND (OLD.created_at < now() - interval '24 hours' OR NOT public.is_bookone_operator(NEW.requested_by)) THEN
      PERFORM coreguard.fail('G27', 'an emergency access request is approved within 24 hours; ask again');
    END IF;
  ELSIF NEW.status = 'cancelled' AND NEW.decided_by IS DISTINCT FROM NEW.requested_by THEN
    PERFORM coreguard.fail('G27', 'an emergency access request is cancelled by the operator who asked');
  ELSIF NEW.status = 'lapsed' AND OLD.created_at > now() - interval '24 hours' THEN
    PERFORM coreguard.fail('G27', 'an emergency access request lapses after 24 hours');
  END IF;
  NEW.decided_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_emergency ON public.emergency_access_requests;
CREATE TRIGGER cg_g27_emergency BEFORE INSERT OR UPDATE OR DELETE ON public.emergency_access_requests
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_emergency();

CREATE OR REPLACE FUNCTION coreguard.trg_g27_emergency_acks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' OR NOT EXISTS (
    SELECT 1 FROM emergency_access_requests r WHERE r.id = NEW.request_id AND r.status = 'approved'
       AND public.access_grant_can_decide(r.tenant_id, NEW.user_id, false)) THEN
    PERFORM coreguard.fail('G27', 'emergency access is acknowledged once, by an owner or admin of the company');
  END IF;
  NEW.at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g27_emergency_acks ON public.emergency_access_acks;
CREATE TRIGGER cg_g27_emergency_acks BEFORE INSERT OR UPDATE OR DELETE ON public.emergency_access_acks
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g27_emergency_acks();

-- The second operator approves: the request and its grant in one step. Returns the grant.
CREATE OR REPLACE FUNCTION public.emergency_access_approve(p_request uuid, p_by text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r emergency_access_requests;
  v_role uuid;
  v_grant uuid := gen_random_uuid();
BEGIN
  UPDATE emergency_access_requests SET status = 'approved', decided_by = p_by WHERE id = p_request RETURNING * INTO r;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'support: that request was not found' USING ERRCODE = 'check_violation';
  END IF;
  SELECT id INTO v_role FROM tenant_roles WHERE tenant_id = r.tenant_id AND template_key = 'viewer' AND voided_at IS NULL ORDER BY slug LIMIT 1;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'support: the company has no Viewer job to work in' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO access_grants (id, tenant_id, partner_id, member_ids, purpose, purpose_id, role_id, write_access, sensitive, note,
                             ends_at, status, requested_by_kind, requested_by, decided_at)
  VALUES (v_grant, r.tenant_id, public.bookone_partner_id(), ARRAY[public.bookone_operator_member(r.requested_by)], 'bookone_support', r.id,
          v_role, false, false, left(r.reason, 500), now() + make_interval(hours => r.hours), 'active', 'system', r.requested_by, now());
  UPDATE emergency_access_requests SET grant_id = v_grant WHERE id = r.id;
  RETURN v_grant;
END $$;

-- ---------- Support link moves ----------

-- The other side says yes. With no support partner now, or nothing paid for, it starts at once; otherwise from the
-- company's next billing period, and the present partner's link gets that end. Returns the new status.
CREATE OR REPLACE FUNCTION public.support_link_accept(p_link uuid, p_by text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l support_links;
  cur support_links;
  v_from date;
  today date := (now() AT TIME ZONE 'Asia/Colombo')::date;
BEGIN
  SELECT * INTO l FROM support_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR l.status <> 'proposed' THEN
    RAISE EXCEPTION 'support: this has already been answered' USING ERRCODE = 'check_violation';
  END IF;
  -- A later choice replaces a change that is still planned.
  UPDATE support_links SET status = 'withdrawn', ended_by = p_by, end_reason = 'Another support partner was chosen.'
   WHERE tenant_id = l.tenant_id AND status = 'scheduled';
  SELECT * INTO cur FROM support_links WHERE tenant_id = l.tenant_id AND status = 'active' FOR UPDATE;
  v_from := CASE WHEN cur.id IS NULL THEN today ELSE public.support_change_date(l.tenant_id) END;
  IF v_from > today THEN
    UPDATE support_links SET status = 'scheduled', starts_on = v_from, decided_by = p_by, decided_at = now() WHERE id = l.id;
    UPDATE support_links SET ends_on = v_from, ended_by = p_by, end_reason = 'The company chose another support partner.', told_at = NULL WHERE id = cur.id;
    RETURN 'scheduled';
  END IF;
  IF cur.id IS NOT NULL THEN
    UPDATE support_links SET status = 'ended', ended_by = p_by, end_reason = 'The company chose another support partner.' WHERE id = cur.id;
  END IF;
  UPDATE support_links SET status = 'active', decided_by = p_by, decided_at = now() WHERE id = l.id;
  RETURN 'active';
END $$;

-- Either side ends an active link: at once when nothing is paid for, otherwise from the next billing period.
CREATE OR REPLACE FUNCTION public.support_link_leave(p_link uuid, p_by text, p_reason text) RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  l support_links;
  v_from date;
BEGIN
  SELECT * INTO l FROM support_links WHERE id = p_link AND status = 'active' FOR UPDATE;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'support: that support partner has already ended' USING ERRCODE = 'check_violation';
  END IF;
  v_from := public.support_change_date(l.tenant_id);
  IF v_from > (now() AT TIME ZONE 'Asia/Colombo')::date THEN
    UPDATE support_links SET ends_on = v_from, ended_by = p_by, end_reason = p_reason, told_at = NULL WHERE id = l.id;
  ELSE
    UPDATE support_links SET status = 'ended', ended_by = p_by, end_reason = p_reason WHERE id = l.id;
  END IF;
  RETURN v_from;
END $$;

-- The company changes its mind before the date: the present partner stays, and a planned one is withdrawn.
CREATE OR REPLACE FUNCTION public.support_link_keep(p_tenant uuid, p_by text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE support_links SET status = 'withdrawn', ended_by = p_by, end_reason = 'The company kept its present support partner.'
   WHERE tenant_id = p_tenant AND status = 'scheduled';
  UPDATE support_links SET ends_on = NULL, ended_by = NULL, end_reason = NULL, told_at = NULL
   WHERE tenant_id = p_tenant AND status = 'active' AND ends_on IS NOT NULL;
END $$;

-- Run with the access sweep: planned changes on their date, unanswered proposals, resolved tickets, old requests.
CREATE OR REPLACE FUNCTION public.support_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s support_settings;
  today date := (now() AT TIME ZONE 'Asia/Colombo')::date;
  n integer := 0;
  k integer;
BEGIN
  SELECT * INTO s FROM support_settings WHERE id = 1;
  UPDATE support_links SET status = 'ended' WHERE status = 'active' AND ends_on <= today;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE support_links SET status = 'lapsed', ended_by = 'system', end_reason = 'The partner no longer gives BookOne support.'
   WHERE status = 'scheduled' AND starts_on <= today AND NOT public.is_support_partner(partner_id);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE support_links l SET status = 'active' WHERE l.status = 'scheduled' AND l.starts_on <= today
     AND NOT EXISTS (SELECT 1 FROM support_links o WHERE o.tenant_id = l.tenant_id AND o.status = 'active');
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE support_links SET status = 'lapsed', ended_by = 'system', end_reason = 'Not answered in time.'
   WHERE status = 'proposed' AND created_at <= now() - make_interval(days => s.proposal_days);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  WITH done AS (
    UPDATE support_tickets SET status = 'closed'
     WHERE status = 'resolved' AND resolved_at <= now() - make_interval(days => s.close_days) RETURNING id, tenant_id)
  INSERT INTO support_ticket_messages (ticket_id, tenant_id, kind, author_kind, author_name, body)
  SELECT id, tenant_id, 'event', 'system', 'BookOne', 'Closed: resolved, and nobody reopened it.' FROM done;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  UPDATE emergency_access_requests SET status = 'lapsed' WHERE status = 'requested' AND created_at <= now() - interval '24 hours';
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END $$;

-- Settings: every priority has a first answer before its fix.
CREATE OR REPLACE FUNCTION public.trg_support_settings() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'support: the settings are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  FOREACH k IN ARRAY ARRAY['urgent', 'high', 'normal', 'low'] LOOP
    IF coalesce(NEW.targets -> k ->> 'first', '') !~ '^[0-9]{1,5}$' OR coalesce(NEW.targets -> k ->> 'fix', '') !~ '^[0-9]{1,5}$'
       OR (NEW.targets -> k ->> 'first')::integer < 15 OR (NEW.targets -> k ->> 'fix')::integer < (NEW.targets -> k ->> 'first')::integer THEN
      RAISE EXCEPTION 'support: % tickets need a first answer of at least 15 working minutes, and a fix time no shorter', k USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_support_settings ON public.support_settings;
CREATE TRIGGER trg_support_settings BEFORE INSERT OR UPDATE OR DELETE ON public.support_settings
  FOR EACH ROW EXECUTE FUNCTION public.trg_support_settings();

-- ---------- Row-level security ----------

ALTER TABLE public.support_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emergency_access_acks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS support_settings_read ON public.support_settings;
CREATE POLICY support_settings_read ON public.support_settings FOR SELECT USING (true);
DROP POLICY IF EXISTS business_holidays_read ON public.business_holidays;
CREATE POLICY business_holidays_read ON public.business_holidays FOR SELECT USING (true);
DROP POLICY IF EXISTS support_profiles_read ON public.support_profiles;
CREATE POLICY support_profiles_read ON public.support_profiles FOR SELECT USING (listed);
DROP POLICY IF EXISTS support_links_company_read ON public.support_links;
CREATE POLICY support_links_company_read ON public.support_links FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS support_links_hub_read ON public.support_links;
CREATE POLICY support_links_hub_read ON public.support_links FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS support_tickets_company_read ON public.support_tickets;
CREATE POLICY support_tickets_company_read ON public.support_tickets FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS support_tickets_hub_read ON public.support_tickets;
CREATE POLICY support_tickets_hub_read ON public.support_tickets FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS support_ticket_messages_company_read ON public.support_ticket_messages;
CREATE POLICY support_ticket_messages_company_read ON public.support_ticket_messages FOR SELECT
  USING (NOT internal AND tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS support_ticket_files_company_read ON public.support_ticket_files;
CREATE POLICY support_ticket_files_company_read ON public.support_ticket_files FOR SELECT
  USING (tenant_id::text = current_setting('app.current_tenant_id', true));
DROP POLICY IF EXISTS emergency_access_company_read ON public.emergency_access_requests;
CREATE POLICY emergency_access_company_read ON public.emergency_access_requests FOR SELECT
  USING (status = 'approved' AND tenant_id::text = current_setting('app.current_tenant_id', true));
