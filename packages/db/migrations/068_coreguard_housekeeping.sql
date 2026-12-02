-- 068_coreguard_housekeeping.sql — Step 4 (worker housekeeping, guide §6.8.2 and §6.8.3).
-- The worker's writer login has no DELETE right and must not write findings directly, so its two housekeeping
-- actions are functions with fixed limits. Numbered after the guide's 064–067, which later steps add; needs only 060.

-- Waivers past their expiry date (Asia/Colombo): the finding is open (red) again.
CREATE OR REPLACE FUNCTION coreguard.expire_waivers() RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, coreguard, pg_temp AS $$
  WITH expired AS (
    UPDATE coreguard.findings SET status = 'open'
     WHERE status = 'waived' AND (waiver_expires IS NULL OR waiver_expires < (now() AT TIME ZONE 'Asia/Colombo')::date)
    RETURNING 1
  ) SELECT count(*)::int FROM expired
$$;

-- Retention: resolved findings and bypass log after 400 days, done jobs after 30 days. Open findings are never deleted.
CREATE OR REPLACE FUNCTION coreguard.apply_retention() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, coreguard, pg_temp AS $$
DECLARE v_findings int; v_jobs int; v_bypass int;
BEGIN
  DELETE FROM coreguard.findings WHERE status = 'resolved' AND resolved_at < now() - interval '400 days';
  GET DIAGNOSTICS v_findings = ROW_COUNT;
  DELETE FROM coreguard.jobs WHERE status = 'done' AND finished_at < now() - interval '30 days';
  GET DIAGNOSTICS v_jobs = ROW_COUNT;
  DELETE FROM coreguard.bypass_log WHERE created_at < now() - interval '400 days';
  GET DIAGNOSTICS v_bypass = ROW_COUNT;
  RETURN jsonb_build_object('findings', v_findings, 'jobs', v_jobs, 'bypass_log', v_bypass);
END $$;

REVOKE ALL ON FUNCTION coreguard.expire_waivers() FROM PUBLIC;
REVOKE ALL ON FUNCTION coreguard.apply_retention() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coreguard.expire_waivers() TO coreguard_writer;
GRANT EXECUTE ON FUNCTION coreguard.apply_retention() TO coreguard_writer;
