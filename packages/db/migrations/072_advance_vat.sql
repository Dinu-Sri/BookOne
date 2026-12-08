-- 072_advance_vat.sql (CHG-20261208-golden-gaps): VAT received with a customer advance.
-- issued_amount and allocation amounts stay the amount without VAT, as on the advance account; vat_amount is the VAT beside it.
-- Existing advances have no VAT, so the default 0 is right for every row.
ALTER TABLE party_advances ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE party_advance_allocations ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2) NOT NULL DEFAULT 0;
