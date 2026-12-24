-- General journal (roadmap item 18, S4, guard G31). An entry typed on the Journal page adjusts accounts nobody else keeps. Accounts that BookOne
-- keeps from documents, payments, stock or registers are refused, so a journal cannot make them disagree. Idempotent.

-- Why an account cannot be used, or NULL. The form lists accounts with this function, and the guard refuses with it.
CREATE OR REPLACE FUNCTION coreguard.general_journal_refusal(p_tenant uuid, p_account uuid) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE a record; v_code text;
BEGIN
  SELECT code, control_role, is_group, is_active, voided_at INTO a FROM accounts WHERE id = p_account AND tenant_id = p_tenant;
  IF NOT FOUND OR a.voided_at IS NOT NULL OR a.is_active <> '1' THEN RETURN 'inactive'; END IF;
  IF a.is_group = '1' THEN RETURN 'group'; END IF;
  CASE a.control_role
    WHEN 'cash', 'bank', 'card_clearing' THEN RETURN 'money';
    WHEN 'ar' THEN RETURN 'customers';
    WHEN 'ap', 'grni' THEN RETURN 'suppliers';
    WHEN 'customer_advance', 'supplier_advance', 'staff_advance' THEN RETURN 'advances';
    WHEN 'inventory' THEN RETURN 'stock';
    WHEN 'vat_output', 'vat_input' THEN RETURN 'vat';
    WHEN 'deposit' THEN RETURN 'deposits';
    ELSE NULL;
  END CASE;
  IF to_regclass('public.inventory_products') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM inventory_products p WHERE p.tenant_id = p_tenant AND p.inventory_account_code = a.code) THEN RETURN 'stock'; END IF;
  END IF;
  IF to_regclass('public.asset_categories') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM asset_categories c WHERE c.tenant_id = p_tenant AND p_account IN (c.cost_account_id, c.accumulated_account_id)) THEN RETURN 'assets'; END IF;
  END IF;
  v_code := '2180';
  IF to_regclass('public.purchase_settings') IS NOT NULL THEN
    v_code := COALESCE((SELECT s.wht_account_code FROM purchase_settings s WHERE s.tenant_id = p_tenant LIMIT 1), v_code);
  END IF;
  IF a.code = v_code THEN RETURN 'withholding'; END IF;
  IF to_regclass('public.withholding_deductions') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM withholding_deductions w WHERE w.tenant_id = p_tenant AND w.account_id = p_account) THEN RETURN 'withholding'; END IF;
  END IF;
  IF to_regclass('public.loyalty_settings') IS NOT NULL THEN
    IF a.code IN ('2430', '4070') AND NOT EXISTS (SELECT 1 FROM loyalty_settings s WHERE s.tenant_id = p_tenant)
       OR EXISTS (SELECT 1 FROM loyalty_settings s WHERE s.tenant_id = p_tenant AND a.code IN (s.liability_account_code, s.deferral_account_code)) THEN
      RETURN 'loyalty';
    END IF;
  END IF;
  RETURN NULL;
END $$;

-- Runs with its owner's rights, so row security cannot hide a register from it.
CREATE OR REPLACE FUNCTION coreguard.trg_g31_general_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE v_reason text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  -- A reversal mirrors its entry line by line, also when an account has since been taken over by a register.
  IF EXISTS (SELECT 1 FROM journal_entries je JOIN transactions t ON t.id = je.transaction_id
              WHERE je.id = NEW.journal_entry_id AND t.source_kind = 'general_journal' AND t.reverses_transaction_id IS NULL) THEN
    v_reason := coreguard.general_journal_refusal(NEW.tenant_id, NEW.account_id);
    IF v_reason IS NOT NULL THEN
      PERFORM coreguard.fail('G31', format('a journal entry cannot use account %s (%s)', (SELECT code FROM accounts WHERE id = NEW.account_id), v_reason));
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g31_general_journal ON journal_lines;
CREATE TRIGGER cg_g31_general_journal BEFORE INSERT ON journal_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g31_general_journal();

-- A journal entry moves no stock.
CREATE OR REPLACE FUNCTION coreguard.trg_g31_no_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF NEW.transaction_id IS NOT NULL AND coreguard.maintenance_reason() IS NULL
     AND EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.transaction_id AND t.source_kind = 'general_journal') THEN
    PERFORM coreguard.fail('G31', 'a journal entry cannot move stock');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g31_no_stock ON inventory_movements;
CREATE TRIGGER cg_g31_no_stock BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g31_no_stock();
