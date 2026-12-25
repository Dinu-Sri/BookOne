-- Moving amounts between departments (roadmap item 14, release DP3; docs/DEPARTMENTS_DESIGN.md G-D3, guard G33). A move is an entry of its
-- own on the same income or expense account: what leaves one department arrives in others, so no account, location or brand changes. The entries it corrects
-- stay as they were posted. Additive and idempotent (runs on every start).

-- Looked at once the whole entry is there. A reversal copies the source of its entry, so the same holds for it.
CREATE OR REPLACE FUNCTION coreguard.trg_g33_department_move() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE r record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  FOR r IN
    SELECT a.code, a.type, SUM(CASE jl.side WHEN 'debit' THEN jl.amount ELSE -jl.amount END) AS off
      FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id JOIN accounts a ON a.id = jl.account_id
     WHERE je.transaction_id = NEW.id AND je.voided_at IS NULL AND jl.voided_at IS NULL
     GROUP BY a.id, a.code, a.type, jl.location_id, jl.brand_id
  LOOP
    IF r.type NOT IN ('revenue', 'income', 'expense') THEN
      PERFORM coreguard.fail('G33', format('account %s is not income or an expense, so it has no department to move', r.code));
    END IF;
    IF r.off <> 0 THEN
      PERFORM coreguard.fail('G33', format('moving between departments cannot change account %s, its location or its brand', r.code));
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM inventory_movements m WHERE m.transaction_id = NEW.id) THEN
    PERFORM coreguard.fail('G33', 'moving between departments moves no stock');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g33_department_move ON public.transactions;
CREATE CONSTRAINT TRIGGER cg_g33_department_move AFTER INSERT ON public.transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.source_kind = 'department_move') EXECUTE FUNCTION coreguard.trg_g33_department_move();
