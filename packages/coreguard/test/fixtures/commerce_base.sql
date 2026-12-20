-- CommerceBridge tables CoreGuard reads (BookOne's real column names, migrations 050, 054, 056, 057). Loaded after inventory_base.sql.
-- Migration 089 adds commerce_connections.brand_id and commerce_orders.quote_json, so they are not here.
CREATE TABLE commerce_connections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, created_by_user_id uuid,
  name varchar(120) NOT NULL, kind varchar(40) NOT NULL, environment varchar(20) NOT NULL DEFAULT 'live', location_id uuid REFERENCES locations(id),
  currency varchar(5) NOT NULL DEFAULT 'LKR', posting_mode varchar(20) NOT NULL DEFAULT 'posting', status varchar(20) NOT NULL DEFAULT 'active',
  channel_settings jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  disconnected_at timestamptz);
CREATE TABLE commerce_orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, connection_id uuid NOT NULL REFERENCES commerce_connections(id),
  external_id varchar(80) NOT NULL, status varchar(40) NOT NULL DEFAULT 'posted', currency varchar(5) NOT NULL DEFAULT 'LKR', total varchar(32) NOT NULL DEFAULT '0',
  payload_hash varchar(64) NOT NULL DEFAULT '', snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb, placed_at timestamptz NOT NULL DEFAULT now(),
  document_id uuid, document_number varchar(50), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE price_lists (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, name varchar(120) NOT NULL,
  currency varchar(5) NOT NULL DEFAULT 'LKR', voided_at timestamptz);
CREATE TABLE price_list_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, price_list_id uuid NOT NULL REFERENCES price_lists(id),
  product_id uuid NOT NULL, price varchar(32), sale_price varchar(32));
ALTER TABLE business_documents ADD COLUMN IF NOT EXISTS brand_id uuid, ADD COLUMN IF NOT EXISTS location_id uuid;
-- Website refunds and order events (migration 050), read by CG-C03.
CREATE TABLE commerce_order_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, connection_id uuid NOT NULL REFERENCES commerce_connections(id),
  order_id uuid NOT NULL REFERENCES commerce_orders(id), external_event_id varchar(80) NOT NULL, kind varchar(40) NOT NULL, status varchar(20) NOT NULL,
  source_version varchar(80), effective_at timestamptz NOT NULL, amount varchar(32), restock varchar(1) NOT NULL DEFAULT '0', payload_json jsonb NOT NULL,
  result_json jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE commerce_refunds (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, connection_id uuid NOT NULL REFERENCES commerce_connections(id),
  order_id uuid NOT NULL REFERENCES commerce_orders(id), external_refund_id varchar(80) NOT NULL, amount varchar(32) NOT NULL, restock varchar(1) NOT NULL DEFAULT '0',
  document_id uuid, created_at timestamptz NOT NULL DEFAULT now());
