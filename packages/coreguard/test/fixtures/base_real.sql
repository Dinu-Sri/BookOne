-- Minimal copy of BookOne tables with the REAL column names at 9bf3468, plus the columns the guide adds in Steps 2, 7 and 8.
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
CREATE TABLE tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(255) NOT NULL, slug varchar(100), plan varchar(20),
  environment varchar(20) DEFAULT 'production', status varchar(20) DEFAULT 'active', modules jsonb DEFAULT '{}', entity_kind varchar(20) DEFAULT 'company',
  capability_tier varchar(20), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE parties (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name varchar(255) NOT NULL,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), code varchar(20) NOT NULL,
  name varchar(255) NOT NULL, type varchar(20) NOT NULL, normal_side varchar(10) NOT NULL, is_active varchar(1) NOT NULL DEFAULT '1',
  is_group varchar(1) NOT NULL DEFAULT '0', control_role varchar(40), created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id),
  accounting_type varchar(20) NOT NULL DEFAULT 'Income', direction varchar(20) NOT NULL DEFAULT 'money_in', party varchar(255) NOT NULL DEFAULT '',
  description varchar(1000) NOT NULL DEFAULT '', amount numeric(18,2) NOT NULL, currency varchar(5) NOT NULL DEFAULT 'LKR',
  payment_method varchar(20) NOT NULL DEFAULT 'bank', payment_account_id uuid NOT NULL, brand_id uuid, location_id uuid, book_domain varchar(20),
  transfer_source_account_id uuid, reverses_transaction_id uuid, reversed_by_transaction_id uuid, date varchar(10) NOT NULL,
  receipt_ref varchar(500), category_code varchar(20), category_name varchar(255), category_confidence numeric(3,2), category_source varchar(20),
  invoice_ref varchar(100), is_already_settled varchar(1) NOT NULL DEFAULT '0', notes text,
  source_kind varchar(40), source_id uuid,                                  -- added in Step 2
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE journal_entries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id),
  transaction_id uuid NOT NULL REFERENCES transactions(id), brand_id uuid, location_id uuid, book_domain varchar(20), memo varchar(1000) NOT NULL DEFAULT '',
  entry_date varchar(10) NOT NULL, is_balanced varchar(1) NOT NULL DEFAULT '1', notes text,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE journal_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  journal_entry_id uuid NOT NULL REFERENCES journal_entries(id), account_id uuid NOT NULL REFERENCES accounts(id), brand_id uuid, location_id uuid,
  side varchar(10) NOT NULL, amount numeric(18,2) NOT NULL, memo varchar(500),
  party_id uuid REFERENCES parties(id),                                     -- added in Step 2
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE period_locks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id),
  period varchar(7) NOT NULL, status varchar(20) NOT NULL DEFAULT 'locked', locked_at timestamptz NOT NULL DEFAULT now(), unlocked_at timestamptz, notes text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE TABLE business_documents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid, party_id uuid, transaction_id uuid,
  document_type varchar(30) NOT NULL, issue_date varchar(10), delivery_date varchar(10), invoice_kind varchar(20) NOT NULL DEFAULT 'commercial', tax_invoice_number varchar(80),
  status varchar(20) DEFAULT 'open', subtotal numeric(18,2) DEFAULT 0, discount_total numeric(18,2) DEFAULT 0,
  tax_total numeric(18,2) DEFAULT 0, total numeric(18,2) DEFAULT 0, paid_amount numeric(18,2) DEFAULT 0, balance_due numeric(18,2) DEFAULT 0,
  freight_amount numeric(18,2), duty_amount numeric(18,2), other_charges numeric(18,2), vat_rate numeric(6,2), posted_at timestamptz,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);
CREATE TABLE inventory_movements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid, movement_type varchar(30) NOT NULL,
  product_id uuid NOT NULL, quantity numeric(18,4) NOT NULL, unit_cost numeric(18,4), from_location_id uuid, to_location_id uuid,
  reference_type varchar(40), reference_id uuid, transaction_id uuid, memo varchar(500), movement_date varchar(10) NOT NULL,
  source_line_id uuid,                                                      -- added in Step 7
  created_at timestamptz DEFAULT now());
CREATE TABLE settlement_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, payment_transaction_id uuid NOT NULL,
  invoice_transaction_id uuid NOT NULL, allocated_amount numeric(18,2) NOT NULL,
  operation_key varchar(80), payer_party_id uuid, debtor_party_id uuid, third_party varchar(1) NOT NULL DEFAULT '0',   -- added in Step 8
  third_party_reason varchar(30), third_party_note varchar(500), third_party_reference varchar(120), third_party_attachment_id uuid,
  reverses_allocation_id uuid,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), voided_at timestamptz);

-- Bank reconciliation (024, the columns the AI guard and the agent checks read; v2.64.0).
CREATE TABLE bank_reconciliation_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  bank_account_id uuid NOT NULL REFERENCES accounts(id), period_from varchar(10) NOT NULL, period_to varchar(10) NOT NULL,
  status varchar(30) NOT NULL DEFAULT 'ready', created_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE TABLE bank_reconciliation_cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES bank_reconciliation_sessions(id), case_type varchar(40) NOT NULL, confidence varchar(20) NOT NULL DEFAULT 'none',
  state varchar(30) NOT NULL DEFAULT 'suggested', match_method varchar(20), explanation text, reason_codes jsonb NOT NULL DEFAULT '[]',
  created_transaction_id uuid REFERENCES transactions(id), confirmed_by uuid REFERENCES users(id), confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
-- Bank lines and the case links (022, 024; the columns CG-L15 reads; v2.64.1).
CREATE TABLE bank_statement_imports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id), period varchar(7) NOT NULL, file_name varchar(255) NOT NULL,
  bank_account_id uuid REFERENCES accounts(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE bank_statement_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  import_id uuid NOT NULL REFERENCES bank_statement_imports(id), row_number numeric(10, 0) NOT NULL, transaction_date varchar(10) NOT NULL,
  description varchar(1000) NOT NULL, amount numeric(18, 2) NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE bank_reconciliation_case_bank_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  case_id uuid NOT NULL REFERENCES bank_reconciliation_cases(id), bank_line_id uuid NOT NULL REFERENCES bank_statement_lines(id),
  allocated_amount numeric(18, 2), role varchar(30) NOT NULL DEFAULT 'primary', created_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz,
  UNIQUE (case_id, bank_line_id));
CREATE TABLE bank_reconciliation_case_book_transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  case_id uuid NOT NULL REFERENCES bank_reconciliation_cases(id), transaction_id uuid NOT NULL REFERENCES transactions(id),
  allocated_amount numeric(18, 2), role varchar(30) NOT NULL DEFAULT 'primary', created_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz,
  UNIQUE (case_id, transaction_id));
CREATE TABLE bank_reconciliation_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  session_id uuid NOT NULL REFERENCES bank_reconciliation_sessions(id), case_id uuid REFERENCES bank_reconciliation_cases(id),
  user_id uuid NOT NULL REFERENCES users(id), action varchar(40) NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- People, jobs, memberships and the audit log, with BookOne's real columns (access grants, migration 106, read them).
ALTER TABLE users ADD COLUMN email varchar(320), ADD COLUMN voided_at timestamptz, ADD COLUMN role varchar(50) NOT NULL DEFAULT 'member';
CREATE TABLE tenant_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name varchar(100) NOT NULL,
  slug varchar(60) NOT NULL, template_key varchar(60), template_version varchar(20), is_locked varchar(1) DEFAULT '0', customized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE TABLE tenant_role_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id),
  role_id uuid NOT NULL REFERENCES tenant_roles(id), permission_key varchar(120) NOT NULL, level varchar(10) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE TABLE tenant_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id),
  role varchar(50) NOT NULL DEFAULT 'owner', primary_role_id uuid, status varchar(20) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE UNIQUE INDEX tenant_memberships_user_alive_uidx ON tenant_memberships (tenant_id, user_id) WHERE voided_at IS NULL;
CREATE TABLE audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, user_id uuid NOT NULL, action varchar(50) NOT NULL,
  table_name varchar(100) NOT NULL, record_id uuid NOT NULL, old_values jsonb, new_values jsonb, ip_address varchar(45), notes text,
  created_at timestamptz NOT NULL DEFAULT now());
-- Invitations and cashier shifts, with BookOne's real columns (reseller daily work, migration 114, reads them).
CREATE TABLE tenant_invites (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), email varchar(320) NOT NULL,
  role_id uuid NOT NULL REFERENCES tenant_roles(id), invited_by uuid REFERENCES users(id), token_hash varchar(64) NOT NULL, status varchar(20) NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL, accepted_at timestamptz, accepted_user_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz);
CREATE TABLE pos_shifts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), status varchar(20) NOT NULL DEFAULT 'open');

CREATE TABLE financial_years (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), label varchar(80) NOT NULL, start_date varchar(10) NOT NULL, end_date varchar(10) NOT NULL, status varchar(20) NOT NULL DEFAULT 'open', voided_at timestamptz);
