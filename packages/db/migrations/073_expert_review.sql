-- 073_expert_review.sql (CHG-20261208-expert-certification): expert certification of the golden companies. Runs on every start.
-- The tables match packages/db/src/schema/review.ts. On a running stack the schema push (step 1) has made them already and
-- these CREATE TABLE IF NOT EXISTS do nothing; they make the migration whole for CoreGuard's scratch databases.
CREATE TABLE IF NOT EXISTS review_experts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(254) NOT NULL,
  full_name varchar(160),
  mobile varchar(30),
  password_hash text,
  status varchar(20) NOT NULL DEFAULT 'invited',
  expertise jsonb NOT NULL DEFAULT '[]'::jsonb,
  declaration_at timestamptz,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  invited_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS review_experts_email_uq ON review_experts (email);

CREATE TABLE IF NOT EXISTS review_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES review_experts(id),
  temp_password_hash text NOT NULL,
  valid_until timestamptz,
  used_at timestamptz,
  revoked_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  sent_by uuid REFERENCES users(id),
  email_sent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_invites_expert_idx ON review_invites (expert_id);

CREATE TABLE IF NOT EXISTS review_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES review_experts(id),
  token_hash varchar(64) NOT NULL,
  setup_only boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS review_sessions_token_uq ON review_sessions (token_hash);

CREATE TABLE IF NOT EXISTS review_qualifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES review_experts(id),
  kind varchar(30) NOT NULL,
  title varchar(160) NOT NULL,
  institution varchar(160),
  year integer,
  membership_no varchar(60),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_qualifications_expert_idx ON review_qualifications (expert_id);

CREATE TABLE IF NOT EXISTS review_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title varchar(200) NOT NULL,
  issuer varchar(160),
  version_label varchar(80),
  effective_date varchar(10),
  file_key text,
  file_name varchar(200),
  url text,
  uploaded_by uuid REFERENCES users(id),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS golden_event_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES review_experts(id),
  company_code varchar(10) NOT NULL,
  event_id varchar(20) NOT NULL,
  fingerprint varchar(64) NOT NULL,
  decision varchar(20) NOT NULL,
  reasoning text NOT NULL,
  proposed_entry text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS golden_event_reviews_event_idx ON golden_event_reviews (company_code, event_id);

CREATE TABLE IF NOT EXISTS golden_review_citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid REFERENCES golden_event_reviews(id),
  ca_answer_id uuid,
  source_id uuid NOT NULL REFERENCES review_sources(id),
  pages varchar(60) NOT NULL,
  section varchar(160) NOT NULL,
  note varchar(300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS golden_review_citations_review_idx ON golden_review_citations (review_id);

CREATE TABLE IF NOT EXISTS golden_event_resolutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_code varchar(10) NOT NULL,
  event_id varchar(20) NOT NULL,
  fingerprint varchar(64) NOT NULL,
  decision varchar(30) NOT NULL,
  reason text NOT NULL,
  decided_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS golden_ca_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES review_experts(id),
  company_code varchar(10) NOT NULL,
  question_id varchar(20) NOT NULL,
  answer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS golden_key_signoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_code varchar(10) NOT NULL,
  key_version integer NOT NULL,
  key_hash varchar(64) NOT NULL,
  experts jsonb NOT NULL,
  signed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Guard G12: decisions, citations, owner resolutions, CA answers and key sign-offs are append only.
-- A change of mind is a new row; the history stays.
CREATE OR REPLACE FUNCTION coreguard.trg_g12_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  PERFORM coreguard.fail('G12', format('%s rows are a permanent review record; add a new row instead of %s', TG_TABLE_NAME, lower(TG_OP)));
  RETURN NULL;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['golden_event_reviews', 'golden_review_citations', 'golden_event_resolutions', 'golden_ca_answers', 'golden_key_signoffs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cg_g12_%s ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER cg_g12_%s BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g12_append_only()', t, t);
  END LOOP;
END $$;

-- Platform only: the company login (bookone_app) sees and adds nothing here, so expert password hashes and decisions
-- stay out of company code paths. The platform login has BYPASSRLS; the table owner is not forced. Maintenance may clean up.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['review_experts', 'review_invites', 'review_sessions', 'review_qualifications', 'review_sources',
                           'golden_event_reviews', 'golden_review_citations', 'golden_event_resolutions', 'golden_ca_answers',
                           'golden_key_signoffs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_platform_only', t);
    EXECUTE format('CREATE POLICY %I ON public.%I USING (coreguard.maintenance_reason() IS NOT NULL) WITH CHECK (coreguard.maintenance_reason() IS NOT NULL)',
                   t || '_platform_only', t);
  END LOOP;
END $$;
