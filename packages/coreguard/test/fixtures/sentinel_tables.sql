-- Tables and columns the Sentinel checks read that base_real.sql (a verbatim copy from the pack) does not have.
-- Column names and types follow packages/db/src/schema/{inventory,inventory-settings,business-documents}.ts.
ALTER TABLE business_documents ADD COLUMN document_number varchar(50);
CREATE TABLE business_document_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES business_documents(id), description varchar(1000) NOT NULL DEFAULT '',
  line_total numeric(18,2) NOT NULL, created_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE inventory_stock_levels (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, product_id uuid NOT NULL,
  location_id uuid, qty_on_hand numeric(18,4) NOT NULL DEFAULT 0);
CREATE TABLE inventory_cost_layers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, product_id uuid NOT NULL,
  location_id uuid, qty_received numeric(18,4) NOT NULL, qty_remaining numeric(18,4) NOT NULL, unit_cost numeric(18,2) NOT NULL DEFAULT 0,
  received_on varchar(10) NOT NULL, voided_at timestamptz);
CREATE TABLE inventory_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE,
  negative_stock_policy varchar(10) NOT NULL DEFAULT 'allow', costing_method varchar(20) NOT NULL DEFAULT 'last');
CREATE TABLE party_advances (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, party_id uuid NOT NULL, kind varchar(20) NOT NULL,
  issued_amount numeric(18,2) NOT NULL, applied_amount numeric(18,2) NOT NULL DEFAULT 0, refunded_amount numeric(18,2) NOT NULL DEFAULT 0,
  expense_settled_amount numeric(18,2) NOT NULL DEFAULT 0, returned_cash_amount numeric(18,2) NOT NULL DEFAULT 0,
  source_transaction_id uuid, voided_at timestamptz);
CREATE TABLE party_advance_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, advance_id uuid NOT NULL,
  transaction_id uuid, voided_at timestamptz);
ALTER TABLE business_documents ADD COLUMN source_document_id uuid;
CREATE TABLE sales_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE);
CREATE TABLE company_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE);
CREATE TABLE audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL, action varchar(50) NOT NULL,
  table_name varchar(100) NOT NULL, record_id uuid NOT NULL, new_values jsonb, notes text, created_at timestamptz NOT NULL DEFAULT now());
