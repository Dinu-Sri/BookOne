-- A tax invoice lists only supplies that carry VAT (gazette 2481/22, Annexure I, rule 4.2; roadmap item 16, guard G30).
-- A sales invoice with exempt goods is refused as a tax invoice. A mixed POS bill still posts its VAT, but as a receipt without a tax invoice
-- number. Zero-rated exports are subject to VAT at 0 % and stay allowed. Invoices already issued are left alone. Idempotent.

CREATE OR REPLACE FUNCTION coreguard.trg_g30_tax_invoice_goods() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_number text; v_product text;
BEGIN
  IF NEW.product_id IS NULL OR coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT d.tax_invoice_number INTO v_number FROM business_documents d
   WHERE d.id = NEW.document_id AND d.tenant_id = NEW.tenant_id AND d.document_type IN ('sales_invoice', 'pos_sale');
  -- Numbers in the old form (26JUL_01/1) were issued before the rule.
  IF v_number IS NULL OR strpos(v_number, '/') > 0 THEN RETURN NEW; END IF;
  SELECT p.sku INTO v_product FROM inventory_products p WHERE p.id = NEW.product_id AND p.tenant_id = NEW.tenant_id AND p.tax_status = 'exempt';
  IF v_product IS NOT NULL THEN
    PERFORM coreguard.fail('G30', format('%s is exempt from VAT and cannot be on tax invoice %s', v_product, v_number));
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF to_regclass('public.business_document_lines') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS cg_g30_tax_invoice_goods ON business_document_lines;
    CREATE TRIGGER cg_g30_tax_invoice_goods BEFORE INSERT OR UPDATE OF product_id, document_id ON business_document_lines
      FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g30_tax_invoice_goods();
  END IF;
END $$;
