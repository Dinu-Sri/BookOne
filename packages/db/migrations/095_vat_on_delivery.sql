-- VAT on delivery fees (v2.70.0, docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 5.5): a company setting. '1' (default, the
-- recommendation): a delivery fee the company charges is part of the taxable sale, so a VAT-registered company charges VAT
-- on it, as BookOne already does for a supplier's delivery charge on a local purchase (golden GC-001 E10). '0': the fee is
-- outside VAT. A website order keeps the choice in its quote (vatOnDelivery), so changing the setting never changes an order
-- already placed; CG-C01 holds each invoice to its quote. Migrations 090–094 are reserved (partner programme). Idempotent.

ALTER TABLE sales_settings ADD COLUMN IF NOT EXISTS vat_on_delivery varchar(1) NOT NULL DEFAULT '1';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_settings_vat_on_delivery_ck') THEN
    ALTER TABLE sales_settings ADD CONSTRAINT sales_settings_vat_on_delivery_ck CHECK (vat_on_delivery IN ('0', '1'));
  END IF;
END $$;
