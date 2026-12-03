-- 066_coreguard_allocations.sql  (Step 8: allocations and third-party payments)
-- The columns come first; the rest is Appendix A.066.

ALTER TABLE settlement_allocations
  ADD COLUMN IF NOT EXISTS operation_key             varchar(80),
  ADD COLUMN IF NOT EXISTS payer_party_id            uuid REFERENCES parties(id),
  ADD COLUMN IF NOT EXISTS debtor_party_id           uuid REFERENCES parties(id),
  ADD COLUMN IF NOT EXISTS third_party               varchar(1) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS third_party_reason        varchar(30),
  ADD COLUMN IF NOT EXISTS third_party_note          varchar(500),
  ADD COLUMN IF NOT EXISTS third_party_reference     varchar(120),
  ADD COLUMN IF NOT EXISTS third_party_attachment_id uuid,
  ADD COLUMN IF NOT EXISTS reverses_allocation_id    uuid REFERENCES settlement_allocations(id);

-- general, gems_jewellery, real_estate or other
ALTER TABLE IF EXISTS company_profiles ADD COLUMN IF NOT EXISTS business_sector varchar(40);
-- An empty "require" follows the sector: on for gems_jewellery and real_estate. "since" is when it was last turned on.
ALTER TABLE IF EXISTS sales_settings
  ADD COLUMN IF NOT EXISTS allow_third_party_payments     varchar(1) NOT NULL DEFAULT '1',
  ADD COLUMN IF NOT EXISTS require_third_party_attachment varchar(1),
  ADD COLUMN IF NOT EXISTS third_party_attachment_since   timestamptz;

-- ── Allocations are immutable; undo is a reversing allocation row ──
CREATE OR REPLACE FUNCTION coreguard.trg_g04_allocations() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G04', 'allocations cannot be deleted; post a reversing allocation instead');
  END IF;
  IF (NEW.tenant_id, NEW.payment_transaction_id, NEW.invoice_transaction_id, NEW.allocated_amount, NEW.operation_key,
      NEW.payer_party_id, NEW.debtor_party_id, NEW.third_party, NEW.third_party_reason, NEW.third_party_reference,
      NEW.reverses_allocation_id, NEW.voided_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.payment_transaction_id, OLD.invoice_transaction_id, OLD.allocated_amount, OLD.operation_key,
      OLD.payer_party_id, OLD.debtor_party_id, OLD.third_party, OLD.third_party_reason, OLD.third_party_reference,
      OLD.reverses_allocation_id, OLD.voided_at, OLD.created_at) THEN
    PERFORM coreguard.fail('G04', format('allocation %s is posted and cannot change', OLD.id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g04_allocations ON settlement_allocations;
CREATE TRIGGER cg_g04_allocations BEFORE UPDATE OR DELETE ON settlement_allocations
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g04_allocations();

-- ── G11: third-party rules on every new allocation ──
CREATE OR REPLACE FUNCTION coreguard.trg_g11_third_party() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.operation_key IS NULL THEN
    PERFORM coreguard.fail('G11', 'allocation needs an operation key');
  END IF;
  IF NEW.payer_party_id IS NULL OR NEW.debtor_party_id IS NULL THEN
    PERFORM coreguard.fail('G11', 'allocation must record the payer and the debtor');
  END IF;
  IF NEW.payer_party_id <> NEW.debtor_party_id AND NEW.third_party <> '1' THEN
    PERFORM coreguard.fail('G11', 'payer and debtor differ: record it as a third-party payment with a reason and reference');
  END IF;
  IF NEW.payer_party_id = NEW.debtor_party_id AND NEW.third_party = '1' THEN
    PERFORM coreguard.fail('G11', 'third-party flag set but payer and debtor are the same party');
  END IF;
  IF NEW.third_party = '1' AND (
       NEW.third_party_reason IS NULL
    OR NEW.third_party_reason NOT IN ('parent_company','group_company','director_or_owner','insurer','family_member','agent_or_broker','other')
    OR coalesce(trim(NEW.third_party_reference), '') = ''
    OR (NEW.third_party_reason = 'other' AND coalesce(trim(NEW.third_party_note), '') = '')) THEN
    PERFORM coreguard.fail('G11', 'third-party payment needs a valid reason, a reference, and a note when the reason is other');
  END IF;
  IF EXISTS (SELECT 1 FROM parties WHERE id IN (NEW.payer_party_id, NEW.debtor_party_id)
              AND (tenant_id <> NEW.tenant_id OR voided_at IS NOT NULL)) THEN
    PERFORM coreguard.fail('G11', 'allocation references a party of another company or an archived party');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g11_allocations ON settlement_allocations;
CREATE TRIGGER cg_g11_allocations BEFORE INSERT ON settlement_allocations
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g11_third_party();

CREATE UNIQUE INDEX IF NOT EXISTS cg_allocation_once ON settlement_allocations
  (tenant_id, operation_key, payment_transaction_id, invoice_transaction_id) WHERE voided_at IS NULL;
