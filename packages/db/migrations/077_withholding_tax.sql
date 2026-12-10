-- Withholding tax on supplier payments (docs/WITHHOLDING_TAX_DESIGN.md, golden rule IT-06).
-- Per-supplier rate and monthly threshold; a register of the tax kept from each payment; paid to the IRD once (G16).
-- Additive and idempotent (runs on every start).

ALTER TABLE parties ADD COLUMN IF NOT EXISTS wht_rate_bp integer;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS wht_threshold numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS wht_kind varchar(120);
ALTER TABLE parties DROP CONSTRAINT IF EXISTS parties_wht_ck;
ALTER TABLE parties ADD CONSTRAINT parties_wht_ck
  CHECK ((wht_rate_bp IS NULL OR (wht_rate_bp > 0 AND wht_rate_bp <= 5000)) AND wht_threshold >= 0);

ALTER TABLE IF EXISTS purchase_settings ADD COLUMN IF NOT EXISTS wht_account_code varchar(20) NOT NULL DEFAULT '2180';

CREATE TABLE IF NOT EXISTS withholding_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  payment_transaction_id uuid NOT NULL REFERENCES transactions(id),
  party_id uuid NOT NULL REFERENCES parties(id),
  document_id uuid NOT NULL REFERENCES business_documents(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  deducted_on varchar(10) NOT NULL,
  month varchar(7) NOT NULL,
  gross_amount numeric(18,2) NOT NULL,
  rate_bp integer NOT NULL,
  amount numeric(18,2) NOT NULL,
  kind varchar(120),
  certificate_number varchar(30) NOT NULL,
  remittance_transaction_id uuid REFERENCES transactions(id),
  remitted_on varchar(10),
  remittance_reference varchar(80),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT withholding_amounts_ck CHECK (gross_amount > 0 AND amount > 0 AND amount <= gross_amount AND rate_bp > 0),
  CONSTRAINT withholding_dates_ck CHECK (deducted_on ~ '^\d{4}-\d{2}-\d{2}$' AND month = substr(deducted_on, 1, 7))
);
-- On a production start the schema push (docker/entrypoint.sh) may create the table first, without these checks: add them here.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'withholding_deductions'::regclass AND conname = 'withholding_amounts_ck') THEN
    ALTER TABLE withholding_deductions ADD CONSTRAINT withholding_amounts_ck CHECK (gross_amount > 0 AND amount > 0 AND amount <= gross_amount AND rate_bp > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'withholding_deductions'::regclass AND conname = 'withholding_dates_ck') THEN
    ALTER TABLE withholding_deductions ADD CONSTRAINT withholding_dates_ck CHECK (deducted_on ~ '^\d{4}-\d{2}-\d{2}$' AND month = substr(deducted_on, 1, 7));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS withholding_payment_uq ON withholding_deductions (payment_transaction_id);
CREATE UNIQUE INDEX IF NOT EXISTS withholding_certificate_uq ON withholding_deductions (tenant_id, certificate_number);
CREATE INDEX IF NOT EXISTS withholding_tenant_month_idx ON withholding_deductions (tenant_id, month);
CREATE INDEX IF NOT EXISTS withholding_tenant_party_idx ON withholding_deductions (tenant_id, party_id, month);

ALTER TABLE withholding_deductions ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'withholding_deductions' AND policyname = 'withholding_deductions_isolation') THEN
    CREATE POLICY withholding_deductions_isolation ON public.withholding_deductions
      USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
  END IF;
END $$;

-- Guard G16: tax kept from a payment is a fact. It is never deleted or changed; it is paid to the IRD once, with the date.
CREATE OR REPLACE FUNCTION coreguard.trg_g16_withholding() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G16', 'tax kept from a payment is never deleted; undo the payment instead');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.remittance_transaction_id IS NOT NULL OR NEW.remitted_on IS NOT NULL THEN
      PERFORM coreguard.fail('G16', 'tax is kept first and paid to the IRD later');
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.payment_transaction_id <> OLD.payment_transaction_id OR NEW.party_id <> OLD.party_id
     OR NEW.document_id <> OLD.document_id OR NEW.account_id <> OLD.account_id OR NEW.deducted_on <> OLD.deducted_on OR NEW.month <> OLD.month
     OR NEW.gross_amount <> OLD.gross_amount OR NEW.rate_bp <> OLD.rate_bp OR NEW.amount <> OLD.amount
     OR NEW.certificate_number <> OLD.certificate_number OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    PERFORM coreguard.fail('G16', 'tax kept from a payment never changes; undo the payment and pay again');
  END IF;
  IF OLD.remittance_transaction_id IS NOT NULL AND (NEW.remittance_transaction_id IS DISTINCT FROM OLD.remittance_transaction_id
     OR NEW.remitted_on IS DISTINCT FROM OLD.remitted_on OR NEW.remittance_reference IS DISTINCT FROM OLD.remittance_reference) THEN
    PERFORM coreguard.fail('G16', 'tax paid to the IRD stays paid');
  END IF;
  IF OLD.remittance_transaction_id IS NULL AND NEW.remittance_transaction_id IS NOT NULL
     AND (NEW.remitted_on IS NULL OR NEW.remitted_on < NEW.deducted_on) THEN
    PERFORM coreguard.fail('G16', 'tax is paid to the IRD on or after the day it was kept');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g16_withholding ON public.withholding_deductions;
CREATE TRIGGER cg_g16_withholding BEFORE INSERT OR UPDATE OR DELETE ON public.withholding_deductions
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g16_withholding();
