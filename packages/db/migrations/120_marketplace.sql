-- 120: the services marketplace (docs/PARTNER_PROGRAMME_DESIGN.md section 12, as built in 12.13; release P4 and quotes).
-- Companies order services from approved providers and pay the provider directly: BookOne never receives the money. An order has
-- charges (the price, a month of a monthly service, an extra quote); payments, refunds, the provider's invoice and BookOne's fee
-- belong to a charge. Each month BookOne invoices a provider its fees. Guard G28. Platform data. Idempotent: runs on every start.

-- ---------- Settings and terms ----------

CREATE TABLE IF NOT EXISTS public.marketplace_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- Closed until BookOne's lawyer and accountant have confirmed the marketplace (design section 20).
  is_open boolean NOT NULL DEFAULT false,
  unpaid_reminder_days integer[] NOT NULL DEFAULT '{2,5}',
  accept_reminder_days integer[] NOT NULL DEFAULT '{2,5}',
  accept_after_days integer NOT NULL DEFAULT 7 CHECK (accept_after_days BETWEEN 1 AND 60),
  grant_after_days integer NOT NULL DEFAULT 7 CHECK (grant_after_days BETWEEN 0 AND 60),
  dispute_days integer NOT NULL DEFAULT 30 CHECK (dispute_days BETWEEN 1 AND 180),
  reply_business_days integer NOT NULL DEFAULT 3 CHECK (reply_business_days BETWEEN 1 AND 30),
  fee_due_days integer NOT NULL DEFAULT 14 CHECK (fee_due_days BETWEEN 0 AND 60),
  pause_after_days integer NOT NULL DEFAULT 30 CHECK (pause_after_days BETWEEN 1 AND 365),
  suspend_after_days integer NOT NULL DEFAULT 60 CHECK (suspend_after_days BETWEEN 1 AND 365),
  -- A provider that has not yet paid `new_provider_statements` fee statements stops at this much in unpaid fees.
  new_provider_limit numeric(14, 2) NOT NULL DEFAULT 50000 CHECK (new_provider_limit >= 0),
  new_provider_statements integer NOT NULL DEFAULT 3 CHECK (new_provider_statements BETWEEN 0 AND 24),
  reviews_shown_from integer NOT NULL DEFAULT 3 CHECK (reviews_shown_from BETWEEN 1 AND 50),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  CONSTRAINT marketplace_settings_steps_ck CHECK (suspend_after_days >= pause_after_days)
);
INSERT INTO public.marketplace_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.programme_terms DROP CONSTRAINT IF EXISTS programme_terms_role_check;
ALTER TABLE public.programme_terms ADD CONSTRAINT programme_terms_role_check
  CHECK (role IN ('partner', 'referrer', 'support', 'reseller', 'provider', 'marketplace'));

DO $$
DECLARE
  provider text := 'BookOne Marketplace Terms for Providers, version 1. The provider is the seller: it does the work, issues the '
    || 'invoice in its own name and tax registration, and is paid directly by the customer on its own payment gateway or bank account. '
    || 'BookOne never receives the customer''s money. BookOne charges the provider the fee of the category, shown when an order is '
    || 'placed, on a monthly statement due in 14 days; a refund gives its share of the fee back. The provider keeps its company in '
    || 'BookOne, describes services honestly, keeps to the delivery time and the cancellation policy it shows, refunds paid work it does '
    || 'not deliver, answers customers and disputes in 3 business days, and places repeat work with customers met here on BookOne for 12 '
    || 'months. Listings are paused at 30 days overdue and the provider is suspended at 60. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final terms.';
  customer text := 'BookOne Marketplace Terms for Customers, version 1. The provider, not BookOne, sells and is responsible for the '
    || 'service. You pay the provider directly and it invoices you. BookOne receives a fee from the provider. Before work starts you may '
    || 'cancel for a full refund by the provider; after that the cancellation policy of the listing applies. If something is wrong you '
    || 'may open a dispute within 30 days: BookOne mediates and can act against a provider on the platform, but holds no money and cannot '
    || 'refund you. Your rights under consumer law stay as they are. The provider sees only what you send and the access you approve. '
    || 'This text is a placeholder until BookOne''s lawyer approves the final terms.';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'provider') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('provider', 1, 'BookOne Marketplace Terms for Providers', '{}'::jsonb, '{}'::jsonb, provider,
            encode(sha256(convert_to(provider, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-120');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.programme_terms WHERE role = 'marketplace') THEN
    INSERT INTO public.programme_terms (role, version, title, rates, settings, body, text_hash, effective_from, created_by)
    VALUES ('marketplace', 1, 'BookOne Marketplace Terms for Customers', '{}'::jsonb, '{}'::jsonb, customer,
            encode(sha256(convert_to(customer, 'UTF8')), 'hex'), DATE '2026-12-01', 'migration-120');
  END IF;
END $$;

-- ---------- Categories and their fees ----------

CREATE TABLE IF NOT EXISTS public.service_categories (
  code varchar(30) PRIMARY KEY,
  name varchar(80) NOT NULL,
  summary varchar(240) NOT NULL,
  -- Verified partner documents a provider needs here (partner_documents.kind).
  required_documents text[] NOT NULL DEFAULT '{}',
  -- Shown to customers on every listing and order of the category.
  notice varchar(500),
  confidential boolean NOT NULL DEFAULT false,
  show_ratings boolean NOT NULL DEFAULT true,
  goods boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE TABLE IF NOT EXISTS public.service_category_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category varchar(30) NOT NULL REFERENCES public.service_categories(code),
  version integer NOT NULL CHECK (version > 0),
  -- percent of the price before VAT, or flat: an amount for each live listing and month, and nothing on orders.
  fee_model varchar(8) NOT NULL CHECK (fee_model IN ('percent', 'flat')),
  rate_bp integer NOT NULL DEFAULT 0 CHECK (rate_bp BETWEEN 0 AND 5000),
  flat_amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (flat_amount >= 0),
  effective_from date NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_category_terms_uq UNIQUE (category, version),
  CONSTRAINT service_category_terms_ck CHECK ((fee_model = 'percent' AND flat_amount = 0) OR (fee_model = 'flat' AND rate_bp = 0))
);

INSERT INTO public.service_categories (code, name, summary, required_documents, notice, confidential, show_ratings, goods, active, sort_order) VALUES
  ('accounting', 'Accounting and tax', 'Bookkeeping, VAT returns, annual accounts, payroll', '{licence}',
   'The provider pays BookOne a fee for orders placed here. Its professional membership is shown on its profile.', false, true, false, true, 10),
  ('legal', 'Legal', 'Company incorporation, contracts, trademarks', '{licence}',
   'BookOne gives no legal advice. The attorney pays BookOne a flat listing fee, never a share of what you pay.', true, false, false, false, 20),
  ('import', 'Import and customs', 'Customs clearance, import registration, shipments', '{}', NULL, false, true, false, true, 30),
  ('marketing', 'Digital marketing and web', 'Websites, social media, search', '{}', 'Never give a provider your passwords. Add it on each platform instead.', false, true, false, true, 40),
  ('it', 'Managed IT', 'Devices, network, backups, security', '{}', NULL, false, true, false, true, 50),
  ('hardware', 'Hardware', 'POS printers, scanners, cash drawers, laptops', '{}', 'The provider delivers the goods and gives the warranty.', false, true, true, true, 60)
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.service_category_terms (category, version, fee_model, rate_bp, flat_amount, effective_from, created_by)
SELECT c.code, 1, CASE WHEN c.code = 'legal' THEN 'flat' ELSE 'percent' END,
       CASE c.code WHEN 'legal' THEN 0 WHEN 'hardware' THEN 500 ELSE 1000 END, CASE WHEN c.code = 'legal' THEN 5000 ELSE 0 END, DATE '2026-12-01', 'migration-120'
  FROM public.service_categories c
 WHERE c.code IN ('accounting', 'legal', 'import', 'marketing', 'it', 'hardware')
   AND NOT EXISTS (SELECT 1 FROM public.service_category_terms t WHERE t.category = c.code);

CREATE OR REPLACE FUNCTION public.service_terms_now(p_category text) RETURNS public.service_category_terms
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT * FROM service_category_terms WHERE category = p_category AND effective_from <= public.colombo_today() ORDER BY version DESC LIMIT 1
$$;

-- ---------- Providers: how they are paid and how their books take orders ----------

CREATE TABLE IF NOT EXISTS public.partner_gateway_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  provider varchar(12) NOT NULL DEFAULT 'payhere' CHECK (provider IN ('payhere')),
  merchant_id varchar(40) NOT NULL CHECK (merchant_id ~ '^[0-9A-Za-z_-]{3,40}$'),
  -- AES-256-GCM, bound to the partner; the key is outside the database.
  secret_enc text NOT NULL CHECK (secret_enc LIKE 'v1.%'),
  secret_last4 varchar(4) NOT NULL,
  sandbox boolean NOT NULL DEFAULT false,
  status varchar(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected', 'closed')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note varchar(500),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_gateway_accounts_verified_uq ON public.partner_gateway_accounts (partner_id) WHERE status = 'verified';
CREATE UNIQUE INDEX IF NOT EXISTS partner_gateway_accounts_pending_uq ON public.partner_gateway_accounts (partner_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.service_provider_settings (
  partner_id uuid PRIMARY KEY REFERENCES public.partner_orgs(id),
  about varchar(1000),
  membership varchar(120),
  -- Post the sales invoice and receipt in the provider's company as soon as a payment is verified.
  auto_invoice boolean NOT NULL DEFAULT false,
  income_account varchar(20) NOT NULL DEFAULT '4000',
  bank_account varchar(20) NOT NULL DEFAULT '1100',
  gateway_account varchar(20) NOT NULL DEFAULT '1200',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

CREATE OR REPLACE FUNCTION public.is_service_provider(p_partner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM partner_orgs o JOIN partner_roles r ON r.partner_id = o.id
                  WHERE o.id = p_partner AND o.kind <> 'bookone' AND o.status = 'active' AND r.role = 'provider' AND r.status = 'active')
$$;

-- Is this company VAT-registered (its own sales settings), and at which rate?
CREATE OR REPLACE FUNCTION public.company_vat_bp(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s jsonb;
BEGIN
  SELECT to_jsonb(x) INTO s FROM sales_settings x WHERE x.tenant_id = p_tenant LIMIT 1;
  IF coalesce(s ->> 'vat_registered', '0') NOT IN ('1', 'true', 't') THEN RETURN 0; END IF;
  RETURN round(coalesce((s ->> 'vat_rate_percent')::numeric, 18) * 100)::integer;
END $$;

-- Why a provider cannot sell in a category now; NULL when it can.
CREATE OR REPLACE FUNCTION public.service_provider_gap(p_partner uuid, p_category text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c service_categories;
  own uuid;
  need text;
BEGIN
  IF NOT public.is_service_provider(p_partner) THEN RETURN 'only a live service provider sells in the marketplace'; END IF;
  SELECT own_tenant_id INTO own FROM partner_orgs WHERE id = p_partner;
  IF own IS NULL THEN RETURN 'a provider chooses its own BookOne company first: it issues the invoices'; END IF;
  IF NOT public.partner_owns_company(p_partner, own) THEN RETURN 'the provider no longer owns the company that issues its invoices'; END IF;
  IF own = (SELECT billing_tenant_id FROM platform_billing_settings WHERE id = 1) THEN RETURN 'BookOne''s billing company does not sell in the marketplace'; END IF;
  IF NOT EXISTS (SELECT 1 FROM partner_gateway_accounts WHERE partner_id = p_partner AND status = 'verified')
     AND NOT EXISTS (SELECT 1 FROM partner_payout_accounts WHERE partner_id = p_partner AND status = 'verified') THEN
    RETURN 'a provider needs a verified bank account or payment gateway, so customers can pay it directly';
  END IF;
  SELECT * INTO c FROM service_categories WHERE code = p_category;
  IF c.code IS NULL OR NOT c.active THEN RETURN 'this category is not open'; END IF;
  FOREACH need IN ARRAY c.required_documents LOOP
    IF NOT EXISTS (SELECT 1 FROM partner_documents d WHERE d.partner_id = p_partner AND d.kind = need AND d.status = 'verified'
                      AND (d.expires_on IS NULL OR d.expires_on >= public.colombo_today())) THEN
      RETURN format('this category needs a verified document: %s', replace(need, '_', ' '));
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------- Listings ----------

CREATE TABLE IF NOT EXISTS public.service_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  category varchar(30) NOT NULL REFERENCES public.service_categories(code),
  -- draft -> live <-> paused -> removed. The review belongs to a version, so a live listing stays live while a change is reviewed.
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'paused', 'removed')),
  paused_by varchar(10) CHECK (paused_by IN ('provider', 'bookone', 'fees')),
  status_reason varchar(500),
  current_version_id uuid,
  first_live_at timestamptz,
  views integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_listings_partner_idx ON public.service_listings (partner_id, status);
CREATE INDEX IF NOT EXISTS service_listings_live_idx ON public.service_listings (category) WHERE status = 'live';

CREATE TABLE IF NOT EXISTS public.service_listing_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES public.service_listings(id),
  version integer NOT NULL CHECK (version > 0),
  -- draft -> in_review -> approved | changes_requested ; changes_requested -> in_review.
  status varchar(18) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'changes_requested', 'approved')),
  kind varchar(20) NOT NULL CHECK (kind IN ('fixed', 'quote', 'from', 'subscription')),
  title varchar(120) NOT NULL,
  summary varchar(240) NOT NULL,
  description varchar(6000) NOT NULL,
  included varchar(2000) NOT NULL DEFAULT '',
  excluded varchar(2000) NOT NULL DEFAULT '',
  -- Before VAT. Fixed and subscription (a month): the price. From: the least a quote comes to. Quote: none.
  price numeric(14, 2) CHECK (price > 0),
  -- The provider's VAT on top, from its own company, when the version was written.
  vat_rate_bp integer NOT NULL DEFAULT 0 CHECK (vat_rate_bp BETWEEN 0 AND 5000),
  delivery_days integer NOT NULL CHECK (delivery_days BETWEEN 0 AND 365),
  revisions integer NOT NULL DEFAULT 1 CHECK (revisions BETWEEN 0 AND 20),
  unpaid_days integer NOT NULL DEFAULT 7 CHECK (unpaid_days BETWEEN 1 AND 30),
  cancellation varchar(10) NOT NULL CHECK (cancellation IN ('flexible', 'moderate', 'strict', 'custom')),
  cancellation_text varchar(1000),
  warranty varchar(1000),
  -- The job this service needs in the customer's books (tenant_roles.template_key), and why. None is allowed and preferred.
  access_job varchar(60),
  access_reason varchar(500),
  questions jsonb NOT NULL DEFAULT '[]',
  districts text[] NOT NULL DEFAULT '{}',
  languages text[] NOT NULL DEFAULT '{}',
  submitted_by text,
  submitted_at timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  review_note varchar(1000),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_listing_versions_uq UNIQUE (listing_id, version),
  CONSTRAINT service_listing_versions_price_ck CHECK ((kind = 'quote') = (price IS NULL)),
  CONSTRAINT service_listing_versions_cancel_ck CHECK (cancellation <> 'custom' OR coalesce(btrim(cancellation_text), '') <> ''),
  CONSTRAINT service_listing_versions_access_ck CHECK (access_job IS NULL OR coalesce(btrim(access_reason), '') <> ''),
  CONSTRAINT service_listing_versions_questions_ck CHECK (jsonb_typeof(questions) = 'array' AND jsonb_array_length(questions) <= 15)
);
CREATE UNIQUE INDEX IF NOT EXISTS service_listing_versions_open_uq ON public.service_listing_versions (listing_id) WHERE status <> 'approved';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_listings_current_fk') THEN
    ALTER TABLE public.service_listings ADD CONSTRAINT service_listings_current_fk FOREIGN KEY (current_version_id) REFERENCES public.service_listing_versions(id);
  END IF;
END $$;

-- ---------- Orders ----------

CREATE TABLE IF NOT EXISTS public.service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  -- The provider's own company when the order was placed: it issues the invoices.
  provider_tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  listing_id uuid NOT NULL REFERENCES public.service_listings(id),
  version_id uuid NOT NULL REFERENCES public.service_listing_versions(id),
  category varchar(30) NOT NULL REFERENCES public.service_categories(code),
  kind varchar(20) NOT NULL,
  status varchar(20) NOT NULL CHECK (status IN ('requested', 'quoted', 'awaiting_payment', 'paid', 'in_progress', 'delivered', 'accepted', 'cancelled', 'refunded')),
  answers jsonb NOT NULL DEFAULT '[]',
  delivery_address varchar(500),
  -- The partner's own company orders its own service: no review.
  self_order boolean NOT NULL DEFAULT false,
  customer_terms_id uuid NOT NULL REFERENCES public.programme_terms(id),
  fee_terms_id uuid NOT NULL REFERENCES public.service_category_terms(id),
  fee_model varchar(8) NOT NULL,
  rate_bp integer NOT NULL,
  placed_by uuid NOT NULL REFERENCES public.users(id),
  placed_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  started_at timestamptz,
  due_on date,
  delivered_at timestamptz,
  changes_used integer NOT NULL DEFAULT 0,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES public.users(id),
  cancelled_at timestamptz,
  close_reason varchar(500),
  -- The customer asked to cancel a paid order; the provider refunds.
  cancel_asked_at timestamptz,
  cancel_reason varchar(500),
  -- A monthly service: its last day.
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_orders_tenant_idx ON public.service_orders (tenant_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS service_orders_partner_idx ON public.service_orders (partner_id, status);
CREATE INDEX IF NOT EXISTS service_orders_listing_idx ON public.service_orders (listing_id);

CREATE TABLE IF NOT EXISTS public.service_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  version integer NOT NULL CHECK (version > 0),
  kind varchar(6) NOT NULL DEFAULT 'main' CHECK (kind IN ('main', 'extra')),
  -- [{"description": "...", "amount": "1000.00"}], before VAT.
  lines jsonb NOT NULL,
  subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
  vat_rate_bp integer NOT NULL DEFAULT 0 CHECK (vat_rate_bp BETWEEN 0 AND 5000),
  vat numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL DEFAULT 0,
  delivery_on date,
  valid_until date NOT NULL,
  note varchar(2000),
  status varchar(10) NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'declined', 'replaced', 'expired')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decline_reason varchar(500),
  CONSTRAINT service_quotes_uq UNIQUE (order_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS service_quotes_open_uq ON public.service_quotes (order_id) WHERE status = 'sent';

CREATE TABLE IF NOT EXISTS public.service_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  seq integer NOT NULL CHECK (seq > 0),
  kind varchar(6) NOT NULL CHECK (kind IN ('main', 'month', 'extra')),
  quote_id uuid UNIQUE REFERENCES public.service_quotes(id),
  covers_from date,
  covers_to date,
  subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
  vat numeric(14, 2) NOT NULL CHECK (vat >= 0),
  total numeric(14, 2) NOT NULL,
  fee numeric(14, 2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  fee_waived_by text,
  fee_waive_reason varchar(500),
  due_on date NOT NULL,
  -- Worked out from the payments and refunds by the database.
  paid numeric(14, 2) NOT NULL DEFAULT 0,
  refunded numeric(14, 2) NOT NULL DEFAULT 0,
  status varchar(10) NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'paid', 'refunded', 'cancelled')),
  paid_on date,
  -- The provider's sales invoice in its own company, and the bill draft in the customer's Document Inbox.
  invoice_document_id uuid REFERENCES public.business_documents(id),
  bill_draft_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_charges_uq UNIQUE (order_id, seq),
  CONSTRAINT service_charges_total_ck CHECK (total = subtotal + vat)
);
CREATE UNIQUE INDEX IF NOT EXISTS service_charges_invoice_uq ON public.service_charges (invoice_document_id) WHERE invoice_document_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS service_charges_month_uq ON public.service_charges (order_id, covers_from) WHERE kind = 'month';

CREATE TABLE IF NOT EXISTS public.service_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_id uuid NOT NULL REFERENCES public.service_charges(id),
  method varchar(14) NOT NULL CHECK (method IN ('gateway', 'bank_transfer')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  -- The payee: the provider's own gateway account, or its own bank account.
  gateway_account_id uuid REFERENCES public.partner_gateway_accounts(id),
  payout_account_id uuid REFERENCES public.partner_payout_accounts(id),
  gateway_payment_id varchar(120),
  bank_reference varchar(120),
  paid_on date NOT NULL,
  -- The gateway's own notice verified it; else the provider's person who confirmed it.
  verified_by_gateway boolean NOT NULL DEFAULT false,
  confirmed_by text,
  notice_hash char(64),
  notice_at timestamptz,
  -- The receipt in the provider's company.
  receipt_transaction_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_payments_payee_ck CHECK (
    (method = 'gateway' AND gateway_account_id IS NOT NULL AND payout_account_id IS NULL AND coalesce(btrim(gateway_payment_id), '') <> '')
    OR (method = 'bank_transfer' AND payout_account_id IS NOT NULL AND gateway_account_id IS NULL AND gateway_payment_id IS NULL)),
  CONSTRAINT service_payments_evidence_ck CHECK (
    (verified_by_gateway AND method = 'gateway' AND notice_hash IS NOT NULL) OR (NOT verified_by_gateway AND confirmed_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS service_payments_gateway_uq ON public.service_payments (gateway_account_id, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_payments_charge_idx ON public.service_payments (charge_id);

CREATE TABLE IF NOT EXISTS public.service_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  charge_id uuid NOT NULL REFERENCES public.service_charges(id),
  -- refund: gives the price back (a credit note, and its share of the fee). overpaid: gives back what was paid too much.
  kind varchar(8) NOT NULL DEFAULT 'refund' CHECK (kind IN ('refund', 'overpaid')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  vat numeric(14, 2) NOT NULL DEFAULT 0,
  fee_credit numeric(14, 2) NOT NULL DEFAULT 0,
  method varchar(14) NOT NULL CHECK (method IN ('gateway', 'bank_transfer')),
  reference varchar(120) NOT NULL,
  refunded_on date NOT NULL,
  reason varchar(500),
  confirmed_by text NOT NULL,
  -- The credit note in the provider's company.
  credit_document_id uuid UNIQUE REFERENCES public.business_documents(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_refunds_charge_idx ON public.service_refunds (charge_id);

-- ---------- What people say and do on an order ----------

CREATE TABLE IF NOT EXISTS public.service_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  kind varchar(10) NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'slip', 'delivery', 'changes', 'dispute')),
  side varchar(8) NOT NULL CHECK (side IN ('customer', 'provider', 'bookone')),
  author_id text NOT NULL,
  author_name varchar(200) NOT NULL,
  body text NOT NULL,
  encrypted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_messages_order_idx ON public.service_messages (order_id, created_at);

CREATE TABLE IF NOT EXISTS public.service_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.service_messages(id),
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  storage_key varchar(400) NOT NULL,
  file_name varchar(200) NOT NULL,
  content_type varchar(100) NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 12582912),
  encrypted boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_files_key_ck CHECK (storage_key LIKE 'services/' || order_id::text || '/%')
);
CREATE INDEX IF NOT EXISTS service_files_order_idx ON public.service_files (order_id);

-- What happened, in order. Written by the database when a status changes, and by the app for the rest; told once.
CREATE TABLE IF NOT EXISTS public.service_order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  charge_id uuid REFERENCES public.service_charges(id),
  what varchar(40) NOT NULL,
  side varchar(8) NOT NULL DEFAULT 'system' CHECK (side IN ('customer', 'provider', 'bookone', 'system')),
  actor_name varchar(200),
  detail varchar(1000),
  -- Reminders and other things that happen once for an order or charge.
  once_key varchar(120),
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS service_order_events_once_uq ON public.service_order_events (order_id, once_key) WHERE once_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_order_events_order_idx ON public.service_order_events (order_id, id);
CREATE INDEX IF NOT EXISTS service_order_events_untold_idx ON public.service_order_events (id) WHERE told_at IS NULL;

CREATE TABLE IF NOT EXISTS public.service_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.service_orders(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body varchar(2000) NOT NULL DEFAULT '',
  again boolean,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  reply varchar(2000),
  replied_by text,
  replied_at timestamptz,
  status varchar(10) NOT NULL DEFAULT 'shown' CHECK (status IN ('shown', 'removed')),
  removed_by text,
  removed_reason varchar(500)
);
CREATE INDEX IF NOT EXISTS service_reviews_partner_idx ON public.service_reviews (partner_id) WHERE status = 'shown';

CREATE TABLE IF NOT EXISTS public.service_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.service_orders(id),
  reason varchar(20) NOT NULL CHECK (reason IN ('not_delivered', 'not_as_described', 'late', 'unprofessional', 'other')),
  detail varchar(4000) NOT NULL,
  opened_by uuid NOT NULL REFERENCES public.users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  reply_due_at timestamptz NOT NULL DEFAULT now(),
  provider_reply varchar(4000),
  replied_by text,
  replied_at timestamptz,
  -- In a confidential category BookOne reads the order's messages only when both sides agree.
  customer_agrees_at timestamptz,
  provider_agrees_at timestamptz,
  -- open -> replied -> in_mediation -> decided ; any of them -> withdrawn.
  status varchar(14) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'in_mediation', 'decided', 'withdrawn')),
  outcome varchar(14) CHECK (outcome IN ('redo', 'refund_full', 'refund_part', 'rejected')),
  outcome_note varchar(2000),
  decided_by text,
  decided_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS service_disputes_open_uq ON public.service_disputes (order_id) WHERE status NOT IN ('decided', 'withdrawn');

CREATE TABLE IF NOT EXISTS public.service_company_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
  hidden boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

-- ---------- BookOne's fees ----------

CREATE TABLE IF NOT EXISTS public.platform_fee_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partner_orgs(id),
  billing_tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  document_id uuid NOT NULL UNIQUE REFERENCES public.business_documents(id),
  document_number varchar(60) NOT NULL,
  issue_date date NOT NULL,
  due_date date NOT NULL,
  subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
  tax_total numeric(14, 2) NOT NULL CHECK (tax_total >= 0),
  total numeric(14, 2) NOT NULL,
  paid numeric(14, 2) NOT NULL DEFAULT 0,
  status varchar(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_fee_statements_uq UNIQUE (partner_id, month)
);

CREATE TABLE IF NOT EXISTS public.platform_fee_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.platform_fee_statements(id),
  kind varchar(8) NOT NULL CHECK (kind IN ('fee', 'credit', 'listing')),
  charge_id uuid UNIQUE REFERENCES public.service_charges(id),
  refund_id uuid UNIQUE REFERENCES public.service_refunds(id),
  listing_id uuid REFERENCES public.service_listings(id),
  month date NOT NULL,
  amount numeric(14, 2) NOT NULL,
  description varchar(300) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_fee_lines_ck CHECK (
    (kind = 'fee' AND charge_id IS NOT NULL AND refund_id IS NULL AND listing_id IS NULL AND amount > 0)
    OR (kind = 'credit' AND refund_id IS NOT NULL AND charge_id IS NULL AND listing_id IS NULL AND amount < 0)
    OR (kind = 'listing' AND listing_id IS NOT NULL AND charge_id IS NULL AND refund_id IS NULL AND amount > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_fee_lines_listing_uq ON public.platform_fee_lines (listing_id, month) WHERE listing_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS platform_fee_lines_statement_idx ON public.platform_fee_lines (statement_id);

CREATE TABLE IF NOT EXISTS public.platform_fee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.platform_fee_statements(id),
  method varchar(20) NOT NULL,
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  received_on date NOT NULL,
  reference varchar(120),
  transaction_id uuid NOT NULL UNIQUE,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_fee_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.platform_fee_statements(id),
  step varchar(20) NOT NULL,
  days_overdue integer NOT NULL,
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_fee_events_uq UNIQUE (statement_id, step)
);

-- ---------- Working out money ----------

-- A share of an amount in cents, half up: basis points of a price, or the part of a refund.
CREATE OR REPLACE FUNCTION public.service_share(p_amount numeric, p_num numeric, p_den numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$ SELECT (coreguard.half_up_share(round(p_amount * 100), p_num, p_den) / 100)::numeric(14, 2) $$;

-- What a provider owes in fees up to the end of a month and no statement has: paid charges, refunds given, live listings.
CREATE OR REPLACE FUNCTION public.service_fees_due(p_partner uuid, p_month date)
RETURNS TABLE (kind text, charge_id uuid, refund_id uuid, listing_id uuid, month date, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH m AS (SELECT p_month AS first, (p_month + interval '1 month')::date AS next)
  SELECT 'fee', c.id, NULL::uuid, NULL::uuid, date_trunc('month', c.paid_on::timestamp)::date, c.fee
    FROM m, service_charges c JOIN service_orders o ON o.id = c.order_id
   WHERE o.partner_id = p_partner AND c.status IN ('paid', 'refunded') AND c.paid_on < m.next AND c.fee > 0
     AND NOT EXISTS (SELECT 1 FROM platform_fee_lines l WHERE l.charge_id = c.id)
  UNION ALL
  SELECT 'credit', NULL, r.id, NULL, date_trunc('month', r.refunded_on::timestamp)::date, -r.fee_credit
    FROM m, service_refunds r JOIN service_charges c ON c.id = r.charge_id JOIN service_orders o ON o.id = c.order_id
   WHERE o.partner_id = p_partner AND r.refunded_on < m.next AND r.fee_credit > 0
     AND NOT EXISTS (SELECT 1 FROM platform_fee_lines l WHERE l.refund_id = r.id)
  UNION ALL
  SELECT 'listing', NULL, NULL, s.id, m.first, t.flat_amount
    FROM m, service_listings s JOIN service_categories k ON k.code = s.category
    CROSS JOIN LATERAL (SELECT x.fee_model, x.flat_amount FROM service_category_terms x
                         WHERE x.category = s.category AND x.effective_from < m.next ORDER BY x.version DESC LIMIT 1) t
   WHERE s.partner_id = p_partner AND s.status = 'live' AND (s.first_live_at AT TIME ZONE 'Asia/Colombo')::date < m.next
     AND t.fee_model = 'flat' AND t.flat_amount > 0
     AND NOT EXISTS (SELECT 1 FROM platform_fee_lines l WHERE l.listing_id = s.id AND l.month = m.first)
$$;

-- Providers to invoice for the month that ended. One whose credits are more than its fees waits for the next month.
CREATE OR REPLACE FUNCTION public.service_statements_due(p_today date DEFAULT public.colombo_today()) RETURNS TABLE (partner_id uuid, month date, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, m.month, d.amount
    FROM (SELECT (date_trunc('month', p_today::timestamp) - interval '1 month')::date AS month) m
    CROSS JOIN (SELECT DISTINCT s.partner_id AS id FROM service_listings s) o
    CROSS JOIN LATERAL (SELECT sum(f.amount) AS amount FROM public.service_fees_due(o.id, m.month) f) d
   WHERE d.amount > 0 AND NOT EXISTS (SELECT 1 FROM platform_fee_statements s WHERE s.partner_id = o.id AND s.month = m.month)
$$;

-- Unpaid fees of a provider: on open statements, and not yet on one.
CREATE OR REPLACE FUNCTION public.service_fee_debt(p_partner uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (coalesce((SELECT sum(total - paid) FROM platform_fee_statements WHERE partner_id = p_partner AND status = 'open'), 0)
        + coalesce((SELECT sum(amount) FROM public.service_fees_due(p_partner, date_trunc('month', public.colombo_today()::timestamp)::date) WHERE kind <> 'listing'), 0))::numeric(14, 2)
$$;

CREATE OR REPLACE FUNCTION public.service_over_limit(p_partner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (SELECT count(*) FROM platform_fee_statements WHERE partner_id = p_partner AND status = 'paid') < s.new_provider_statements
     AND public.service_fee_debt(p_partner) > s.new_provider_limit
    FROM marketplace_settings s WHERE s.id = 1
$$;

-- What customers see about a provider.
CREATE OR REPLACE FUNCTION public.service_provider_figures(p_partner uuid)
RETURNS TABLE (completed integer, rating numeric, reviews integer, on_time_pct integer, reply_hours numeric, disputes integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (SELECT count(*)::integer FROM service_orders WHERE partner_id = p_partner AND status = 'accepted' AND NOT self_order),
         (SELECT round(avg(rating), 1) FROM service_reviews WHERE partner_id = p_partner AND status = 'shown'),
         (SELECT count(*)::integer FROM service_reviews WHERE partner_id = p_partner AND status = 'shown'),
         (SELECT round(100.0 * count(*) FILTER (WHERE (delivered_at AT TIME ZONE 'Asia/Colombo')::date <= due_on) / nullif(count(*), 0))::integer
            FROM service_orders WHERE partner_id = p_partner AND delivered_at IS NOT NULL AND due_on IS NOT NULL AND NOT self_order),
         (SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.first - x.asked)) / 3600)::numeric, 1)
            FROM (SELECT o.placed_at AS asked, (SELECT min(m.created_at) FROM service_messages m WHERE m.order_id = o.id AND m.side = 'provider') AS first
                    FROM service_orders o WHERE o.partner_id = p_partner AND NOT o.self_order) x WHERE x.first IS NOT NULL),
         (SELECT count(*)::integer FROM service_disputes d JOIN service_orders o ON o.id = d.order_id
           WHERE o.partner_id = p_partner AND d.status = 'decided' AND d.outcome <> 'rejected')
$$;

CREATE OR REPLACE FUNCTION public.service_company_member(p_tenant uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = p_tenant AND m.user_id = p_user AND m.kind = 'member' AND m.status = 'active' AND m.voided_at IS NULL)
$$;

-- ---------- Guard G28 ----------

-- Rows that are written once.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  -- Telling people is the only thing an event or an overdue step gains.
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('service_order_events', 'platform_fee_events') AND (to_jsonb(NEW) - 'told_at') = (to_jsonb(OLD) - 'told_at') THEN
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G28', format('rows of %s are never changed or deleted', TG_TABLE_NAME));
  RETURN NULL;
END $$;
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_messages', 'service_files', 'service_order_events', 'platform_fee_lines', 'platform_fee_payments', 'platform_fee_events', 'service_category_terms'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cg_g28_append_only ON public.%I', t);
    EXECUTE format('CREATE TRIGGER cg_g28_append_only BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_append_only()', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g28_category_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.version > 1 AND NOT EXISTS (SELECT 1 FROM service_category_terms t WHERE t.category = NEW.category AND t.version = NEW.version - 1 AND t.effective_from <= NEW.effective_from) THEN
    PERFORM coreguard.fail('G28', 'fee terms follow the previous version and do not start before it');
  END IF;
  IF NEW.version > 1 AND NEW.effective_from < public.colombo_today() THEN
    PERFORM coreguard.fail('G28', 'new fee terms start today or later');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_category_terms ON public.service_category_terms;
CREATE TRIGGER cg_g28_category_terms BEFORE INSERT ON public.service_category_terms FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_category_terms();

-- The provider's own company, which issues its invoices: one its people own.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_own_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL OR NEW.own_tenant_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.own_tenant_id IS NOT DISTINCT FROM OLD.own_tenant_id THEN RETURN NEW; END IF;
  IF NOT public.partner_owns_company(NEW.id, NEW.own_tenant_id) THEN
    PERFORM coreguard.fail('G28', 'the company of a partner is one that a person of the partner owns');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_own_company ON public.partner_orgs;
CREATE TRIGGER cg_g28_own_company BEFORE INSERT OR UPDATE OF own_tenant_id ON public.partner_orgs FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_own_company();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_gateway_accounts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a payment gateway account is closed, never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NOT public.partner_member_is(NEW.partner_id, NEW.created_by, ARRAY['owner']) THEN
      PERFORM coreguard.fail('G28', 'the owner of the provider connects a payment gateway, and BookOne reviews it');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.partner_id, NEW.provider, NEW.merchant_id, NEW.secret_enc, NEW.secret_last4, NEW.sandbox, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.partner_id, OLD.provider, OLD.merchant_id, OLD.secret_enc, OLD.secret_last4, OLD.sandbox, OLD.created_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G28', 'the details of a payment gateway account never change; connect it again');
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'pending' AND NEW.status IN ('verified', 'rejected', 'closed')) OR (OLD.status = 'verified' AND NEW.status = 'closed')) THEN
      PERFORM coreguard.fail('G28', format('a payment gateway account does not go from %s to %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status IN ('verified', 'rejected') THEN
      IF NOT public.is_bookone_operator(NEW.reviewed_by) OR public.partner_member_is(NEW.partner_id, NEW.reviewed_by, ARRAY['owner', 'admin', 'agent', 'finance']) THEN
        PERFORM coreguard.fail('G28', 'a payment gateway account is reviewed by a BookOne operator who is not one of the provider''s people');
      END IF;
      NEW.reviewed_at := now();
    END IF;
    IF NEW.status = 'verified' THEN
      UPDATE partner_gateway_accounts SET status = 'closed' WHERE partner_id = NEW.partner_id AND status = 'verified' AND id <> NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_gateway_accounts ON public.partner_gateway_accounts;
CREATE TRIGGER cg_g28_gateway_accounts BEFORE INSERT OR UPDATE OR DELETE ON public.partner_gateway_accounts FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_gateway_accounts();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_listings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v record;
  gap text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a listing is removed, never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.current_version_id IS NOT NULL OR NEW.first_live_at IS NOT NULL THEN
      PERFORM coreguard.fail('G28', 'a listing starts as a draft');
    END IF;
    IF NOT public.is_service_provider(NEW.partner_id) OR NOT public.partner_member_is(NEW.partner_id, NEW.created_by, ARRAY['owner', 'admin']) THEN
      PERFORM coreguard.fail('G28', 'a listing is made by an owner or admin of a live service provider');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.partner_id, NEW.category, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.partner_id, OLD.category, OLD.created_by, OLD.created_at)
     OR (OLD.first_live_at IS NOT NULL AND NEW.first_live_at IS DISTINCT FROM OLD.first_live_at) THEN
    PERFORM coreguard.fail('G28', 'a listing keeps its provider and category');
  END IF;
  IF OLD.status = 'removed' THEN PERFORM coreguard.fail('G28', 'a removed listing stays removed'); END IF;
  IF NEW.current_version_id IS DISTINCT FROM OLD.current_version_id THEN
    SELECT * INTO v FROM service_listing_versions WHERE id = NEW.current_version_id;
    IF v.listing_id IS DISTINCT FROM NEW.id OR v.status IS DISTINCT FROM 'approved' THEN
      PERFORM coreguard.fail('G28', 'a listing shows a version that BookOne approved');
    END IF;
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'draft' AND NEW.status IN ('live', 'removed')) OR (OLD.status = 'live' AND NEW.status IN ('paused', 'removed'))
         OR (OLD.status = 'paused' AND NEW.status IN ('live', 'removed'))) THEN
      PERFORM coreguard.fail('G28', format('a listing does not go from %s to %s', OLD.status, NEW.status));
    END IF;
    IF NEW.status = 'live' THEN
      IF NEW.current_version_id IS NULL THEN PERFORM coreguard.fail('G28', 'a listing goes live once BookOne approved it'); END IF;
      gap := public.service_provider_gap(NEW.partner_id, NEW.category);
      IF gap IS NOT NULL THEN PERFORM coreguard.fail('G28', gap); END IF;
      NEW.paused_by := NULL;
      NEW.first_live_at := coalesce(NEW.first_live_at, now());
    ELSIF NEW.status = 'paused' AND NEW.paused_by IS NULL THEN
      PERFORM coreguard.fail('G28', 'a paused listing says who paused it');
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_listings ON public.service_listings;
CREATE TRIGGER cg_g28_listings BEFORE INSERT OR UPDATE OR DELETE ON public.service_listings FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_listings();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_listing_versions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l record;
  c record;
  gap text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  SELECT * INTO l FROM service_listings WHERE id = coalesce(NEW.listing_id, OLD.listing_id) FOR UPDATE;
  IF TG_OP = 'DELETE' THEN
    -- A change that was never sent for review can be thrown away.
    IF OLD.status = 'draft' AND OLD.submitted_at IS NULL AND l.current_version_id IS NOT NULL THEN RETURN OLD; END IF;
    PERFORM coreguard.fail('G28', 'a listing version that was reviewed is never deleted');
  END IF;
  IF l.status = 'removed' THEN PERFORM coreguard.fail('G28', 'a removed listing stays removed'); END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.version <> coalesce((SELECT max(version) FROM service_listing_versions WHERE listing_id = NEW.listing_id), 0) + 1 THEN
      PERFORM coreguard.fail('G28', 'a listing version starts as a draft, after the previous one');
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.listing_id, NEW.version, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.listing_id, OLD.version, OLD.created_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G28', 'a listing version keeps its listing and number');
  END IF;
  IF OLD.status = 'approved' THEN PERFORM coreguard.fail('G28', 'an approved listing version never changes; make a new one'); END IF;
  IF OLD.status = 'in_review' AND (to_jsonb(NEW) - '{status,reviewed_by,reviewed_at,review_note}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{status,reviewed_by,reviewed_at,review_note}'::text[]) THEN
    PERFORM coreguard.fail('G28', 'a listing version in review does not change');
  END IF;
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF OLD.status IN ('draft', 'changes_requested') AND NEW.status = 'in_review' THEN
    IF NOT public.partner_member_is(l.partner_id, NEW.submitted_by, ARRAY['owner', 'admin']) THEN
      PERFORM coreguard.fail('G28', 'a listing is sent for review by an owner or admin of the provider');
    END IF;
    gap := public.service_provider_gap(l.partner_id, l.category);
    IF gap IS NOT NULL THEN PERFORM coreguard.fail('G28', gap); END IF;
    SELECT * INTO c FROM service_categories WHERE code = l.category;
    IF c.goods AND coalesce(btrim(NEW.warranty), '') = '' THEN
      PERFORM coreguard.fail('G28', 'goods show their warranty and returns');
    END IF;
    IF NEW.vat_rate_bp <> public.company_vat_bp((SELECT own_tenant_id FROM partner_orgs WHERE id = l.partner_id)) THEN
      PERFORM coreguard.fail('G28', 'the VAT of a listing is the VAT of the provider''s own company');
    END IF;
    NEW.submitted_at := now();
    RETURN NEW;
  END IF;
  IF OLD.status = 'in_review' AND NEW.status IN ('approved', 'changes_requested') THEN
    IF NOT public.is_bookone_operator(NEW.reviewed_by) OR public.partner_member_is(l.partner_id, NEW.reviewed_by, ARRAY['owner', 'admin', 'agent', 'finance']) THEN
      PERFORM coreguard.fail('G28', 'a listing is reviewed by a BookOne operator who is not one of the provider''s people');
    END IF;
    IF NEW.status = 'changes_requested' AND coalesce(btrim(NEW.review_note), '') = '' THEN
      PERFORM coreguard.fail('G28', 'a listing sent back says what to change');
    END IF;
    NEW.reviewed_at := now();
    RETURN NEW;
  END IF;
  PERFORM coreguard.fail('G28', format('a listing version does not go from %s to %s', OLD.status, NEW.status));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_listing_versions ON public.service_listing_versions;
CREATE TRIGGER cg_g28_listing_versions BEFORE INSERT OR UPDATE OR DELETE ON public.service_listing_versions FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_listing_versions();

-- An approved version is shown at once; a first one puts the listing live.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_listing_approved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NULL AND NEW.status = 'approved' AND OLD.status <> 'approved' THEN
    UPDATE service_listings SET current_version_id = NEW.id, status = CASE WHEN status = 'draft' THEN 'live' ELSE status END WHERE id = NEW.listing_id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_listing_approved ON public.service_listing_versions;
CREATE TRIGGER cg_g28_listing_approved AFTER UPDATE OF status ON public.service_listing_versions FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_listing_approved();

-- Who acts now, for the event the database writes: set by the app with set_config('app.service_actor', '<side>|<name>', true).
CREATE OR REPLACE FUNCTION public.service_event(p_order uuid, p_what text, p_detail text DEFAULT NULL, p_once text DEFAULT NULL, p_charge uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  a text := nullif(current_setting('app.service_actor', true), '');
  n integer;
BEGIN
  INSERT INTO service_order_events (order_id, charge_id, what, side, actor_name, detail, once_key)
  VALUES (p_order, p_charge, p_what, CASE WHEN split_part(a, '|', 1) IN ('customer', 'provider', 'bookone') THEN split_part(a, '|', 1) ELSE 'system' END,
          nullif(left(substr(a, strpos(a, '|') + 1), 200), ''), left(p_detail, 1000), p_once)
  ON CONFLICT (order_id, once_key) WHERE once_key IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END $$;

CREATE OR REPLACE FUNCTION coreguard.trg_g28_orders() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  l record;
  v record;
  p record;
  s record;
  t service_category_terms;
  gap text;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'an order is cancelled, never deleted'); END IF;
  SELECT * INTO s FROM marketplace_settings WHERE id = 1;
  IF TG_OP = 'INSERT' THEN
    IF NOT s.is_open THEN PERFORM coreguard.fail('G28', 'the marketplace is not open'); END IF;
    SELECT * INTO l FROM service_listings WHERE id = NEW.listing_id FOR SHARE;
    SELECT * INTO v FROM service_listing_versions WHERE id = NEW.version_id;
    IF l.status IS DISTINCT FROM 'live' THEN PERFORM coreguard.fail('G28', 'this service cannot be ordered now'); END IF;
    IF l.current_version_id IS DISTINCT FROM NEW.version_id THEN PERFORM coreguard.fail('G28', 'this service has changed; please review it again'); END IF;
    SELECT * INTO p FROM partner_orgs WHERE id = l.partner_id;
    gap := public.service_provider_gap(l.partner_id, l.category);
    IF gap IS NOT NULL OR public.service_over_limit(l.partner_id) THEN PERFORM coreguard.fail('G28', 'this provider takes no new orders now'); END IF;
    IF v.vat_rate_bp <> public.company_vat_bp(p.own_tenant_id) THEN
      PERFORM coreguard.fail('G28', 'the provider''s VAT has changed; this service can be ordered again once the listing is updated');
    END IF;
    IF NOT public.service_company_member(NEW.tenant_id, NEW.placed_by) THEN PERFORM coreguard.fail('G28', 'an order is placed by one of the company''s own people'); END IF;
    IF public.tenant_access_state(NEW.tenant_id) <> 'full' THEN PERFORM coreguard.fail('G28', 'a read-only or suspended company places no new orders'); END IF;
    IF NOT EXISTS (SELECT 1 FROM programme_terms x WHERE x.id = NEW.customer_terms_id AND x.role = 'marketplace' AND x.effective_from <= public.colombo_today()) THEN
      PERFORM coreguard.fail('G28', 'an order names the marketplace terms the customer accepted');
    END IF;
    t := public.service_terms_now(l.category);
    IF t.id IS NULL THEN PERFORM coreguard.fail('G28', 'this category has no fee terms'); END IF;
    -- What the order is comes from the listing, the provider and the terms in force, never from the caller.
    NEW.partner_id := l.partner_id;
    NEW.provider_tenant_id := p.own_tenant_id;
    NEW.category := l.category;
    NEW.kind := v.kind;
    NEW.fee_terms_id := t.id;
    NEW.fee_model := t.fee_model;
    NEW.rate_bp := t.rate_bp;
    NEW.self_order := public.partner_shares_member(l.partner_id, NEW.tenant_id);
    NEW.status := CASE WHEN v.kind IN ('fixed', 'subscription') THEN 'awaiting_payment' ELSE 'requested' END;
    NEW.placed_at := now();
    NEW.paid_at := NULL; NEW.started_at := NULL; NEW.due_on := NULL; NEW.delivered_at := NULL; NEW.accepted_at := NULL; NEW.accepted_by := NULL;
    NEW.cancelled_at := NULL; NEW.cancel_asked_at := NULL; NEW.ends_on := NULL; NEW.changes_used := 0;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - '{status,paid_at,started_at,due_on,delivered_at,changes_used,accepted_at,accepted_by,cancelled_at,close_reason,cancel_asked_at,cancel_reason,ends_on}'::text[])
     IS DISTINCT FROM (to_jsonb(OLD) - '{status,paid_at,started_at,due_on,delivered_at,changes_used,accepted_at,accepted_by,cancelled_at,close_reason,cancel_asked_at,cancel_reason,ends_on}'::text[]) THEN
    PERFORM coreguard.fail('G28', 'what was ordered, from whom and at which fee never changes');
  END IF;
  IF NEW.status = OLD.status THEN
    IF OLD.status IN ('accepted', 'cancelled', 'refunded') AND to_jsonb(NEW) <> to_jsonb(OLD) THEN
      PERFORM coreguard.fail('G28', 'a finished order does not change');
    END IF;
    IF NEW.ends_on IS DISTINCT FROM OLD.ends_on AND (OLD.kind <> 'subscription' OR (NEW.ends_on IS NOT NULL AND NEW.ends_on < public.colombo_today())) THEN
      PERFORM coreguard.fail('G28', 'a monthly service ends today or later');
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (CASE OLD.status
      WHEN 'requested' THEN NEW.status IN ('quoted', 'cancelled')
      WHEN 'quoted' THEN NEW.status IN ('requested', 'awaiting_payment', 'cancelled')
      WHEN 'awaiting_payment' THEN NEW.status IN ('paid', 'cancelled')
      WHEN 'paid' THEN NEW.status IN ('in_progress', 'refunded')
      WHEN 'in_progress' THEN NEW.status IN ('delivered', 'refunded')
      WHEN 'delivered' THEN NEW.status IN ('in_progress', 'accepted', 'refunded')
      WHEN 'accepted' THEN NEW.status = 'refunded'
      ELSE false END) THEN
    PERFORM coreguard.fail('G28', format('an order does not go from %s to %s', replace(OLD.status, '_', ' '), replace(NEW.status, '_', ' ')));
  END IF;
  CASE NEW.status
    WHEN 'quoted' THEN
      IF NOT EXISTS (SELECT 1 FROM service_quotes q WHERE q.order_id = NEW.id AND q.kind = 'main' AND q.status = 'sent') THEN
        PERFORM coreguard.fail('G28', 'an order is quoted by sending a quote');
      END IF;
    WHEN 'awaiting_payment' THEN
      IF NOT EXISTS (SELECT 1 FROM service_quotes q WHERE q.order_id = NEW.id AND q.kind = 'main' AND q.status = 'accepted') THEN
        PERFORM coreguard.fail('G28', 'an order waits for payment once its quote is accepted');
      END IF;
    WHEN 'paid' THEN
      IF NOT EXISTS (SELECT 1 FROM service_charges c WHERE c.order_id = NEW.id AND c.seq = 1 AND c.status = 'paid') THEN
        PERFORM coreguard.fail('G28', 'an order is paid when the provider has the whole price');
      END IF;
      NEW.paid_at := now();
      NEW.due_on := coalesce((SELECT q.delivery_on FROM service_quotes q WHERE q.order_id = NEW.id AND q.kind = 'main' AND q.status = 'accepted'),
                             public.colombo_today() + (SELECT x.delivery_days FROM service_listing_versions x WHERE x.id = NEW.version_id));
    WHEN 'in_progress' THEN
      IF OLD.status = 'paid' THEN
        NEW.started_at := now();
      ELSE
        IF NEW.changes_used <> OLD.changes_used + 1 AND NOT EXISTS (SELECT 1 FROM service_disputes d WHERE d.order_id = NEW.id AND d.status = 'decided' AND d.outcome = 'redo') THEN
          PERFORM coreguard.fail('G28', 'work starts again when the customer asks for changes, or a dispute decides it');
        END IF;
        IF NEW.changes_used > (SELECT x.revisions FROM service_listing_versions x WHERE x.id = NEW.version_id) AND NEW.changes_used > OLD.changes_used THEN
          PERFORM coreguard.fail('G28', 'the changes this service includes are used up');
        END IF;
        NEW.delivered_at := NULL;
      END IF;
    WHEN 'delivered' THEN
      NEW.delivered_at := now();
    WHEN 'accepted' THEN
      IF EXISTS (SELECT 1 FROM service_disputes d WHERE d.order_id = NEW.id AND d.status NOT IN ('decided', 'withdrawn')) THEN
        PERFORM coreguard.fail('G28', 'an order in dispute is not accepted');
      END IF;
      IF NEW.accepted_by IS NULL THEN
        IF OLD.delivered_at > now() - make_interval(days => s.accept_after_days) THEN
          PERFORM coreguard.fail('G28', 'an order is accepted by the customer, or by itself after the days it may answer');
        END IF;
      ELSIF NOT public.service_company_member(NEW.tenant_id, NEW.accepted_by) THEN
        PERFORM coreguard.fail('G28', 'an order is accepted by one of the company''s own people');
      END IF;
      NEW.accepted_at := now();
    WHEN 'cancelled' THEN
      IF EXISTS (SELECT 1 FROM service_charges c WHERE c.order_id = NEW.id AND c.paid - c.refunded > 0) THEN
        PERFORM coreguard.fail('G28', 'the provider refunds what was paid before an order is cancelled');
      END IF;
      NEW.cancelled_at := now();
    WHEN 'refunded' THEN
      IF EXISTS (SELECT 1 FROM service_charges c WHERE c.order_id = NEW.id AND c.status = 'paid') THEN
        PERFORM coreguard.fail('G28', 'an order is refunded when every charge paid was given back');
      END IF;
      NEW.cancelled_at := now();
    ELSE NULL;
  END CASE;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_orders ON public.service_orders;
CREATE TRIGGER cg_g28_orders BEFORE INSERT OR UPDATE OR DELETE ON public.service_orders FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_orders();

-- A charge is its source (the version's price or the accepted quote), its VAT and its fee; what is paid comes from the payments.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_charges() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
  v record;
  q record;
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a charge is never deleted'); END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v FROM service_listing_versions WHERE id = o.version_id;
    IF NEW.kind = 'extra' OR o.kind IN ('quote', 'from') THEN
      SELECT * INTO q FROM service_quotes WHERE id = NEW.quote_id;
      IF q.order_id IS DISTINCT FROM NEW.order_id OR q.status IS DISTINCT FROM 'accepted' OR q.kind IS DISTINCT FROM NEW.kind THEN
        PERFORM coreguard.fail('G28', 'this charge comes from a quote the customer accepted');
      END IF;
      NEW.subtotal := q.subtotal; NEW.vat := q.vat;
    ELSE
      IF NEW.quote_id IS NOT NULL OR (o.kind = 'subscription') <> (NEW.kind = 'month') THEN
        PERFORM coreguard.fail('G28', 'this charge comes from the price of the listing');
      END IF;
      NEW.subtotal := v.price; NEW.vat := public.service_share(v.price, v.vat_rate_bp, 10000);
    END IF;
    IF NEW.kind = 'month' AND (NEW.covers_from IS NULL OR NEW.covers_to IS NULL OR NEW.covers_to < NEW.covers_from) THEN
      PERFORM coreguard.fail('G28', 'a month of a service has its days');
    END IF;
    NEW.total := NEW.subtotal + NEW.vat;
    NEW.fee := CASE WHEN o.fee_model = 'percent' THEN public.service_share(NEW.subtotal, o.rate_bp, 10000) ELSE 0 END;
    NEW.paid := 0; NEW.refunded := 0; NEW.status := 'due'; NEW.paid_on := NULL; NEW.invoice_document_id := NULL; NEW.fee_waived_by := NULL; NEW.fee_waive_reason := NULL;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - '{paid,refunded,status,paid_on,invoice_document_id,bill_draft_id,fee,fee_waived_by,fee_waive_reason}'::text[])
     IS DISTINCT FROM (to_jsonb(OLD) - '{paid,refunded,status,paid_on,invoice_document_id,bill_draft_id,fee,fee_waived_by,fee_waive_reason}'::text[]) THEN
    PERFORM coreguard.fail('G28', 'the amounts of a charge never change');
  END IF;
  IF (NEW.fee, NEW.fee_waived_by, NEW.fee_waive_reason) IS DISTINCT FROM (OLD.fee, OLD.fee_waived_by, OLD.fee_waive_reason) THEN
    IF OLD.fee_waived_by IS NOT NULL OR NEW.fee <> 0 OR NOT public.is_bookone_operator(NEW.fee_waived_by) OR coalesce(btrim(NEW.fee_waive_reason), '') = ''
       OR EXISTS (SELECT 1 FROM platform_fee_lines l WHERE l.charge_id = NEW.id) OR EXISTS (SELECT 1 FROM service_refunds r WHERE r.charge_id = NEW.id AND r.fee_credit > 0) THEN
      PERFORM coreguard.fail('G28', 'the fee is fixed when the order is placed; only an operator waives it, with a reason, before it is on a statement');
    END IF;
  END IF;
  IF NEW.invoice_document_id IS DISTINCT FROM OLD.invoice_document_id THEN
    SELECT * INTO d FROM business_documents WHERE id = NEW.invoice_document_id;
    -- Once; an invoice that was voided is issued again.
    IF EXISTS (SELECT 1 FROM business_documents x WHERE x.id = OLD.invoice_document_id AND x.voided_at IS NULL) OR d.tenant_id IS DISTINCT FROM o.provider_tenant_id OR d.document_type IS DISTINCT FROM 'sales_invoice'
       OR d.posted_at IS NULL OR d.voided_at IS NOT NULL OR (d.subtotal, d.tax_total, d.total) IS DISTINCT FROM (NEW.subtotal, NEW.vat, NEW.total) THEN
      PERFORM coreguard.fail('G28', 'the invoice of a charge is a posted sales invoice of the provider''s own company, with the same amounts');
    END IF;
  END IF;
  IF OLD.bill_draft_id IS NOT NULL AND NEW.bill_draft_id IS DISTINCT FROM OLD.bill_draft_id THEN PERFORM coreguard.fail('G28', 'the bill draft of a charge is made once'); END IF;
  SELECT coalesce(sum(amount), 0) INTO NEW.paid FROM service_payments WHERE charge_id = NEW.id;
  SELECT coalesce(sum(amount), 0) INTO NEW.refunded FROM service_refunds WHERE charge_id = NEW.id;
  NEW.paid_on := CASE WHEN NEW.paid >= NEW.total THEN coalesce(OLD.paid_on, (SELECT max(paid_on) FROM service_payments WHERE charge_id = NEW.id)) END;
  IF OLD.status = 'cancelled' AND NEW.paid > OLD.paid THEN NEW.status := 'due'; END IF;
  IF NEW.paid >= NEW.total THEN
    NEW.status := CASE WHEN (SELECT coalesce(sum(amount), 0) FROM service_refunds WHERE charge_id = NEW.id AND kind = 'refund') >= NEW.total THEN 'refunded' ELSE 'paid' END;
  ELSIF NEW.status = 'cancelled' THEN
    IF NEW.paid > NEW.refunded THEN PERFORM coreguard.fail('G28', 'a charge with money on it is refunded, not cancelled'); END IF;
  ELSE
    NEW.status := 'due';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_charges ON public.service_charges;
CREATE TRIGGER cg_g28_charges BEFORE INSERT OR UPDATE OR DELETE ON public.service_charges FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_charges();

-- The order follows its charges.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_charge_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL OR NEW.status = OLD.status THEN RETURN NULL; END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  IF NEW.status = 'paid' THEN
    IF NEW.seq = 1 AND o.status = 'awaiting_payment' THEN
      UPDATE service_orders SET status = 'paid' WHERE id = o.id;
    ELSE
      PERFORM public.service_event(o.id, 'charge_paid', NULL, 'charge_paid:' || NEW.id, NEW.id);
    END IF;
  ELSIF NEW.status = 'refunded' AND o.status IN ('paid', 'in_progress', 'delivered', 'accepted')
        AND NOT EXISTS (SELECT 1 FROM service_charges c WHERE c.order_id = o.id AND c.status = 'paid') THEN
    UPDATE service_charges SET status = 'cancelled' WHERE order_id = o.id AND status = 'due' AND paid = refunded;
    UPDATE service_orders SET status = 'refunded' WHERE id = o.id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_charge_moved ON public.service_charges;
CREATE TRIGGER cg_g28_charge_moved AFTER UPDATE ON public.service_charges FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_charge_moved();

-- Orders: the first charge, the event of every step, and unpaid charges that fall away.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_order_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  v record;
  today date := public.colombo_today();
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v FROM service_listing_versions WHERE id = NEW.version_id;
    IF NEW.status = 'awaiting_payment' THEN
      INSERT INTO service_charges (order_id, seq, kind, covers_from, covers_to, subtotal, vat, total, due_on)
      VALUES (NEW.id, 1, CASE WHEN NEW.kind = 'subscription' THEN 'month' ELSE 'main' END, CASE WHEN NEW.kind = 'subscription' THEN today END,
              CASE WHEN NEW.kind = 'subscription' THEN (today + interval '1 month')::date - 1 END, 1, 0, 1, today + v.unpaid_days);
    END IF;
    PERFORM public.service_event(NEW.id, 'placed');
    RETURN NULL;
  END IF;
  IF NEW.status = OLD.status THEN RETURN NULL; END IF;
  IF NEW.status = 'cancelled' THEN
    UPDATE service_charges SET status = 'cancelled' WHERE order_id = NEW.id AND status = 'due';
    UPDATE service_quotes SET status = 'expired' WHERE order_id = NEW.id AND status = 'sent';
  END IF;
  IF NEW.status IN ('cancelled', 'refunded') THEN PERFORM public.service_access_ends(NEW.id, 'The order was ' || NEW.status || '.'); END IF;
  PERFORM public.service_event(NEW.id, NEW.status, CASE WHEN NEW.status IN ('cancelled', 'refunded') THEN NEW.close_reason END);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_order_moved ON public.service_orders;
CREATE TRIGGER cg_g28_order_moved AFTER INSERT OR UPDATE OF status ON public.service_orders FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_order_moved();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_quotes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
  v record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a quote is never deleted'); END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id FOR UPDATE;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v FROM service_listing_versions WHERE id = o.version_id;
    IF NOT public.partner_member_is(o.partner_id, NEW.created_by, ARRAY['owner', 'admin', 'agent']) THEN
      PERFORM coreguard.fail('G28', 'a quote is sent by one of the provider''s people');
    END IF;
    IF NEW.kind = 'main' AND (o.kind NOT IN ('quote', 'from') OR o.status NOT IN ('requested', 'quoted')) THEN
      PERFORM coreguard.fail('G28', 'this order does not wait for a quote');
    END IF;
    IF NEW.kind = 'extra' AND o.status NOT IN ('paid', 'in_progress') THEN
      PERFORM coreguard.fail('G28', 'extra work is quoted while the order is being worked on');
    END IF;
    IF NEW.version <> coalesce((SELECT max(version) FROM service_quotes WHERE order_id = o.id), 0) + 1 OR NEW.status <> 'sent' OR NEW.valid_until < public.colombo_today() THEN
      PERFORM coreguard.fail('G28', 'a quote is new, open and still valid');
    END IF;
    IF jsonb_typeof(NEW.lines) <> 'array' OR jsonb_array_length(NEW.lines) NOT BETWEEN 1 AND 50
       OR NEW.subtotal <> (SELECT sum((x ->> 'amount')::numeric) FROM jsonb_array_elements(NEW.lines) x)
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.lines) x WHERE (x ->> 'amount')::numeric <= 0 OR coalesce(btrim(x ->> 'description'), '') = '') THEN
      PERFORM coreguard.fail('G28', 'the lines of a quote add up to its amount');
    END IF;
    IF NEW.kind = 'main' AND o.kind = 'from' AND NEW.subtotal < v.price THEN
      PERFORM coreguard.fail('G28', 'a quote is not less than the price the listing starts from');
    END IF;
    -- VAT is the provider's own, on the day of the quote.
    NEW.vat_rate_bp := public.company_vat_bp(o.provider_tenant_id);
    NEW.vat := public.service_share(NEW.subtotal, NEW.vat_rate_bp, 10000);
    NEW.total := NEW.subtotal + NEW.vat;
    NEW.decided_by := NULL; NEW.decided_at := NULL;
    UPDATE service_quotes SET status = 'replaced' WHERE order_id = o.id AND status = 'sent';
    RETURN NEW;
  END IF;
  IF OLD.status <> 'sent' THEN PERFORM coreguard.fail('G28', 'an answered quote never changes'); END IF;
  IF (to_jsonb(NEW) - '{status,decided_by,decided_at,decline_reason}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{status,decided_by,decided_at,decline_reason}'::text[]) THEN
    PERFORM coreguard.fail('G28', 'a quote never changes; send a new one');
  END IF;
  IF NEW.status IN ('accepted', 'declined') THEN
    IF NEW.decided_by IS NULL OR NOT public.service_company_member(o.tenant_id, NEW.decided_by) THEN
      PERFORM coreguard.fail('G28', 'a quote is answered by one of the company''s own people');
    END IF;
    IF NEW.status = 'accepted' AND NEW.valid_until < public.colombo_today() THEN PERFORM coreguard.fail('G28', 'this quote is no longer valid; ask for a new one'); END IF;
    IF NEW.status = 'accepted' AND public.tenant_access_state(o.tenant_id) <> 'full' THEN PERFORM coreguard.fail('G28', 'a read-only or suspended company places no new orders'); END IF;
    NEW.decided_at := now();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_quotes ON public.service_quotes;
CREATE TRIGGER cg_g28_quotes BEFORE INSERT OR UPDATE OR DELETE ON public.service_quotes FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_quotes();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_quote_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  IF TG_OP = 'INSERT' THEN
    IF NEW.kind = 'main' AND o.status = 'requested' THEN
      UPDATE service_orders SET status = 'quoted' WHERE id = o.id;
    ELSE
      PERFORM public.service_event(o.id, CASE WHEN NEW.kind = 'extra' THEN 'extra_quoted' ELSE 'quoted' END);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status = OLD.status THEN RETURN NULL; END IF;
  IF NEW.status = 'accepted' THEN
    INSERT INTO service_charges (order_id, seq, kind, quote_id, subtotal, vat, total, due_on)
    SELECT o.id, coalesce(max(c.seq), 0) + 1, NEW.kind, NEW.id, NEW.subtotal, NEW.vat, NEW.total,
           public.colombo_today() + (SELECT x.unpaid_days FROM service_listing_versions x WHERE x.id = o.version_id)
      FROM service_charges c WHERE c.order_id = o.id;
    IF NEW.kind = 'main' THEN
      UPDATE service_orders SET status = 'awaiting_payment' WHERE id = o.id;
    ELSE
      PERFORM public.service_event(o.id, 'extra_accepted');
    END IF;
  ELSIF NEW.status IN ('declined', 'expired') AND o.status = 'quoted' AND NEW.kind = 'main' THEN
    UPDATE service_orders SET status = 'requested' WHERE id = o.id;
    PERFORM public.service_event(o.id, 'quote_' || NEW.status, NEW.decline_reason);
  ELSIF NEW.status IN ('declined', 'expired') AND o.status <> 'cancelled' THEN
    PERFORM public.service_event(o.id, 'quote_' || NEW.status, NEW.decline_reason);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_quote_moved ON public.service_quotes;
CREATE TRIGGER cg_g28_quote_moved AFTER INSERT OR UPDATE OF status ON public.service_quotes FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_quote_moved();

-- Part 5: the payee is the provider's own verified account; the evidence is the gateway's notice or the provider's own people.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_payments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  c record;
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a payment is never deleted; record a refund'); END IF;
  IF TG_OP = 'UPDATE' THEN
    -- A late gateway notice proves a payment the provider confirmed; the receipt is linked once.
    IF (to_jsonb(NEW) - '{verified_by_gateway,notice_hash,notice_at,receipt_transaction_id}'::text[]) IS DISTINCT FROM (to_jsonb(OLD) - '{verified_by_gateway,notice_hash,notice_at,receipt_transaction_id}'::text[])
       OR (OLD.notice_hash IS NOT NULL AND (NEW.notice_hash, NEW.verified_by_gateway) IS DISTINCT FROM (OLD.notice_hash, OLD.verified_by_gateway))
       OR (OLD.receipt_transaction_id IS NOT NULL AND NEW.receipt_transaction_id IS DISTINCT FROM OLD.receipt_transaction_id) THEN
      PERFORM coreguard.fail('G28', 'a payment never changes');
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO c FROM service_charges WHERE id = NEW.charge_id FOR UPDATE;
  SELECT * INTO o FROM service_orders WHERE id = c.order_id;
  IF NEW.method = 'gateway' THEN
    IF NOT EXISTS (SELECT 1 FROM partner_gateway_accounts g WHERE g.id = NEW.gateway_account_id AND g.partner_id = o.partner_id AND g.status IN ('verified', 'closed')) THEN
      PERFORM coreguard.fail('G28', 'the payee of an order is the provider''s own payment gateway account');
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM partner_payout_accounts a WHERE a.id = NEW.payout_account_id AND a.partner_id = o.partner_id AND a.status IN ('verified', 'replaced')) THEN
    PERFORM coreguard.fail('G28', 'the payee of an order is the provider''s own verified bank account');
  END IF;
  IF NOT NEW.verified_by_gateway AND NOT public.partner_member_is(o.partner_id, NEW.confirmed_by, ARRAY['owner', 'admin', 'finance']) THEN
    PERFORM coreguard.fail('G28', 'a payment is confirmed by the provider''s owner, admin or finance');
  END IF;
  IF NOT NEW.verified_by_gateway AND NEW.method = 'bank_transfer' AND coalesce(btrim(NEW.bank_reference), '') = '' THEN
    PERFORM coreguard.fail('G28', 'a bank transfer is confirmed with its bank reference');
  END IF;
  IF NEW.paid_on > public.colombo_today() OR NEW.paid_on < (o.placed_at AT TIME ZONE 'Asia/Colombo')::date THEN
    PERFORM coreguard.fail('G28', 'a payment is dated from the day of the order to today');
  END IF;
  -- The gateway's own notice is always recorded, however late: the provider then refunds what is too much.
  IF NOT NEW.verified_by_gateway AND (c.status <> 'due' OR o.status IN ('requested', 'quoted', 'cancelled', 'refunded')) THEN
    PERFORM coreguard.fail('G28', 'this charge does not wait for payment');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_payments ON public.service_payments;
CREATE TRIGGER cg_g28_payments BEFORE INSERT OR UPDATE OR DELETE ON public.service_payments FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_payments();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_money_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  c record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  UPDATE service_charges SET paid = paid WHERE id = NEW.charge_id RETURNING * INTO c;
  IF TG_TABLE_NAME = 'service_refunds' THEN
    PERFORM public.service_event(c.order_id, 'refund', 'LKR ' || NEW.amount || ', ' || NEW.reference, NULL, c.id);
  ELSIF c.paid < c.total THEN
    PERFORM public.service_event(c.order_id, 'part_paid', 'LKR ' || NEW.amount || ' received, LKR ' || (c.total - c.paid) || ' still due', NULL, c.id);
  ELSIF c.paid - NEW.amount >= c.total OR c.paid - (SELECT coalesce(sum(amount), 0) FROM service_refunds WHERE charge_id = c.id AND kind = 'overpaid') > c.total THEN
    PERFORM public.service_event(c.order_id, 'paid_too_much', 'LKR ' || (c.paid - c.total) || ' too much', NULL, c.id);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_money_moved ON public.service_payments;
CREATE TRIGGER cg_g28_money_moved AFTER INSERT ON public.service_payments FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_money_moved();
DROP TRIGGER IF EXISTS cg_g28_money_moved ON public.service_refunds;
CREATE TRIGGER cg_g28_money_moved AFTER INSERT ON public.service_refunds FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_money_moved();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_refunds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  c record;
  o record;
  d record;
  b record;
  extra numeric;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a refund is never deleted'); END IF;
  SELECT * INTO c FROM service_charges WHERE id = NEW.charge_id FOR UPDATE;
  SELECT * INTO o FROM service_orders WHERE id = c.order_id;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'credit_document_id') IS DISTINCT FROM (to_jsonb(OLD) - 'credit_document_id')
       OR EXISTS (SELECT 1 FROM business_documents x WHERE x.id = OLD.credit_document_id AND x.voided_at IS NULL) THEN
      PERFORM coreguard.fail('G28', 'a refund never changes');
    END IF;
    SELECT * INTO d FROM business_documents WHERE id = NEW.credit_document_id;
    IF NEW.kind <> 'refund' OR d.tenant_id IS DISTINCT FROM o.provider_tenant_id OR d.document_type IS DISTINCT FROM 'sales_return' OR d.posted_at IS NULL
       -- A credit note works its VAT out from its own subtotal, so on a part of a price it may be a cent off the share of the refund.
       OR d.subtotal IS DISTINCT FROM NEW.subtotal OR abs(d.total - NEW.amount) > 0.02 THEN
      PERFORM coreguard.fail('G28', 'the credit note of a refund is a posted sales return of the provider''s own company, with the same amounts');
    END IF;
    RETURN NEW;
  END IF;
  IF NOT public.partner_member_is(o.partner_id, NEW.confirmed_by, ARRAY['owner', 'admin', 'finance']) OR btrim(NEW.reference) = '' THEN
    PERFORM coreguard.fail('G28', 'a refund is recorded by the provider''s owner, admin or finance, with its reference');
  END IF;
  IF NEW.refunded_on > public.colombo_today() OR NEW.refunded_on < (SELECT min(paid_on) FROM service_payments WHERE charge_id = c.id) THEN
    PERFORM coreguard.fail('G28', 'a refund is dated from the day of the payment to today');
  END IF;
  SELECT coalesce(sum(amount) FILTER (WHERE kind = 'refund'), 0) AS amount, coalesce(sum(subtotal), 0) AS subtotal, coalesce(sum(fee_credit), 0) AS fee,
         coalesce(sum(amount) FILTER (WHERE kind = 'overpaid'), 0) AS extra INTO b FROM service_refunds WHERE charge_id = c.id;
  IF c.paid < c.total OR NEW.kind = 'overpaid' THEN
    -- Too much, or a part of a price that was never paid in full: no sale, so no credit note and no fee.
    extra := CASE WHEN c.paid < c.total THEN c.paid ELSE c.paid - c.total END - b.extra;
    IF NEW.amount > extra THEN PERFORM coreguard.fail('G28', 'a refund is not more than was paid'); END IF;
    NEW.kind := 'overpaid'; NEW.subtotal := 0; NEW.vat := 0; NEW.fee_credit := 0;
  ELSE
    IF NEW.amount > c.total - b.amount THEN PERFORM coreguard.fail('G28', 'a refund is not more than was paid'); END IF;
    -- Shares of the whole refund so far, so several refunds end exactly at the price, its VAT and its fee.
    NEW.subtotal := public.service_share(c.subtotal, round((b.amount + NEW.amount) * 100), round(c.total * 100)) - b.subtotal;
    NEW.vat := NEW.amount - NEW.subtotal;
    NEW.fee_credit := public.service_share(c.fee, round((b.amount + NEW.amount) * 100), round(c.total * 100)) - b.fee;
  END IF;
  NEW.credit_document_id := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_refunds ON public.service_refunds;
CREATE TRIGGER cg_g28_refunds BEFORE INSERT OR UPDATE OR DELETE ON public.service_refunds FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_refunds();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_messages() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  IF NOT (CASE NEW.side WHEN 'customer' THEN EXISTS (SELECT 1 FROM users u WHERE u.id::text = NEW.author_id AND public.service_company_member(o.tenant_id, u.id))
                       WHEN 'provider' THEN public.partner_member_is(o.partner_id, NEW.author_id, ARRAY['owner', 'admin', 'agent', 'finance'])
                       ELSE public.is_bookone_operator(NEW.author_id) END) THEN
    PERFORM coreguard.fail('G28', 'only the company, the provider and BookOne write on an order');
  END IF;
  IF (SELECT confidential FROM service_categories WHERE code = o.category) AND NOT NEW.encrypted THEN
    PERFORM coreguard.fail('G28', 'messages of a confidential category are stored encrypted');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_messages ON public.service_messages;
CREATE TRIGGER cg_g28_messages BEFORE INSERT ON public.service_messages FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_messages();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_reviews() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a review is never deleted'); END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  IF TG_OP = 'INSERT' THEN
    IF o.status <> 'accepted' THEN PERFORM coreguard.fail('G28', 'a review follows an accepted order'); END IF;
    IF NOT public.service_company_member(o.tenant_id, NEW.created_by) THEN PERFORM coreguard.fail('G28', 'a review is written by one of the people of the company that ordered'); END IF;
    IF o.self_order OR EXISTS (SELECT 1 FROM users u JOIN auth_users a ON lower(a.email) = lower(u.email) JOIN partner_members m ON m.user_id = a.id
                                WHERE u.id = NEW.created_by AND m.partner_id = o.partner_id AND m.status = 'active') THEN
      PERFORM coreguard.fail('G28', 'the provider''s own people do not review it');
    END IF;
    IF NOT (SELECT show_ratings FROM service_categories WHERE code = o.category) THEN PERFORM coreguard.fail('G28', 'this category has no reviews'); END IF;
    NEW.tenant_id := o.tenant_id; NEW.partner_id := o.partner_id; NEW.status := 'shown'; NEW.reply := NULL; NEW.replied_by := NULL; NEW.replied_at := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.order_id, NEW.tenant_id, NEW.partner_id, NEW.rating, NEW.body, NEW.again, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.order_id, OLD.tenant_id, OLD.partner_id, OLD.rating, OLD.body, OLD.again, OLD.created_by, OLD.created_at) THEN
    PERFORM coreguard.fail('G28', 'a review never changes');
  END IF;
  IF NEW.reply IS DISTINCT FROM OLD.reply THEN
    IF OLD.reply IS NOT NULL OR NOT public.partner_member_is(OLD.partner_id, NEW.replied_by, ARRAY['owner', 'admin', 'agent']) THEN
      PERFORM coreguard.fail('G28', 'the provider replies to a review once');
    END IF;
    NEW.replied_at := now();
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND (OLD.status = 'removed' OR NOT public.is_bookone_operator(NEW.removed_by) OR coalesce(btrim(NEW.removed_reason), '') = '') THEN
    PERFORM coreguard.fail('G28', 'a review is removed by a BookOne operator, with the reason');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_reviews ON public.service_reviews;
CREATE TRIGGER cg_g28_reviews BEFORE INSERT OR UPDATE OR DELETE ON public.service_reviews FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_reviews();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_disputes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  o record;
  s record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a dispute is never deleted'); END IF;
  SELECT * INTO o FROM service_orders WHERE id = NEW.order_id;
  SELECT * INTO s FROM marketplace_settings WHERE id = 1;
  IF TG_OP = 'INSERT' THEN
    IF NOT public.service_company_member(o.tenant_id, NEW.opened_by) THEN PERFORM coreguard.fail('G28', 'a dispute is opened by one of the company''s own people'); END IF;
    IF o.status NOT IN ('paid', 'in_progress', 'delivered', 'accepted') OR coalesce(o.accepted_at, o.delivered_at, now()) < now() - make_interval(days => s.dispute_days) THEN
      PERFORM coreguard.fail('G28', format('a dispute is about a paid order, within %s days of delivery', s.dispute_days));
    END IF;
    NEW.status := 'open'; NEW.outcome := NULL; NEW.decided_by := NULL; NEW.decided_at := NULL; NEW.provider_reply := NULL; NEW.replied_at := NULL; NEW.provider_agrees_at := NULL;
    NEW.opened_at := now();
    NEW.reply_due_at := public.support_business_add(now(), s.reply_business_days * (SELECT extract(epoch FROM day_end - day_start)::integer / 60 FROM support_settings WHERE id = 1));
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.order_id, NEW.reason, NEW.detail, NEW.opened_by, NEW.opened_at, NEW.reply_due_at) IS DISTINCT FROM (OLD.id, OLD.order_id, OLD.reason, OLD.detail, OLD.opened_by, OLD.opened_at, OLD.reply_due_at)
     OR (OLD.provider_reply IS NOT NULL AND NEW.provider_reply IS DISTINCT FROM OLD.provider_reply) THEN
    PERFORM coreguard.fail('G28', 'what each side said in a dispute never changes');
  END IF;
  IF OLD.status IN ('decided', 'withdrawn') THEN PERFORM coreguard.fail('G28', 'a dispute that ended stays ended'); END IF;
  IF NEW.provider_reply IS DISTINCT FROM OLD.provider_reply THEN
    IF NOT public.partner_member_is(o.partner_id, NEW.replied_by, ARRAY['owner', 'admin', 'agent']) THEN PERFORM coreguard.fail('G28', 'the provider answers a dispute'); END IF;
    NEW.replied_at := now();
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT (CASE OLD.status WHEN 'open' THEN NEW.status IN ('replied', 'in_mediation', 'withdrawn') WHEN 'replied' THEN NEW.status IN ('in_mediation', 'withdrawn')
                           ELSE NEW.status IN ('decided', 'withdrawn') END) THEN
      PERFORM coreguard.fail('G28', format('a dispute does not go from %s to %s', OLD.status, NEW.status));
    END IF;
    IF OLD.status = 'open' AND NEW.status = 'in_mediation' AND OLD.reply_due_at > now() THEN PERFORM coreguard.fail('G28', 'the provider still has time to answer'); END IF;
    IF NEW.status = 'decided' THEN
      IF NOT public.is_bookone_operator(NEW.decided_by) OR NEW.outcome IS NULL OR coalesce(btrim(NEW.outcome_note), '') = '' THEN
        PERFORM coreguard.fail('G28', 'a dispute is decided by a BookOne operator, with the outcome and why');
      END IF;
      NEW.decided_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_disputes ON public.service_disputes;
CREATE TRIGGER cg_g28_disputes BEFORE INSERT OR UPDATE OR DELETE ON public.service_disputes FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_disputes();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_dispute_moved() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.service_event(NEW.order_id, 'dispute_open');
  ELSIF NEW.status <> OLD.status THEN
    PERFORM public.service_event(NEW.order_id, 'dispute_' || NEW.status, NEW.outcome_note);
    IF NEW.status = 'decided' AND NEW.outcome = 'redo' THEN
      UPDATE service_orders SET status = 'in_progress' WHERE id = NEW.order_id AND status = 'delivered';
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_dispute_moved ON public.service_disputes;
CREATE TRIGGER cg_g28_dispute_moved AFTER INSERT OR UPDATE OF status ON public.service_disputes FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_dispute_moved();

-- Part 6: fee statements.
CREATE OR REPLACE FUNCTION public.service_statement_paid(p_statement uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(amount), 0)::numeric(14, 2) FROM platform_fee_payments WHERE statement_id = p_statement
$$;

CREATE OR REPLACE FUNCTION coreguard.trg_g28_fee_statements() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  d record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN PERFORM coreguard.fail('G28', 'a fee statement is never deleted'); END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO d FROM business_documents WHERE id = NEW.document_id;
    IF d.tenant_id IS DISTINCT FROM NEW.billing_tenant_id OR d.document_type IS DISTINCT FROM 'sales_invoice' OR d.posted_at IS NULL OR d.voided_at IS NOT NULL
       OR (d.subtotal, d.tax_total, d.total) IS DISTINCT FROM (NEW.subtotal, NEW.tax_total, NEW.total) THEN
      PERFORM coreguard.fail('G28', 'a fee statement names a posted sales invoice of the platform billing company, with its amounts');
    END IF;
    IF NEW.month >= date_trunc('month', public.colombo_today()::timestamp)::date THEN PERFORM coreguard.fail('G28', 'a fee statement is for a month that ended'); END IF;
    IF NEW.paid <> 0 OR NEW.status <> 'open' THEN PERFORM coreguard.fail('G28', 'a fee statement starts unpaid'); END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'paid' - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'paid' - 'status') THEN PERFORM coreguard.fail('G28', 'a fee statement never changes once issued'); END IF;
  NEW.paid := public.service_statement_paid(NEW.id);
  NEW.status := CASE WHEN NEW.paid >= NEW.total THEN 'paid' ELSE 'open' END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_fee_statements ON public.platform_fee_statements;
CREATE TRIGGER cg_g28_fee_statements BEFORE INSERT OR UPDATE OR DELETE ON public.platform_fee_statements FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_fee_statements();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_fee_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO s FROM platform_fee_statements WHERE id = NEW.statement_id;
  IF s.created_at < now() THEN PERFORM coreguard.fail('G28', 'lines are added to a fee statement only when it is issued'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.service_fees_due(s.partner_id, s.month) f
                  WHERE f.kind = NEW.kind AND f.amount = NEW.amount AND f.month = NEW.month
                    AND (f.charge_id, f.refund_id, f.listing_id) IS NOT DISTINCT FROM (NEW.charge_id, NEW.refund_id, NEW.listing_id)) THEN
    PERFORM coreguard.fail('G28', 'a fee line is a fee, a refund''s credit or a listing fee of this provider that no statement has');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_fee_lines ON public.platform_fee_lines;
CREATE TRIGGER cg_g28_fee_lines BEFORE INSERT ON public.platform_fee_lines FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_fee_lines();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_fee_whole() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  IF NEW.subtotal IS DISTINCT FROM (SELECT sum(amount) FROM platform_fee_lines WHERE statement_id = NEW.id) THEN
    PERFORM coreguard.fail('G28', 'the lines of a fee statement add up to its amount before VAT');
  END IF;
  IF EXISTS (SELECT 1 FROM public.service_fees_due(NEW.partner_id, NEW.month)) THEN
    PERFORM coreguard.fail('G28', 'a fee statement has every fee and credit of the provider up to the month');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_fee_whole ON public.platform_fee_statements;
CREATE CONSTRAINT TRIGGER cg_g28_fee_whole AFTER INSERT ON public.platform_fee_statements DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_fee_whole();

CREATE OR REPLACE FUNCTION coreguard.trg_g28_fee_payments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO s FROM platform_fee_statements WHERE id = NEW.statement_id FOR UPDATE;
  IF NEW.amount > s.total - public.service_statement_paid(s.id) THEN PERFORM coreguard.fail('G28', 'a payment of a fee statement is not more than is due'); END IF;
  IF NOT EXISTS (SELECT 1 FROM settlement_allocations a JOIN business_documents d ON d.transaction_id = a.invoice_transaction_id
                  WHERE d.id = s.document_id AND a.payment_transaction_id = NEW.transaction_id AND a.tenant_id = s.billing_tenant_id AND a.allocated_amount = NEW.amount AND a.voided_at IS NULL) THEN
    PERFORM coreguard.fail('G28', 'a payment of a fee statement names its receipt in the billing company, for the same amount');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cg_g28_fee_payments ON public.platform_fee_payments;
CREATE TRIGGER cg_g28_fee_payments BEFORE INSERT ON public.platform_fee_payments FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_fee_payments();

-- A payment counts at once; when nothing is overdue any more, listings paused for fees go live again.
CREATE OR REPLACE FUNCTION coreguard.trg_g28_fee_paid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, coreguard, pg_temp AS $$
DECLARE
  s record;
  l record;
BEGIN
  IF coreguard.maintenance_reason() IS NOT NULL THEN RETURN NULL; END IF;
  UPDATE platform_fee_statements SET paid = paid WHERE id = NEW.statement_id RETURNING * INTO s;
  IF NOT EXISTS (SELECT 1 FROM platform_fee_statements x WHERE x.partner_id = s.partner_id AND x.status = 'open'
                    AND public.colombo_today() - x.due_date >= (SELECT pause_after_days FROM marketplace_settings WHERE id = 1)) THEN
    FOR l IN SELECT id, category FROM service_listings WHERE partner_id = s.partner_id AND status = 'paused' AND paused_by = 'fees' LOOP
      IF public.service_provider_gap(s.partner_id, l.category) IS NULL THEN UPDATE service_listings SET status = 'live' WHERE id = l.id; END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cg_g28_fee_paid ON public.platform_fee_payments;
CREATE TRIGGER cg_g28_fee_paid AFTER INSERT ON public.platform_fee_payments FOR EACH ROW EXECUTE FUNCTION coreguard.trg_g28_fee_paid();

-- ---------- Access to the books for an order (guard G27; the rest as in 114) ----------

CREATE OR REPLACE FUNCTION public.access_grant_purpose_gap(g public.access_grants) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (g.purpose = 'bookone_support') <> (g.partner_id = public.bookone_partner_id()) THEN
    RETURN 'BookOne''s own access, and only that, is for BookOne support';
  END IF;
  IF g.purpose = 'reseller_admin' THEN
    RETURN 'a reseller manages its client from the Partner Hub, never inside its books';
  END IF;
  IF g.purpose = 'ticket' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.partner_id = g.partner_id
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'ticket access names an open ticket of this company with this partner';
  END IF;
  -- 120: only a service that said it needs access, while the order is worked on and a few days after it is accepted.
  IF g.purpose = 'order' AND NOT EXISTS (
    SELECT 1 FROM service_orders o JOIN service_listing_versions v ON v.id = o.version_id, marketplace_settings s
     WHERE o.id = g.purpose_id AND o.tenant_id = g.tenant_id AND o.partner_id = g.partner_id AND v.access_job IS NOT NULL
       AND (o.status IN ('paid', 'in_progress', 'delivered') OR (o.status = 'accepted' AND o.accepted_at > now() - make_interval(days => s.grant_after_days)))) THEN
    RETURN 'order access names a paid order of this company with this partner, for a service that needs it';
  END IF;
  IF g.purpose = 'support' AND NOT EXISTS (
    SELECT 1 FROM support_links l WHERE l.tenant_id = g.tenant_id AND l.partner_id = g.partner_id AND l.status = 'active') THEN
    RETURN 'support access is for the company''s support partner';
  END IF;
  IF g.purpose = 'bookone_support' AND g.requested_by_kind <> 'system' AND NOT EXISTS (
    SELECT 1 FROM support_tickets t WHERE t.id = g.purpose_id AND t.tenant_id = g.tenant_id AND t.handler = 'bookone'
       AND t.status NOT IN ('resolved', 'closed')) THEN
    RETURN 'BookOne asks for access from an open ticket it is working on';
  END IF;
  RETURN NULL;
END $$;

-- ---------- The daily work ----------

-- Ends the access a company gave for an order: used access is revoked, a request nobody answered lapses.
CREATE OR REPLACE FUNCTION public.service_access_ends(p_order uuid, p_why text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k integer;
BEGIN
  UPDATE access_grants SET status = CASE status WHEN 'active' THEN 'revoked' ELSE 'lapsed' END, ended_at = now(), ended_by = 'system', end_reason = p_why
   WHERE purpose = 'order' AND purpose_id = p_order AND status IN ('active', 'requested');
  GET DIAGNOSTICS k = ROW_COUNT;
  RETURN k;
END $$;

-- Reminders, orders nobody pays, quotes that ran out, delivery nobody answers, the next month of a service, late providers and
-- overdue fees. Everything it does can be run again on the same day.
CREATE OR REPLACE FUNCTION public.service_sweep(p_today date DEFAULT public.colombo_today()) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  s marketplace_settings;
  r record;
  n integer := 0;
  k integer;
  v_days integer;
  v_step text;
BEGIN
  SELECT * INTO s FROM marketplace_settings WHERE id = 1;
  UPDATE service_quotes SET status = 'expired' WHERE status = 'sent' AND valid_until < p_today;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- Unpaid: reminders, then cancelled. A part payment stops it: the provider refunds or the customer pays the rest.
  FOR r IN SELECT o.id, c.id AS charge, c.paid, c.due_on, p_today - (c.created_at AT TIME ZONE 'Asia/Colombo')::date AS days
             FROM service_orders o JOIN service_charges c ON c.order_id = o.id AND c.seq = 1 WHERE o.status = 'awaiting_payment' LOOP
    IF r.due_on < p_today AND r.paid = 0 THEN
      UPDATE service_orders SET status = 'cancelled', close_reason = 'Not paid in time.' WHERE id = r.id;
      n := n + 1;
    ELSE
      SELECT max(d) INTO v_days FROM unnest(s.unpaid_reminder_days) d WHERE d <= r.days;
      IF v_days IS NOT NULL AND public.service_event(r.id, 'unpaid', NULL, 'unpaid:' || r.charge || ':' || v_days, r.charge) THEN n := n + 1; END IF;
    END IF;
  END LOOP;
  -- Later months and extra work that are not paid by their day: both sides are told once.
  FOR r IN SELECT c.id, c.order_id FROM service_charges c JOIN service_orders o ON o.id = c.order_id
            WHERE c.status = 'due' AND c.seq > 1 AND c.due_on < p_today AND o.status IN ('paid', 'in_progress', 'delivered') LOOP
    IF public.service_event(r.order_id, 'charge_overdue', NULL, 'overdue:' || r.id, r.id) THEN n := n + 1; END IF;
  END LOOP;

  -- Delivered and not answered.
  FOR r IN SELECT o.id, o.delivered_at, p_today - (o.delivered_at AT TIME ZONE 'Asia/Colombo')::date AS days FROM service_orders o
            WHERE o.status = 'delivered' AND NOT EXISTS (SELECT 1 FROM service_disputes d WHERE d.order_id = o.id AND d.status NOT IN ('decided', 'withdrawn')) LOOP
    IF r.delivered_at <= now() - make_interval(days => s.accept_after_days) THEN
      UPDATE service_orders SET status = 'accepted' WHERE id = r.id;
      n := n + 1;
    ELSE
      SELECT max(d) INTO v_days FROM unnest(s.accept_reminder_days) d WHERE d <= r.days;
      IF v_days IS NOT NULL AND public.service_event(r.id, 'answer_delivery', NULL, 'delivered:' || r.delivered_at || ':' || v_days) THEN n := n + 1; END IF;
    END IF;
  END LOOP;

  -- Access to the customer's books goes some days after the order is accepted.
  FOR r IN SELECT DISTINCT o.id FROM service_orders o JOIN access_grants g ON g.purpose = 'order' AND g.purpose_id = o.id AND g.status IN ('active', 'requested')
            WHERE o.status = 'accepted' AND o.accepted_at <= now() - make_interval(days => s.grant_after_days) LOOP
    n := n + public.service_access_ends(r.id, 'The order is finished.');
  END LOOP;

  -- A paid order the provider has not started: the customer may cancel for a full refund.
  FOR r IN SELECT o.id FROM service_orders o CROSS JOIN support_settings b
            WHERE o.status = 'paid' AND b.id = 1 AND NOT EXISTS (SELECT 1 FROM service_messages m WHERE m.order_id = o.id AND m.side = 'provider' AND m.created_at > o.paid_at)
              AND public.support_business_add(o.paid_at, s.reply_business_days * (extract(epoch FROM b.day_end - b.day_start)::integer / 60)) < now() LOOP
    IF public.service_event(r.id, 'no_answer', NULL, 'no_answer') THEN n := n + 1; END IF;
  END LOOP;
  FOR r IN SELECT d.id, d.order_id FROM service_disputes d WHERE d.status = 'open' AND d.reply_due_at < now() LOOP
    IF public.service_event(r.order_id, 'dispute_no_reply', NULL, 'dispute_no_reply:' || r.id) THEN n := n + 1; END IF;
  END LOOP;

  -- Monthly services: the next month on its day, until the service ends.
  LOOP
    k := 0;
    FOR r IN SELECT o.id, o.placed_at, o.ends_on, v.unpaid_days, c.seq, c.covers_from, c.covers_to,
                    (SELECT count(*) FROM service_charges x WHERE x.order_id = o.id AND x.kind = 'month')::integer AS months
               FROM service_orders o JOIN service_listing_versions v ON v.id = o.version_id
               JOIN LATERAL (SELECT max(x.seq) AS seq, max(x.covers_from) AS covers_from, max(x.covers_to) AS covers_to FROM service_charges x WHERE x.order_id = o.id AND x.kind = 'month') c ON true
              WHERE o.kind = 'subscription' AND o.status IN ('paid', 'in_progress') AND c.covers_to < p_today AND (o.ends_on IS NULL OR o.ends_on > c.covers_to) LOOP
      -- Counted from the first day, so a service begun on the 31st keeps its day.
      INSERT INTO service_charges (order_id, seq, kind, covers_from, covers_to, subtotal, vat, total, due_on)
      SELECT r.id, (SELECT max(x.seq) FROM service_charges x WHERE x.order_id = r.id) + 1, 'month', r.covers_to + 1, (f.first + make_interval(months => r.months + 1))::date - 1, 1, 0, 1,
             greatest(r.covers_to + 1, p_today) + r.unpaid_days
        FROM (SELECT min(x.covers_from) AS first FROM service_charges x WHERE x.order_id = r.id AND x.kind = 'month') f
      RETURNING order_id INTO r.id;
      PERFORM public.service_event(r.id, 'month_due', NULL, 'month:' || (r.covers_to + 1));
      k := k + 1;
    END LOOP;
    n := n + k;
    EXIT WHEN k = 0;
  END LOOP;
  FOR r IN SELECT o.id, o.status FROM service_orders o WHERE o.kind = 'subscription' AND o.status IN ('paid', 'in_progress') AND o.ends_on < p_today LOOP
    UPDATE service_charges SET status = 'cancelled' WHERE order_id = r.id AND status = 'due' AND paid = 0 AND kind = 'month';
    IF r.status = 'paid' THEN UPDATE service_orders SET status = 'in_progress' WHERE id = r.id; END IF;
    UPDATE service_orders SET status = 'delivered' WHERE id = r.id;
    n := n + 1;
  END LOOP;

  -- Overdue fees.
  FOR r IN SELECT * FROM platform_fee_statements WHERE status = 'open' AND due_date < p_today ORDER BY due_date, id LOOP
    v_days := p_today - r.due_date;
    FOR v_step IN
      SELECT 'reminder_' || max(d) FROM platform_billing_settings b, unnest(b.reminder_days) AS d WHERE b.id = 1 AND d <= v_days HAVING max(d) IS NOT NULL
      UNION ALL SELECT 'paused' WHERE v_days >= s.pause_after_days
      UNION ALL SELECT 'suspended' WHERE v_days >= s.suspend_after_days LOOP
      INSERT INTO platform_fee_events (statement_id, step, days_overdue) VALUES (r.id, v_step, v_days) ON CONFLICT (statement_id, step) DO NOTHING;
      GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
      IF v_step = 'paused' THEN
        UPDATE service_listings SET status = 'paused', paused_by = 'fees', status_reason = 'BookOne''s fees are overdue.' WHERE partner_id = r.partner_id AND status = 'live';
      ELSIF v_step = 'suspended' THEN
        UPDATE partner_roles SET status = 'suspended', decided_by = 'system', decision_reason = 'BookOne''s marketplace fees are long overdue.'
         WHERE partner_id = r.partner_id AND role = 'provider' AND status = 'active';
      END IF;
    END LOOP;
  END LOOP;
  -- A provider that may not sell any more shows nothing.
  UPDATE service_listings l SET status = 'paused', paused_by = 'bookone', status_reason = 'The provider is not live now.'
   WHERE l.status = 'live' AND NOT public.is_service_provider(l.partner_id);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END $$;

-- Platform data: only the platform login reads and writes it (the ERP and the Hub go through the app's own rules).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['marketplace_settings', 'service_categories', 'service_category_terms', 'partner_gateway_accounts', 'service_provider_settings', 'service_listings',
    'service_listing_versions', 'service_orders', 'service_quotes', 'service_charges', 'service_payments', 'service_refunds', 'service_messages', 'service_files', 'service_order_events',
    'service_reviews', 'service_disputes', 'service_company_settings', 'platform_fee_statements', 'platform_fee_lines', 'platform_fee_payments', 'platform_fee_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
