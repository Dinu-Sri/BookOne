-- 065_coreguard_party_guard.sql  (Step 7, last part: every writer posts through ledger-core with party_id)

-- A merged duplicate keeps its posted lines (they cannot change); this says whose they are now.
ALTER TABLE parties ADD COLUMN IF NOT EXISTS merged_into_id uuid REFERENCES parties(id);

-- ── G10: lines on customer/supplier/advance control accounts must name the party ──
-- Entries from before this guard have no party and cannot change. Their reversal mirrors them line by line, also without
-- a party, so the unnamed amounts still cancel out.
CREATE OR REPLACE FUNCTION coreguard.trg_g10_party_on_control() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE v_role text; v_code text;
BEGIN
  IF NEW.party_id IS NOT NULL OR coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT control_role, code INTO v_role, v_code FROM accounts WHERE id = NEW.account_id;
  IF v_role IN ('ar','ap','customer_advance','supplier_advance','staff_advance') AND NOT EXISTS (
       SELECT 1 FROM journal_entries je
         JOIN transactions t      ON t.id = je.transaction_id
         JOIN journal_entries oe  ON oe.transaction_id = t.reverses_transaction_id
         JOIN journal_lines ol    ON ol.journal_entry_id = oe.id
        WHERE je.id = NEW.journal_entry_id AND oe.tenant_id = NEW.tenant_id
          AND ol.account_id = NEW.account_id AND ol.party_id IS NULL AND ol.side <> NEW.side AND ol.amount = NEW.amount) THEN
    PERFORM coreguard.fail('G10', format('a line on control account %s (%s) must name the customer, supplier or staff member', v_code, v_role));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g10_lines ON journal_lines;
CREATE TRIGGER cg_g10_lines BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g10_party_on_control();
