-- Tables and columns that the migrations from 125 on build upon and that some suites do not load themselves. Safe after any other fixture.
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS document_number varchar(50);
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS source_document_id uuid;
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS brand_id uuid;
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS currency varchar(5) NOT NULL DEFAULT 'LKR';
CREATE TABLE IF NOT EXISTS business_document_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES business_documents(id), description varchar(1000) NOT NULL DEFAULT '',
  line_total numeric(18,2) NOT NULL, product_id uuid, quantity numeric(18,4) NOT NULL DEFAULT 1, unit_price numeric(18,2), unit_cost numeric(18,2) NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE IF NOT EXISTS sales_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE);
