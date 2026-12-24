-- The number of a sales invoice that was first written on paper (roadmap item 18, S3). BookOne gives its own number as well; this one lets people
-- find the paper and stops the same paper invoice being entered twice. A voided invoice frees its number, so it can be entered again. Idempotent.
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS original_number varchar(80);

CREATE UNIQUE INDEX IF NOT EXISTS cg_original_number_uidx ON business_documents (tenant_id, lower(btrim(original_number)))
  WHERE original_number IS NOT NULL AND document_type = 'sales_invoice' AND voided_at IS NULL;
