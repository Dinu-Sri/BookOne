-- 067_coreguard_hash_chain.sql  (Step 11: tamper evidence)
-- Each committed journal entry gets a per-company chained SHA-256. Rows written with triggers switched off
-- have no chain row, so check CG-L13 reports them.

CREATE TABLE IF NOT EXISTS coreguard.ledger_chain (
  tenant_id        uuid   NOT NULL,
  seq              bigint NOT NULL,
  journal_entry_id uuid   NOT NULL UNIQUE,
  entry_hash       text   NOT NULL,
  prev_chain_hash  text   NOT NULL,
  chain_hash       text   NOT NULL,
  genesis_reason   text,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, seq)
);
GRANT SELECT ON coreguard.ledger_chain TO coreguard_reader;

-- Canonical text of one entry: header fields, then lines ordered by account, side, amount, id.
CREATE OR REPLACE FUNCTION coreguard.entry_canonical(p_entry uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT je.tenant_id || '|' || je.id || '|' || je.transaction_id || '|' || je.entry_date || '|' ||
         COALESCE((SELECT string_agg(jl.account_id || ':' || jl.side || ':' || CASE WHEN jl.amount = 'NaN' THEN 'NaN' ELSE (jl.amount * 100)::bigint::text END || ':' || COALESCE(jl.party_id::text, ''),
                                     ';' ORDER BY jl.account_id, jl.side, jl.amount, jl.id)
                     FROM journal_lines jl WHERE jl.journal_entry_id = je.id), '')
    FROM journal_entries je WHERE je.id = p_entry
$$;

CREATE OR REPLACE FUNCTION coreguard.trg_g08_chain() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE v_prev text; v_seq bigint; v_hash text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.id) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('coreguard.chain:' || NEW.tenant_id, 0));
  SELECT chain_hash, seq INTO v_prev, v_seq FROM coreguard.ledger_chain
   WHERE tenant_id = NEW.tenant_id ORDER BY seq DESC LIMIT 1;
  v_hash := encode(sha256(convert_to(coreguard.entry_canonical(NEW.id), 'UTF8')), 'hex');
  INSERT INTO coreguard.ledger_chain (tenant_id, seq, journal_entry_id, entry_hash, prev_chain_hash, chain_hash, genesis_reason)
  VALUES (NEW.tenant_id, COALESCE(v_seq, 0) + 1, NEW.id, v_hash, COALESCE(v_prev, repeat('0', 64)),
          encode(sha256(convert_to(COALESCE(v_prev, repeat('0', 64)) || v_hash, 'UTF8')), 'hex'),
          CASE WHEN v_prev IS NULL THEN 'first_entry' END)
  -- An entry deleted and written again under its old id keeps its first hash, so verify_chain reports a change.
  ON CONFLICT (journal_entry_id) DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g08_chain ON journal_entries;
CREATE CONSTRAINT TRIGGER cg_g08_chain AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g08_chain();

-- Verification used by check CG-L13: returns entries whose hash or link no longer matches, and live entries with no chain row.
CREATE OR REPLACE FUNCTION coreguard.verify_chain(p_tenant uuid)
RETURNS TABLE (journal_entry_id uuid, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
  WITH c AS (
    SELECT lc.*, lag(lc.chain_hash) OVER (ORDER BY lc.seq) AS expected_prev
      FROM coreguard.ledger_chain lc WHERE lc.tenant_id = p_tenant
  )
  SELECT c.journal_entry_id, 'entry changed after commit'
    FROM c WHERE c.entry_hash <> encode(sha256(convert_to(coreguard.entry_canonical(c.journal_entry_id), 'UTF8')), 'hex')
  UNION ALL
  SELECT c.journal_entry_id, 'entry deleted after commit'
    FROM c WHERE NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.id = c.journal_entry_id)
  UNION ALL
  SELECT c.journal_entry_id, 'chain link broken'
    FROM c WHERE c.prev_chain_hash <> COALESCE(c.expected_prev, repeat('0', 64))
              OR c.chain_hash <> encode(sha256(convert_to(c.prev_chain_hash || c.entry_hash, 'UTF8')), 'hex')
  UNION ALL
  SELECT je.id, 'entry missing from chain (written with triggers off?)'
    FROM journal_entries je
   WHERE je.tenant_id = p_tenant
     AND NOT EXISTS (SELECT 1 FROM coreguard.ledger_chain lc WHERE lc.journal_entry_id = je.id)
$$;
GRANT EXECUTE ON FUNCTION coreguard.verify_chain(uuid) TO coreguard_reader;

-- One-off: chain entries that existed before this migration (run once per company after deploying Step 11).
CREATE OR REPLACE FUNCTION coreguard.backfill_chain(p_tenant uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE e record; v_prev text; v_seq bigint; v_hash text; n int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('coreguard.chain:' || p_tenant, 0));
  FOR e IN SELECT je.id FROM journal_entries je
            WHERE je.tenant_id = p_tenant
              AND NOT EXISTS (SELECT 1 FROM coreguard.ledger_chain lc WHERE lc.journal_entry_id = je.id)
            ORDER BY je.created_at, je.id LOOP
    SELECT chain_hash, seq INTO v_prev, v_seq FROM coreguard.ledger_chain WHERE tenant_id = p_tenant ORDER BY seq DESC LIMIT 1;
    v_hash := encode(sha256(convert_to(coreguard.entry_canonical(e.id), 'UTF8')), 'hex');
    INSERT INTO coreguard.ledger_chain (tenant_id, seq, journal_entry_id, entry_hash, prev_chain_hash, chain_hash, genesis_reason)
    VALUES (p_tenant, COALESCE(v_seq, 0) + 1, e.id, v_hash, COALESCE(v_prev, repeat('0', 64)),
            encode(sha256(convert_to(COALESCE(v_prev, repeat('0', 64)) || v_hash, 'UTF8')), 'hex'), 'chain_introduced');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Differences from the guide's Appendix A.067, agreed with Rule Zero (stricter, never weaker):
--  * verify_chain also reports a deleted entry; the app login may not run the backfill, which could hide an unchained entry.
--  * the first start with this file chains the entries that exist already, so nobody has to run the backfill by hand.
REVOKE ALL ON FUNCTION coreguard.backfill_chain(uuid), coreguard.entry_canonical(uuid), coreguard.verify_chain(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION coreguard.verify_chain(uuid) TO coreguard_reader;
DO $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM coreguard.migration_runs WHERE file = '067_coreguard_hash_chain.sql' AND outcome = 'applied')
     AND NOT EXISTS (SELECT 1 FROM coreguard.ledger_chain) THEN
    FOR r IN SELECT DISTINCT tenant_id FROM public.journal_entries LOOP
      PERFORM coreguard.backfill_chain(r.tenant_id);
    END LOOP;
  END IF;
END $$;
