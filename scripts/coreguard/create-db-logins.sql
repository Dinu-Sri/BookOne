-- scripts/coreguard/create-db-logins.sql — CoreGuard database logins (guide §6.9, owner action B4).
-- The OWNER runs this once per server as the database superuser (Portainer → postgres container → psql),
-- replacing every <…> placeholder, and puts the passwords in Portainer (MAINTENANCE_DATABASE_URL etc.).
-- Never commit real passwords. Section 6 (Step 12) is for the web app's own logins; it can be run later than the rest.
-- Migration 060 must have run first (it creates the coreguard_reader/_writer/_maintenance groups).
-- 0. See who connects today, so step 3 doesn't lock anyone out:
SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = '<DB_NAME>';
-- 1. maintenance login (archive restore and CoreGuard cleanup only)
CREATE ROLE bookone_maintenance LOGIN PASSWORD '<password>' BYPASSRLS IN ROLE coreguard_maintenance;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bookone_maintenance;
GRANT USAGE ON SCHEMA coreguard TO bookone_maintenance;
GRANT INSERT ON coreguard.bypass_log TO bookone_maintenance;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA coreguard TO bookone_maintenance;
-- 2. CoreGuard monitor logins
CREATE ROLE coreguard_monitor    LOGIN PASSWORD '<password>' IN ROLE coreguard_reader;
ALTER  ROLE coreguard_monitor    SET default_transaction_read_only = on;
CREATE ROLE coreguard_monitor_rw LOGIN PASSWORD '<password>' IN ROLE coreguard_writer;
-- 3. main database: explicit CONNECT only (add every login found in step 0)
REVOKE CONNECT, TEMPORARY ON DATABASE <DB_NAME> FROM PUBLIC;
GRANT CONNECT ON DATABASE <DB_NAME> TO <current app user>, bookone_maintenance, coreguard_monitor, coreguard_monitor_rw;
-- 4. lab (staging): its own login and database, nothing else
CREATE ROLE coreguard_lab LOGIN PASSWORD '<password>' IN ROLE coreguard_maintenance;
CREATE DATABASE bookone_coreguard_lab OWNER coreguard_lab;
REVOKE CONNECT, TEMPORARY ON DATABASE bookone_coreguard_lab FROM PUBLIC;
-- 5. check: this must fail with "permission denied"
--    psql -U coreguard_lab -d <DB_NAME> -c 'select 1'

-- 6. Step 12: the web app's own logins. How to switch over, check and go back: docs/coreguard/DATABASE_LOGINS.md.
--    Run it connected to <DB_NAME>, as the superuser, after a start of the web app with v2.44.0 or newer (migration 071).
--    Owner: owns the tables; used only for the schema updates at start (MIGRATION_DATABASE_URL).
CREATE ROLE bookone_owner    LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '<password>';
--    App: the web app (DATABASE_URL). Sees one company at a time and cannot change tables or guards.
CREATE ROLE bookone_app      LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '<password>';
--    Platform: Control Room, sign-in and new companies only (PLATFORM_DATABASE_URL, through platformDb()).
CREATE ROLE bookone_platform LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '<password>' IN ROLE coreguard_reader;
GRANT CONNECT ON DATABASE <DB_NAME> TO bookone_owner, bookone_app, bookone_platform;
GRANT CREATE ON DATABASE <DB_NAME> TO bookone_owner;
-- Everything the app made so far belongs to the superuser; hand it over (extensions stay where they are).
DO $$
DECLARE
  o record;
BEGIN
  FOR o IN SELECT nspname FROM pg_namespace WHERE nspname IN ('public', 'coreguard', 'drizzle') LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO bookone_owner', o.nspname);
  END LOOP;
  -- Tables first: their indexes and the sequences their columns own follow them.
  FOR o IN
    SELECT n.nspname, c.relname, c.relkind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'coreguard', 'drizzle') AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('e', 'a', 'i'))
     ORDER BY c.relkind = 'S'
  LOOP
    EXECUTE format('ALTER %s %I.%I OWNER TO bookone_owner',
      CASE o.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, o.nspname, o.relname);
  END LOOP;
  FOR o IN
    SELECT p.oid::regprocedure::text AS name
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'coreguard')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO bookone_owner', o.name);
  END LOOP;
  FOR o IN
    SELECT t.oid::regtype::text AS name
      FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname IN ('public', 'coreguard') AND t.typtype IN ('e', 'd')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER TYPE %s OWNER TO bookone_owner', o.name);
  END LOOP;
END $$;
-- What the app and the platform login may do. The guard triggers call coreguard.* functions.
GRANT USAGE ON SCHEMA public, coreguard TO bookone_app, bookone_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bookone_app, bookone_platform;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO bookone_app, bookone_platform;
GRANT SELECT ON ALL TABLES IN SCHEMA coreguard TO bookone_app, bookone_platform;
GRANT INSERT ON coreguard.run_requests TO bookone_app, bookone_platform;
GRANT UPDATE (acknowledged_by, acknowledged_at, acknowledge_note, waiver_id, waiver_expires, status) ON coreguard.findings TO bookone_app, bookone_platform;
GRANT EXECUTE ON FUNCTION public.bookone_lookup_user_by_email(text), public.bookone_lookup_invite(text), public.bookone_platform_list_tenants(),
  public.bookone_platform_list_users(), public.bookone_platform_slug_exists(text) TO bookone_app, bookone_platform;
-- The same for tables that later versions add.
ALTER DEFAULT PRIVILEGES FOR ROLE bookone_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bookone_app, bookone_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE bookone_owner IN SCHEMA public GRANT USAGE ON SEQUENCES TO bookone_app, bookone_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE bookone_owner IN SCHEMA public GRANT SELECT ON TABLES TO coreguard_reader;
ALTER DEFAULT PRIVILEGES FOR ROLE bookone_owner IN SCHEMA coreguard GRANT SELECT ON TABLES TO bookone_app, bookone_platform, coreguard_reader, coreguard_writer;
--    Only if section 1 was run:
ALTER DEFAULT PRIVILEGES FOR ROLE bookone_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bookone_maintenance;
-- 7. check: this must fail with "must be owner of table journal_lines"
--    psql -U bookone_app -d <DB_NAME> -c 'ALTER TABLE journal_lines DISABLE TRIGGER ALL'

-- 8. nightly backup (docs/PRODUCTION_SETUP.md): reads every company's rows and can change nothing.
CREATE ROLE bookone_backup LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '<password>' IN ROLE pg_read_all_data;
ALTER  ROLE bookone_backup SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE <DB_NAME> TO bookone_backup;
