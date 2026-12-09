-- Location and stock tables every suite has, because migration 075 (stocktake, guard G14) references them.
-- Column names follow packages/db/src/schema/{company-settings,inventory}.ts. Moved here from sentinel_tables.sql.
CREATE TABLE locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, name varchar(255) NOT NULL,
  location_type varchar(20) NOT NULL DEFAULT 'store', voided_at timestamptz);
CREATE TABLE inventory_stock_levels (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, product_id uuid NOT NULL,
  location_id uuid, qty_on_hand numeric(18,4) NOT NULL DEFAULT 0);
CREATE TABLE inventory_products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, sku varchar(80) NOT NULL, name varchar(255) NOT NULL DEFAULT '',
  product_type varchar(20) NOT NULL DEFAULT 'physical', unit_cost numeric(18,2) NOT NULL DEFAULT 0, inventory_account_code varchar(20) NOT NULL DEFAULT '5100',
  voided_at timestamptz);
