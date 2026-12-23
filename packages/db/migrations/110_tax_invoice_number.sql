-- Tax invoice numbers as gazette 2481/22 asks, in force since 1 October 2026 by gazette 2500/106 (roadmap item 16, guard G29).
-- Annexure I, 4.1 a: YYMMM_QQQQ_XXXXX: year and month of issue, a unit code of 1 to 15 letters and digits with a digit in it, a serial of
-- digits only; no spaces, at most 40 characters. The serial continues from the month before; it may restart each month or year where needed.
-- Numbers issued before this migration (26JUL_01/1) stay exactly as they were issued. Idempotent.

-- The serial continues from the preceding month (the gazette's rule) unless the company chooses otherwise. Until now there was no screen for this
-- column, so 'monthly' was never a choice; moved once only, told by the column's old default.
DO $$ BEGIN
  IF to_regclass('public.sales_settings') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'sales_settings' AND column_name = 'tax_invoice_serial_reset' AND column_default LIKE '%monthly%'
  ) THEN
    UPDATE sales_settings SET tax_invoice_serial_reset = 'never';
    ALTER TABLE sales_settings ALTER COLUMN tax_invoice_serial_reset SET DEFAULT 'never';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION coreguard.tax_invoice_number_ok(p_number text, p_issue_date text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(
    length(p_number) <= 40
    AND p_number ~ '^[0-9]{2}(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)_(?=[A-Z0-9]*[0-9])[A-Z0-9]{1,15}_[0-9]+$'
    AND left(p_number, 5) = substr(p_issue_date, 3, 2)
      || (ARRAY['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'])[nullif(substr(p_issue_date, 6, 2), '')::int],
    false)
$$;

-- G29: a tax invoice number is right when it is given, and never changes afterwards.
CREATE OR REPLACE FUNCTION coreguard.trg_g29_tax_invoice_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.tax_invoice_number IS NOT NULL THEN
    IF NEW.tax_invoice_number IS DISTINCT FROM OLD.tax_invoice_number THEN
      PERFORM coreguard.fail('G29', format('tax invoice %s is already issued and keeps its number', OLD.tax_invoice_number));
    END IF;
    IF NEW.issue_date IS DISTINCT FROM OLD.issue_date THEN
      PERFORM coreguard.fail('G29', format('tax invoice %s is already issued and keeps its date', OLD.tax_invoice_number));
    END IF;
  ELSIF NEW.tax_invoice_number IS NOT NULL AND NOT coreguard.tax_invoice_number_ok(NEW.tax_invoice_number, NEW.issue_date) THEN
    PERFORM coreguard.fail('G29', format('%L is not a tax invoice number for an invoice dated %s (YYMMM_CODE_SERIAL)', NEW.tax_invoice_number, NEW.issue_date));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g29_tax_invoice_number ON business_documents;
CREATE TRIGGER cg_g29_tax_invoice_number BEFORE INSERT OR UPDATE OF tax_invoice_number, issue_date ON business_documents
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g29_tax_invoice_number();

-- One number, one invoice, voided ones included. Old numbers have a slash and are left out: a duplicate among them must not stop an update.
CREATE UNIQUE INDEX IF NOT EXISTS cg_tax_invoice_number_uidx ON business_documents (tenant_id, tax_invoice_number)
  WHERE tax_invoice_number IS NOT NULL AND strpos(tax_invoice_number, '/') = 0;
