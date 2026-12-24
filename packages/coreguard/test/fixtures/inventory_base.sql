-- Location and stock tables every suite has, because migration 075 (stocktake, guard G14) references them.
-- Column names follow packages/db/src/schema/{company-settings,inventory}.ts. Moved here from sentinel_tables.sql.
CREATE TABLE brands (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, name varchar(255) NOT NULL, voided_at timestamptz);
CREATE TABLE locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, name varchar(255) NOT NULL,
  location_type varchar(20) NOT NULL DEFAULT 'store', brand_id uuid REFERENCES brands(id), voided_at timestamptz);
CREATE TABLE inventory_stock_levels (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, product_id uuid NOT NULL,
  location_id uuid, qty_on_hand numeric(18,4) NOT NULL DEFAULT 0);
CREATE TABLE inventory_products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, sku varchar(80) NOT NULL, name varchar(255) NOT NULL DEFAULT '',
  product_type varchar(20) NOT NULL DEFAULT 'physical', unit_cost numeric(18,2) NOT NULL DEFAULT 0, inventory_account_code varchar(20) NOT NULL DEFAULT '5100',
  tax_status varchar(20) NOT NULL DEFAULT 'unknown', voided_at timestamptz);
-- Stock documents and lot consumptions: migration 076 (stocktake posting) links to them; CG-I08 reads them.
CREATE TABLE inventory_stock_docs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid, doc_type varchar(20) NOT NULL,
  document_number varchar(50) NOT NULL, doc_date varchar(10) NOT NULL, status varchar(20) NOT NULL DEFAULT 'posted', from_location_id uuid, to_location_id uuid,
  transaction_id uuid, voided_at timestamptz);
CREATE TABLE inventory_stock_doc_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, stock_doc_id uuid NOT NULL REFERENCES inventory_stock_docs(id),
  product_id uuid NOT NULL, quantity numeric(18,4) NOT NULL, unit_cost numeric(18,2) NOT NULL DEFAULT 0);
CREATE TABLE inventory_cost_layer_consumptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, layer_id uuid NOT NULL, product_id uuid NOT NULL,
  qty numeric(18,4) NOT NULL, unit_cost numeric(18,2) NOT NULL DEFAULT 0, source_type varchar(40), source_id uuid, created_at timestamptz DEFAULT now());
