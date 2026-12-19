-- 102: partner registry, programme terms and the notification outbox (docs/PARTNER_PROGRAMME_DESIGN.md sections 7, 9.2,
-- 15.1 and 17; release P0, foundation F2).
-- A partner organisation applies from the Partner Hub with the same BookOne sign-in, accepts the partner agreement and the
-- terms of each role it applies for, adds documents and a payout account, and BookOne approves each role in Control Room.
-- People are sign-in accounts (auth_users, text ids): one person, one account across companies and partner organisations.
-- Identity and bank numbers are stored encrypted by the app (AES-256-GCM) with a keyed hash for matching; never in clear.
-- Every table is platform data: row-level security is on, a company connection sees nothing, and a Hub connection sees only
-- its own partner's rows (app.current_partner_id). Idempotent: runs on every start.

-- ---------- Notification outbox (section 17): email now, SMS later; the web process sends with retries ----------

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The same event is queued once (for example 'partner_role_decided:<role id>:<status>').
  dedupe_key varchar(200),
  channel varchar(10) NOT NULL DEFAULT 'email' CHECK (channel IN ('email')),
  recipient_email varchar(320) NOT NULL CHECK (recipient_email ~ '^[^@\s]+@[^@\s]+$'),
  recipient_user_id text,
  template varchar(60) NOT NULL,
  subject varchar(300) NOT NULL,
  body_text text NOT NULL,
  -- queued -> sending -> sent | queued (retry) | failed (after the last try) ; queued -> skipped (no mail provider)
  status varchar(10) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error varchar(500),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS notification_outbox_dedupe_uq ON public.notification_outbox (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_outbox_due_idx ON public.notification_outbox (next_attempt_at) WHERE status = 'queued';

-- In-app notifications for a person (Partner Hub now; the ERP later).
CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.auth_users(id) ON DELETE CASCADE,
  partner_id uuid,
  title varchar(200) NOT NULL,
  body varchar(1000),
  link varchar(300),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_notifications_user_idx ON public.user_notifications (user_id, created_at DESC);

-- ---------- Programme terms (section 9.2): versioned, never changed (guard G26 part 6) ----------

CREATE TABLE IF NOT EXISTS public.programme_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- 'partner' is the partner agreement every organisation accepts; the others are the terms of one role.
  role varchar(20) NOT NULL CHECK (role IN ('partner', 'referrer', 'support', 'reseller', 'provider')),
  version integer NOT NULL CHECK (version > 0),
  title varchar(200) NOT NULL,
  rates jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  body text NOT NULL CHECK (length(body) >= 40),
  -- sha256 of body, hex: an acceptance records it, so what was accepted can always be shown.
  text_hash char(64) NOT NULL,
  effective_from date NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT programme_terms_version_uq UNIQUE (role, version)
);

-- ---------- Partner organisations (section 7) ----------

CREATE TABLE IF NOT EXISTS public.partner_orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind varchar(12) NOT NULL CHECK (kind IN ('individual', 'business', 'bookone')),
  legal_name varchar(200) NOT NULL CHECK (length(btrim(legal_name)) >= 2),
  trading_name varchar(200),
  -- Business registration number and NIC (or passport): v1.<iv>.<tag>.<ct> and an HMAC for matching (section 9.8).
  reg_no_enc text,
  reg_no_hash char(64),
  nic_enc text,
  nic_hash char(64),
  tin varchar(30),
  vat_number varchar(30),
  email varchar(320) NOT NULL,
  phone varchar(30) NOT NULL,
  address varchar(500) NOT NULL,
  district varchar(60),
  -- applied -> needs_info | active | refused ; needs_info -> applied | active | refused ;
  -- active <-> suspended ; active | suspended -> terminated. Refused and terminated are final.
  status varchar(12) NOT NULL DEFAULT 'applied'
    CHECK (status IN ('applied', 'needs_info', 'active', 'suspended', 'terminated', 'refused')),
  status_reason varchar(500),
  tier varchar(10) NOT NULL DEFAULT 'silver' CHECK (tier IN ('silver', 'gold', 'platinum')),
  own_tenant_id uuid REFERENCES tenants(id),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_orgs_identity_ck CHECK (
    kind = 'bookone'
    OR (kind = 'individual' AND nic_enc IS NOT NULL AND nic_hash ~ '^[0-9a-f]{64}$')
    OR (kind = 'business' AND reg_no_enc IS NOT NULL AND reg_no_hash ~ '^[0-9a-f]{64}$')
  )
);
-- One live individual partner per NIC, one live business partner per registration number.
CREATE UNIQUE INDEX IF NOT EXISTS partner_orgs_nic_uq ON public.partner_orgs (nic_hash)
  WHERE kind = 'individual' AND status NOT IN ('refused', 'terminated');
CREATE UNIQUE INDEX IF NOT EXISTS partner_orgs_reg_uq ON public.partner_orgs (reg_no_hash)
  WHERE kind = 'business' AND status NOT IN ('refused', 'terminated');

-- Status history, written by the database on every status change; never changed.
CREATE TABLE IF NOT EXISTS public.partner_org_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigserial NOT NULL,
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  from_status varchar(12),
  to_status varchar(12) NOT NULL,
  reason varchar(500),
  actor text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_org_events_partner_idx ON public.partner_org_events (partner_id, seq);

-- ---------- Members (section 7.4) ----------

CREATE TABLE IF NOT EXISTS public.partner_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  user_id text NOT NULL REFERENCES public.auth_users(id),
  email varchar(320) NOT NULL,
  hub_role varchar(10) NOT NULL CHECK (hub_role IN ('owner', 'admin', 'agent', 'finance')),
  status varchar(10) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  added_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by text
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_members_active_uq ON public.partner_members (partner_id, user_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS partner_members_user_idx ON public.partner_members (user_id) WHERE status = 'active';

-- ---------- Roles (section 7.1 step 6) ----------

CREATE TABLE IF NOT EXISTS public.partner_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  role varchar(12) NOT NULL CHECK (role IN ('referrer', 'support', 'reseller', 'provider')),
  -- applied -> active | refused ; active <-> suspended ; active | suspended -> terminated. Refused and terminated are final.
  status varchar(12) NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'active', 'suspended', 'terminated', 'refused')),
  -- The terms version the role runs under: set when it goes active, never changed after.
  terms_id uuid REFERENCES public.programme_terms(id),
  decided_by text,
  second_approver text,
  decided_at timestamptz,
  decision_reason varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_roles_uq UNIQUE (partner_id, role)
);

-- ---------- Documents (section 7.1 step 3): stored privately under partners/<id>/documents/ ----------

CREATE TABLE IF NOT EXISTS public.partner_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  kind varchar(30) NOT NULL
    CHECK (kind IN ('nic', 'passport', 'business_registration', 'bank_proof', 'licence', 'insurance', 'other')),
  storage_key varchar(400) NOT NULL,
  file_name varchar(200) NOT NULL,
  content_type varchar(100) NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 12582912),
  expires_on date,
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note varchar(500),
  uploaded_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT partner_documents_key_ck CHECK (storage_key LIKE 'partners/' || partner_id::text || '/documents/%')
);
CREATE INDEX IF NOT EXISTS partner_documents_partner_idx ON public.partner_documents (partner_id, created_at DESC);

-- ---------- Payout accounts (section 7.1 step 4, 9.6): a change is a new row; verified by BookOne ----------

CREATE TABLE IF NOT EXISTS public.partner_payout_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  bank_name varchar(120) NOT NULL,
  branch varchar(120) NOT NULL,
  account_name varchar(200) NOT NULL,
  account_no_enc text NOT NULL,
  account_no_hash char(64) NOT NULL CHECK (account_no_hash ~ '^[0-9a-f]{64}$'),
  account_last4 varchar(4) NOT NULL CHECK (account_last4 ~ '^[0-9]{1,4}$'),
  proof_document_id uuid NOT NULL REFERENCES public.partner_documents(id),
  -- pending -> verified | rejected ; verified -> replaced (a newer account was verified). Rejected and replaced are final.
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected', 'replaced')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note varchar(500),
  -- Payouts may use it from this date: a changed account waits (setting, 7 days) to defeat account takeover.
  usable_from date,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_payout_accounts_verified_uq ON public.partner_payout_accounts (partner_id)
  WHERE status = 'verified';

-- ---------- Terms acceptances (section 7.1 step 5, 20.6): never changed (guard G26 part 6) ----------

CREATE TABLE IF NOT EXISTS public.partner_terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  terms_id uuid NOT NULL REFERENCES public.programme_terms(id),
  text_hash char(64) NOT NULL,
  accepted_by text NOT NULL REFERENCES public.auth_users(id),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip varchar(64),
  user_agent varchar(400),
  CONSTRAINT partner_terms_acceptances_uq UNIQUE (partner_id, terms_id)
);

-- Programme settings for the registry (one row; Control Room → Partners → Settings).
CREATE TABLE IF NOT EXISTS public.partner_programme_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  applications_open boolean NOT NULL DEFAULT true,
  payout_account_wait_days integer NOT NULL DEFAULT 7 CHECK (payout_account_wait_days BETWEEN 0 AND 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO public.partner_programme_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------- Rules ----------

-- G26 part 6 (guard functions live in the coreguard schema, like every guard; CG-P01 checks they exist).
-- G26 part 6: terms are never changed or deleted, and the stored hash is the hash of the text.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_programme_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'G26: programme terms are never changed or deleted; publish a new version' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.text_hash IS DISTINCT FROM encode(sha256(convert_to(NEW.body, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'G26: the terms hash is not the hash of the text' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.version > 1 AND NOT EXISTS (
    SELECT 1 FROM public.programme_terms t WHERE t.role = NEW.role AND t.version = NEW.version - 1 AND t.effective_from <= NEW.effective_from
  ) THEN
    RAISE EXCEPTION 'G26: a terms version follows the previous one and does not start before it' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_programme_terms ON public.programme_terms;
CREATE TRIGGER cg_g26_programme_terms BEFORE INSERT OR UPDATE OR DELETE ON public.programme_terms
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_programme_terms();
DROP FUNCTION IF EXISTS public.trg_g26_programme_terms();

-- G26 part 6: an acceptance is written once, by a member of the partner, with the hash of the terms it accepts.
CREATE OR REPLACE FUNCTION coreguard.trg_g26_terms_acceptances() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'G26: a terms acceptance is never changed or deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.text_hash IS DISTINCT FROM (SELECT t.text_hash FROM public.programme_terms t WHERE t.id = NEW.terms_id) THEN
    RAISE EXCEPTION 'G26: an acceptance names the text it accepts' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.partner_members m
     WHERE m.partner_id = NEW.partner_id AND m.user_id = NEW.accepted_by AND m.status = 'active' AND m.hub_role IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'G26: terms are accepted by an owner or admin of the partner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g26_terms_acceptances ON public.partner_terms_acceptances;
CREATE TRIGGER cg_g26_terms_acceptances BEFORE INSERT OR UPDATE OR DELETE ON public.partner_terms_acceptances
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g26_terms_acceptances();
DROP FUNCTION IF EXISTS public.trg_g26_terms_acceptances();

-- Partner organisations: statuses move only as allowed; identity numbers never change; every change is in the history.
CREATE OR REPLACE FUNCTION public.trg_partner_orgs_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partners: a partner organisation is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('applied') AND NEW.kind <> 'bookone' THEN
      RAISE EXCEPTION 'partners: a partner starts as applied' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind <> OLD.kind OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at
     OR NEW.nic_hash IS DISTINCT FROM OLD.nic_hash OR NEW.reg_no_hash IS DISTINCT FROM OLD.reg_no_hash
     OR NEW.nic_enc IS DISTINCT FROM OLD.nic_enc OR NEW.reg_no_enc IS DISTINCT FROM OLD.reg_no_enc THEN
    RAISE EXCEPTION 'partners: the kind and identity numbers of a partner never change (section 7.5: a new organisation instead)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('refused', 'terminated') THEN
    RAISE EXCEPTION 'partners: a % partner is final', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    ok := CASE OLD.status
      WHEN 'applied' THEN NEW.status IN ('needs_info', 'active', 'refused')
      WHEN 'needs_info' THEN NEW.status IN ('applied', 'active', 'refused')
      WHEN 'active' THEN NEW.status IN ('suspended', 'terminated')
      WHEN 'suspended' THEN NEW.status IN ('active', 'terminated')
      ELSE false END;
    IF NOT ok THEN
      RAISE EXCEPTION 'partners: a partner cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('needs_info', 'refused', 'suspended', 'terminated') AND coalesce(btrim(NEW.status_reason), '') = '' THEN
      RAISE EXCEPTION 'partners: a reason is needed to move a partner to %', NEW.status USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_orgs_rules ON public.partner_orgs;
CREATE TRIGGER trg_partner_orgs_rules BEFORE INSERT OR UPDATE OR DELETE ON public.partner_orgs
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_orgs_rules();

-- After a partner is added or changes status: the history row, and ending the organisation ends its roles.
CREATE OR REPLACE FUNCTION public.trg_partner_orgs_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.partner_org_events (partner_id, from_status, to_status, reason, actor)
      VALUES (NEW.id, NULL, NEW.status, NULL, NEW.created_by);
  ELSIF NEW.status <> OLD.status THEN
    INSERT INTO public.partner_org_events (partner_id, from_status, to_status, reason, actor)
      VALUES (NEW.id, OLD.status, NEW.status, NEW.status_reason, nullif(current_setting('app.partner_actor', true), ''));
    IF NEW.status IN ('refused', 'terminated') THEN
      UPDATE public.partner_roles SET status = CASE WHEN status = 'applied' THEN 'refused' ELSE 'terminated' END,
             decision_reason = coalesce(decision_reason, NEW.status_reason)
       WHERE partner_id = NEW.id AND status NOT IN ('refused', 'terminated');
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_partner_orgs_history ON public.partner_orgs;
CREATE TRIGGER trg_partner_orgs_history AFTER INSERT OR UPDATE ON public.partner_orgs
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_orgs_history();

CREATE OR REPLACE FUNCTION public.trg_partner_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'partners: % is never changed or deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END $$;
DROP TRIGGER IF EXISTS trg_partner_org_events_append ON public.partner_org_events;
CREATE TRIGGER trg_partner_org_events_append BEFORE UPDATE OR DELETE ON public.partner_org_events
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_append_only();

-- Members: an organisation always keeps an active owner; a removed member stays removed.
CREATE OR REPLACE FUNCTION public.trg_partner_members_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partners: a member is removed, never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.partner_id <> OLD.partner_id OR NEW.user_id <> OLD.user_id OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'partners: a membership names one person in one organisation' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'removed' THEN
      RAISE EXCEPTION 'partners: a removed member stays removed (invite them again)' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'removed' AND (NEW.removed_at IS NULL OR NEW.removed_by IS NULL) THEN
      RAISE EXCEPTION 'partners: a removal records when and by whom' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_members_rules ON public.partner_members;
CREATE TRIGGER trg_partner_members_rules BEFORE UPDATE OR DELETE ON public.partner_members
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_members_rules();

CREATE OR REPLACE FUNCTION public.trg_partner_members_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.partner_members m WHERE m.partner_id = NEW.partner_id AND m.status = 'active' AND m.hub_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'partners: an organisation keeps at least one active owner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_partner_members_owner ON public.partner_members;
CREATE CONSTRAINT TRIGGER trg_partner_members_owner AFTER UPDATE ON public.partner_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trg_partner_members_owner();

-- Roles: a role goes live only for an active organisation, under terms of that role the organisation accepted, with the
-- partner agreement accepted, an owner who signs in with two-factor, a verified identity document and a decision by an operator.
CREATE OR REPLACE FUNCTION public.trg_partner_roles_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ok boolean;
  org public.partner_orgs;
  agreement uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partners: a role is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'applied' OR NEW.terms_id IS NOT NULL OR NEW.decided_by IS NOT NULL THEN
      RAISE EXCEPTION 'partners: a role starts as applied' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.partner_id <> OLD.partner_id OR NEW.role <> OLD.role OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'partners: a role names one organisation and one role' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.terms_id IS NOT NULL AND NEW.terms_id IS DISTINCT FROM OLD.terms_id THEN
    RAISE EXCEPTION 'partners: the terms of a live role never change (section 9.2)' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('refused', 'terminated') THEN
    RAISE EXCEPTION 'partners: a % role is final', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    ok := CASE OLD.status
      WHEN 'applied' THEN NEW.status IN ('active', 'refused')
      WHEN 'active' THEN NEW.status IN ('suspended', 'terminated')
      WHEN 'suspended' THEN NEW.status IN ('active', 'terminated')
      ELSE false END;
    IF NOT ok THEN
      RAISE EXCEPTION 'partners: a role cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('refused', 'suspended', 'terminated') AND coalesce(btrim(NEW.decision_reason), '') = '' THEN
      RAISE EXCEPTION 'partners: a reason is needed to move a role to %', NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'active' THEN
      SELECT * INTO org FROM public.partner_orgs WHERE id = NEW.partner_id;
      IF org.status <> 'active' THEN
        RAISE EXCEPTION 'partners: a role goes live only for an active partner' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.decided_by IS NULL THEN
        RAISE EXCEPTION 'partners: a role goes live by a BookOne decision' USING ERRCODE = 'check_violation';
      END IF;
      IF OLD.status = 'applied' THEN
        IF NEW.terms_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.programme_terms t
           JOIN public.partner_terms_acceptances a ON a.terms_id = t.id AND a.partner_id = NEW.partner_id
           WHERE t.id = NEW.terms_id AND t.role = NEW.role
        ) THEN
          RAISE EXCEPTION 'partners: a role goes live under terms of that role the partner accepted' USING ERRCODE = 'check_violation';
        END IF;
        SELECT t.id INTO agreement FROM public.programme_terms t
         WHERE t.role = 'partner' AND t.effective_from <= current_date ORDER BY t.version DESC LIMIT 1;
        IF agreement IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.partner_terms_acceptances a
            JOIN public.programme_terms t ON t.id = a.terms_id AND t.role = 'partner'
           WHERE a.partner_id = NEW.partner_id
        ) THEN
          RAISE EXCEPTION 'partners: the partner agreement is accepted before a role goes live' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.partner_documents d
           WHERE d.partner_id = NEW.partner_id AND d.status = 'verified'
             AND d.kind IN ('nic', 'passport', 'business_registration')
             AND (d.expires_on IS NULL OR d.expires_on >= current_date)
        ) THEN
          RAISE EXCEPTION 'partners: a verified identity document is needed before a role goes live' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.partner_members m
          JOIN public.auth_user_mfa f ON f.user_id = m.user_id AND f.status = 'active'
         WHERE m.partner_id = NEW.partner_id AND m.status = 'active' AND m.hub_role = 'owner'
      ) THEN
        RAISE EXCEPTION 'partners: the owner turns on two-factor sign-in before a role goes live (section 19.1)'
          USING ERRCODE = 'check_violation';
      END IF;
      NEW.decided_at := now();
    ELSIF NEW.status = 'refused' THEN
      NEW.decided_at := now();
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_roles_rules ON public.partner_roles;
CREATE TRIGGER trg_partner_roles_rules BEFORE INSERT OR UPDATE OR DELETE ON public.partner_roles
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_roles_rules();

-- Documents: only the review fields change, once; never deleted.
CREATE OR REPLACE FUNCTION public.trg_partner_documents_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partners: a document is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.partner_id <> OLD.partner_id OR NEW.kind <> OLD.kind OR NEW.storage_key <> OLD.storage_key
     OR NEW.file_name <> OLD.file_name OR NEW.size_bytes <> OLD.size_bytes OR NEW.uploaded_by <> OLD.uploaded_by
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'partners: a document never changes; upload a new one' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'partners: a document is reviewed once' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.reviewed_by IS NULL THEN
      RAISE EXCEPTION 'partners: a review records who reviewed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'rejected' AND coalesce(btrim(NEW.review_note), '') = '' THEN
      RAISE EXCEPTION 'partners: a rejected document says why' USING ERRCODE = 'check_violation';
    END IF;
    NEW.reviewed_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_documents_rules ON public.partner_documents;
CREATE TRIGGER trg_partner_documents_rules BEFORE UPDATE OR DELETE ON public.partner_documents
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_documents_rules();

-- Payout accounts: details never change (a new row instead); verified only with a verified bank proof of the same partner,
-- in the partner's own name, by someone who is not a member of the partner; verifying replaces the earlier verified account
-- and sets when payouts may use it.
CREATE OR REPLACE FUNCTION public.trg_partner_payout_accounts_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  wait_days integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partners: a payout account is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.usable_from IS NOT NULL THEN
      RAISE EXCEPTION 'partners: a payout account starts as pending' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.partner_documents d WHERE d.id = NEW.proof_document_id AND d.partner_id = NEW.partner_id
                    AND d.kind = 'bank_proof') THEN
      RAISE EXCEPTION 'partners: a payout account names a bank letter or statement of the same partner' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.partner_id <> OLD.partner_id OR NEW.bank_name <> OLD.bank_name OR NEW.branch <> OLD.branch
     OR NEW.account_name <> OLD.account_name OR NEW.account_no_enc <> OLD.account_no_enc
     OR NEW.account_no_hash <> OLD.account_no_hash OR NEW.account_last4 <> OLD.account_last4
     OR NEW.proof_document_id <> OLD.proof_document_id
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'partners: payout details never change; add a new account' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('verified', 'rejected'))
      OR (OLD.status = 'verified' AND NEW.status = 'replaced')
    ) THEN
      RAISE EXCEPTION 'partners: a payout account cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IN ('verified', 'rejected') THEN
      IF NEW.reviewed_by IS NULL THEN
        RAISE EXCEPTION 'partners: a review records who reviewed' USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM public.partner_members m WHERE m.partner_id = NEW.partner_id AND m.user_id = NEW.reviewed_by) THEN
        RAISE EXCEPTION 'partners: a member of the partner does not verify its own payout account' USING ERRCODE = 'check_violation';
      END IF;
      NEW.reviewed_at := now();
    END IF;
    IF NEW.status = 'rejected' AND coalesce(btrim(NEW.review_note), '') = '' THEN
      RAISE EXCEPTION 'partners: a rejected payout account says why' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'verified' THEN
      IF NOT EXISTS (SELECT 1 FROM public.partner_documents d WHERE d.id = NEW.proof_document_id AND d.status = 'verified') THEN
        RAISE EXCEPTION 'partners: verify the bank letter or statement first' USING ERRCODE = 'check_violation';
      END IF;
      SELECT payout_account_wait_days INTO wait_days FROM public.partner_programme_settings WHERE id = 1;
      -- The first account is usable at once; a changed account waits.
      IF EXISTS (SELECT 1 FROM public.partner_payout_accounts a WHERE a.partner_id = NEW.partner_id AND a.status = 'verified' AND a.id <> NEW.id) THEN
        UPDATE public.partner_payout_accounts SET status = 'replaced'
         WHERE partner_id = NEW.partner_id AND status = 'verified' AND id <> NEW.id;
        NEW.usable_from := current_date + coalesce(wait_days, 7);
      ELSE
        NEW.usable_from := current_date;
      END IF;
    END IF;
  ELSIF NEW.usable_from IS DISTINCT FROM OLD.usable_from OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
    RAISE EXCEPTION 'partners: the review of a payout account is written once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_payout_accounts_rules ON public.partner_payout_accounts;
CREATE TRIGGER trg_partner_payout_accounts_rules BEFORE INSERT OR UPDATE OR DELETE ON public.partner_payout_accounts
  FOR EACH ROW EXECUTE FUNCTION public.trg_partner_payout_accounts_rules();

-- The outbox: what was sent stays sent.
CREATE OR REPLACE FUNCTION public.trg_notification_outbox_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'notifications: the outbox keeps what was sent' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('sent', 'skipped') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'notifications: a % message is final', OLD.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.recipient_email <> OLD.recipient_email OR NEW.subject <> OLD.subject OR NEW.body_text <> OLD.body_text
     OR NEW.template <> OLD.template OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'notifications: a queued message never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notification_outbox_rules ON public.notification_outbox;
CREATE TRIGGER trg_notification_outbox_rules BEFORE UPDATE OR DELETE ON public.notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.trg_notification_outbox_rules();

-- ---------- Row-level security: platform data; a Hub connection sees only its own partner ----------

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programme_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_orgs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_org_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_payout_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_programme_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS partner_orgs_hub_read ON public.partner_orgs;
CREATE POLICY partner_orgs_hub_read ON public.partner_orgs FOR SELECT
  USING (id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_members_hub_read ON public.partner_members;
CREATE POLICY partner_members_hub_read ON public.partner_members FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_roles_hub_read ON public.partner_roles;
CREATE POLICY partner_roles_hub_read ON public.partner_roles FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_documents_hub_read ON public.partner_documents;
CREATE POLICY partner_documents_hub_read ON public.partner_documents FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_payout_accounts_hub_read ON public.partner_payout_accounts;
CREATE POLICY partner_payout_accounts_hub_read ON public.partner_payout_accounts FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_terms_acceptances_hub_read ON public.partner_terms_acceptances;
CREATE POLICY partner_terms_acceptances_hub_read ON public.partner_terms_acceptances FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS partner_org_events_hub_read ON public.partner_org_events;
CREATE POLICY partner_org_events_hub_read ON public.partner_org_events FOR SELECT
  USING (partner_id::text = current_setting('app.current_partner_id', true));
DROP POLICY IF EXISTS programme_terms_hub_read ON public.programme_terms;
CREATE POLICY programme_terms_hub_read ON public.programme_terms FOR SELECT
  USING (coalesce(current_setting('app.current_partner_id', true), '') <> '');

-- ---------- First terms (section 9.2 defaults, owner decision D5): a later version replaces them for new partners ----------

DO $$
DECLARE
  agreement text := 'BookOne Partner Agreement, version 1.' || E'\n\n'
    || 'By accepting, the partner organisation agrees to the BookOne partner programme as published in the Partner Hub: '
    || 'it gives true details about itself, keeps its sign-in secure with two-factor sign-in, follows the code of conduct, '
    || 'never misuses the BookOne name, never sees a customer''s books without that customer''s permission, and accepts that '
    || 'BookOne may suspend or end its participation for fraud or a serious breach. BookOne pays what the partner has earned '
    || 'under the terms of each role, to the partner''s own verified bank account, less any tax BookOne must withhold. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final agreement; a new version will be published for acceptance.';
  referral text := 'BookOne Referral Terms, version 1.' || E'\n\n'
    || 'Commission: 15 percent of what a referred company actually pays BookOne for its licence and add-ons (not AI credits), '
    || 'for as long as that company keeps paying. A company is referred by at most one partner: a registered lead, then a code '
    || 'at sign-up, then the last referral link clicked within 90 days. The referral is fixed at the company''s first cleared '
    || 'payment. Commission becomes payable 45 days after each payment clears and is paid on the 10th of the month once at least '
    || 'LKR 5,000 is payable. Refunds and chargebacks take back the commission they earned. Self-referral, paying for your own '
    || 'referrals and false claims are not allowed. The referred company gets 20 percent off its licence for its first 3 paid months. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final terms.';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'partner') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('partner', 1, 'BookOne Partner Agreement', '{}'::jsonb, '{}'::jsonb, agreement,
            encode(sha256(convert_to(agreement, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-102');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'referrer') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('referrer', 1, 'BookOne Referral Terms',
            '{"commission_bp": 1500, "welcome_discount_bp": 2000, "welcome_discount_months": 3, "partner_share_cap_bp": 3500}'::jsonb,
            '{"attribution_window_days": 90, "lead_valid_days": 90, "hold_days": 45, "minimum_payout": 5000, "payout_day": 10, "win_back_months": 12, "dispute_days": 30}'::jsonb,
            referral, encode(sha256(convert_to(referral, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-102');
  END IF;
END $$;
