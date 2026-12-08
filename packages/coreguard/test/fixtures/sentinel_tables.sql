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
  vat_amount numeric(18,2) NOT NULL DEFAULT 0, source_transaction_id uuid, voided_at timestamptz);
CREATE TABLE party_advance_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, advance_id uuid NOT NULL,
  transaction_id uuid, voided_at timestamptz);
ALTER TABLE business_documents ADD COLUMN source_document_id uuid;
CREATE TABLE sales_settings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE);
CREATE TABLE company_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL UNIQUE);
CREATE TABLE audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL, action varchar(50) NOT NULL,
  table_name varchar(100) NOT NULL, record_id uuid NOT NULL, new_values jsonb, notes text, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE party_advance_allocations ADD COLUMN kind varchar(20) NOT NULL DEFAULT 'apply';
ALTER TABLE party_advance_allocations ADD COLUMN amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE party_advance_allocations ADD COLUMN vat_amount numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE business_document_lines ADD COLUMN product_id uuid;
ALTER TABLE business_document_lines ADD COLUMN quantity numeric(18,4) NOT NULL DEFAULT 1;
ALTER TABLE business_document_lines ADD COLUMN unit_cost numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE inventory_cost_layers ADD COLUMN source_type varchar(40);
CREATE TABLE inventory_products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, sku varchar(80) NOT NULL, name varchar(255) NOT NULL DEFAULT '',
  product_type varchar(20) NOT NULL DEFAULT 'physical', unit_cost numeric(18,2) NOT NULL DEFAULT 0, inventory_account_code varchar(20) NOT NULL DEFAULT '5100',
  voided_at timestamptz);
CREATE TABLE opening_balance_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, status varchar(20) NOT NULL DEFAULT 'posted',
  debit_total numeric(18,2) NOT NULL DEFAULT 0, credit_total numeric(18,2) NOT NULL DEFAULT 0, source_transaction_id uuid, source_journal_id uuid, voided_at timestamptz);
CREATE TABLE opening_balance_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, run_id uuid NOT NULL, account_id uuid NOT NULL,
  debit numeric(18,2) NOT NULL DEFAULT 0, credit numeric(18,2) NOT NULL DEFAULT 0);
-- Row-level security is on for every company table (CG-P03). The policy lets all rows through: these suites test the checks, not RLS.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
            WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND x.table_type = 'BASE TABLE' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.t);
    EXECUTE format('CREATE POLICY cg_test_all ON %I USING (true) WITH CHECK (true)', r.t);
  END LOOP;
END $$;
