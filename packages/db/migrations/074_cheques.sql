-- Cheque management (docs/CHEQUE_MANAGEMENT_DESIGN.md, golden rule HW-03): the register of cheques received from customers.
-- A post-dated cheque is only written here until its date; the deposit, the dishonour and its returned-cheque item post through
-- the ledger. Additive and idempotent (runs on every start).

CREATE TABLE IF NOT EXISTS cheques (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  direction varchar(10) NOT NULL DEFAULT 'received',
  party_id uuid NOT NULL REFERENCES parties(id),
  cheque_number varchar(30) NOT NULL,
  bank_name varchar(120) NOT NULL,
  branch varchar(120),
  cheque_date varchar(10) NOT NULL,
  received_on varchar(10) NOT NULL,
  amount numeric(18,2) NOT NULL,
  for_document_id uuid REFERENCES business_documents(id),
  status varchar(20) NOT NULL DEFAULT 'pending',
  deposit_account_id uuid REFERENCES accounts(id),
  deposited_on varchar(10),
  receipt_transaction_ids uuid[],
  dishonoured_on varchar(10),
  dishonour_reason varchar(200),
  dishonour_transaction_id uuid REFERENCES transactions(id),
  returned_document_id uuid REFERENCES business_documents(id),
  cancelled_on varchar(10),
  cancel_reason varchar(200),
  note varchar(500),
  recorded_by_agent varchar(80),
  created_by uuid REFERENCES users(id),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cheques_direction_ck CHECK (direction IN ('received')),
  CONSTRAINT cheques_status_ck CHECK (status IN ('pending', 'deposited', 'dishonoured', 'cancelled')),
  CONSTRAINT cheques_amount_ck CHECK (amount > 0),
  CONSTRAINT cheques_dates_ck CHECK (cheque_date ~ '^\d{4}-\d{2}-\d{2}$' AND received_on ~ '^\d{4}-\d{2}-\d{2}$')
);
CREATE INDEX IF NOT EXISTS cheques_tenant_status_idx ON cheques (tenant_id, status, cheque_date);
CREATE INDEX IF NOT EXISTS cheques_tenant_party_idx ON cheques (tenant_id, party_id);
-- The same cheque (bank and number) is in the register once, unless the earlier one was cancelled.
CREATE UNIQUE INDEX IF NOT EXISTS cg_cheques_same_cheque_uq
  ON cheques (tenant_id, direction, lower(trim(bank_name)), trim(cheque_number)) WHERE status <> 'cancelled';

ALTER TABLE cheques ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cheques' AND policyname = 'cheques_isolation') THEN
    CREATE POLICY cheques_isolation ON public.cheques
      USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
  END IF;
END $$;

-- Guard G13: what is written on a cheque never changes; it moves only pending → deposited → dishonoured or pending → cancelled;
-- it is not deposited before its date; a deposit and a dishonour carry their entries; a cheque is cancelled, never deleted.
CREATE OR REPLACE FUNCTION coreguard.trg_g13_cheques() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM coreguard.fail('G13', 'a cheque is never deleted; cancel it instead');
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN PERFORM coreguard.fail('G13', 'a new cheque starts pending'); END IF;
    RETURN NEW;
  END IF;

  IF NEW.tenant_id <> OLD.tenant_id OR NEW.direction <> OLD.direction OR NEW.party_id <> OLD.party_id
     OR NEW.cheque_number <> OLD.cheque_number OR NEW.bank_name <> OLD.bank_name OR NEW.cheque_date <> OLD.cheque_date
     OR NEW.amount <> OLD.amount OR NEW.received_on <> OLD.received_on THEN
    PERFORM coreguard.fail('G13', 'what is written on a cheque never changes; cancel it and record it again');
  END IF;

  IF OLD.status IN ('dishonoured', 'cancelled') AND (NEW.status <> OLD.status
     OR NEW.receipt_transaction_ids IS DISTINCT FROM OLD.receipt_transaction_ids
     OR NEW.dishonour_transaction_id IS DISTINCT FROM OLD.dishonour_transaction_id
     OR NEW.returned_document_id IS DISTINCT FROM OLD.returned_document_id) THEN
    PERFORM coreguard.fail('G13', format('a %s cheque is final', OLD.status));
  END IF;
  IF OLD.status = 'deposited' AND (NEW.deposit_account_id IS DISTINCT FROM OLD.deposit_account_id
     OR NEW.deposited_on IS DISTINCT FROM OLD.deposited_on OR NEW.receipt_transaction_ids IS DISTINCT FROM OLD.receipt_transaction_ids) THEN
    PERFORM coreguard.fail('G13', 'the deposit of a cheque never changes');
  END IF;

  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'pending' AND NEW.status IN ('deposited', 'cancelled')) OR (OLD.status = 'deposited' AND NEW.status = 'dishonoured')) THEN
      PERFORM coreguard.fail('G13', format('a %s cheque cannot become %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status = 'deposited' THEN
      IF NEW.deposit_account_id IS NULL OR NEW.deposited_on IS NULL OR coalesce(cardinality(NEW.receipt_transaction_ids), 0) = 0 THEN
        PERFORM coreguard.fail('G13', 'a deposit needs the bank account, the date and its receipts');
      END IF;
      IF NEW.deposited_on < NEW.cheque_date THEN
        PERFORM coreguard.fail('G13', format('a cheque is not deposited before the date on it (%s)', NEW.cheque_date));
      END IF;
    ELSIF NEW.status = 'dishonoured' THEN
      IF NEW.dishonour_transaction_id IS NULL OR NEW.returned_document_id IS NULL OR NEW.dishonoured_on IS NULL THEN
        PERFORM coreguard.fail('G13', 'a returned cheque needs its entry, its returned-cheque item and the date');
      END IF;
      IF NEW.dishonoured_on < OLD.deposited_on THEN
        PERFORM coreguard.fail('G13', 'a cheque is returned after it was deposited');
      END IF;
    ELSIF NEW.status = 'cancelled' AND (NEW.cancelled_on IS NULL OR coalesce(trim(NEW.cancel_reason), '') = '') THEN
      PERFORM coreguard.fail('G13', 'a cancelled cheque needs the date and a reason');
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS cg_g13_cheques ON public.cheques;
CREATE TRIGGER cg_g13_cheques BEFORE INSERT OR UPDATE OR DELETE ON public.cheques FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g13_cheques();
