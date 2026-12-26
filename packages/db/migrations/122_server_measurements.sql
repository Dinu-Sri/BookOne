-- 122: how fast the server answers and how full it is (docs/SERVER_MONITORING_DESIGN.md section 6). Measured by BookOne once a
-- minute, shown in Control Room → Server. Platform data of no company: no company, person, amount, address or text of a request
-- is stored, only patterns such as /sales/invoices/[id]. Nothing here touches the books. Idempotent: runs on every start.

-- One minute of one running web app. `measured` holds the requests by group (count, failed, left early, time, time steps) and
-- the values of the server; a value that could not be read is missing, never 0.
CREATE TABLE IF NOT EXISTS public.server_minutes (
  minute timestamptz NOT NULL,
  boot varchar(40) NOT NULL,
  started_at timestamptz NOT NULL,
  version varchar(60) NOT NULL,
  measured jsonb NOT NULL,
  PRIMARY KEY (minute, boot)
);

CREATE TABLE IF NOT EXISTS public.server_route_hours (
  hour timestamptz NOT NULL,
  route varchar(200) NOT NULL,
  kind varchar(8) NOT NULL CHECK (kind IN ('page', 'save', 'api', 'long')),
  requests integer NOT NULL CHECK (requests >= 0),
  failed integer NOT NULL CHECK (failed >= 0),
  total_ms bigint NOT NULL CHECK (total_ms >= 0),
  max_ms integer NOT NULL CHECK (max_ms >= 0),
  steps integer[] NOT NULL,
  PRIMARY KEY (hour, route, kind)
);

CREATE TABLE IF NOT EXISTS public.server_hours (
  hour timestamptz PRIMARY KEY,
  minutes integer NOT NULL,
  versions text[] NOT NULL DEFAULT '{}',
  measured jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.server_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_id varchar(20) NOT NULL,
  state varchar(5) NOT NULL CHECK (state IN ('watch', 'act')),
  started_at timestamptz NOT NULL,
  -- Since when it is "act now"; the email waits five minutes, so that several checks make one email.
  act_at timestamptz,
  ended_at timestamptz,
  peak numeric(14, 2),
  version varchar(60) NOT NULL,
  -- The email that said "act now", its last repeat, and the one that said it is over.
  emailed_at timestamptz,
  repeated_at timestamptz,
  over_emailed_at timestamptz,
  note varchar(500),
  note_by text
);
-- One open warning for each check, also with two web apps.
CREATE UNIQUE INDEX IF NOT EXISTS server_warnings_open_uq ON public.server_warnings (check_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS server_warnings_started_idx ON public.server_warnings (started_at DESC);

CREATE TABLE IF NOT EXISTS public.server_check_settings (
  check_id varchar(20) PRIMARY KEY,
  watch numeric(14, 2) NOT NULL CHECK (watch >= 0),
  act numeric(14, 2) NOT NULL CHECK (act >= watch),
  lasts integer NOT NULL CHECK (lasts BETWEEN 1 AND 120),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.server_monitor_state (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- False when BookOne was started with SERVER_MONITOR=off: then nobody is told that no measurement arrives.
  measuring boolean NOT NULL DEFAULT false,
  -- Who gets the emails; empty: PLATFORM_ADMIN_EMAIL.
  emails text[] NOT NULL DEFAULT '{}'
);
INSERT INTO public.server_monitor_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Adds two lists of counts step by step.
CREATE OR REPLACE FUNCTION public.server_add_steps(a integer[], b integer[]) RETURNS integer[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_temp AS $$
  SELECT array_agg(coalesce(x, 0) + coalesce(y, 0) ORDER BY n) FROM unnest(a, b) WITH ORDINALITY AS u(x, y, n)
$$;

-- For CoreGuard (check CG-P06): the last measurement while BookOne should be measuring. NULL when it is switched off or never began.
CREATE OR REPLACE FUNCTION public.server_last_measured() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT max(m.minute) FROM server_minutes m WHERE EXISTS (SELECT 1 FROM server_monitor_state WHERE id = 1 AND measuring)
$$;

REVOKE ALL ON FUNCTION public.server_last_measured() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.server_last_measured() TO coreguard_reader;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['server_minutes', 'server_route_hours', 'server_hours', 'server_warnings', 'server_check_settings', 'server_monitor_state'] LOOP
    -- No policy: the login of company work reads and writes no row. The platform login passes.
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bookone_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM bookone_app', t);
    END IF;
  END LOOP;
END $$;
