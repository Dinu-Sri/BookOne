import { pgTable, uuid, varchar, timestamp, text, jsonb, bigint, integer, primaryKey } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';
import { brands, locations } from './company-settings';
import { inventoryProducts } from './inventory';

export const commerceConnections = pgTable('commerce_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id),
  name: varchar('name', { length: 120 }).notNull(),
  kind: varchar('kind', { length: 40 }).notNull(),
  environment: varchar('environment', { length: 20 }).notNull(),
  locationId: uuid('location_id').references(() => locations.id),
  /** The brand this channel sells for (migration 089). Set before its first posted order; its location is that brand's (G25). */
  brandId: uuid('brand_id').references(() => brands.id),
  currency: varchar('currency', { length: 5 }).notNull().default('LKR'),
  postingMode: varchar('posting_mode', { length: 20 }).notNull().default('preview'),
  inboundPaused: varchar('inbound_paused', { length: 1 }).notNull().default('0'),
  outboundPaused: varchar('outbound_paused', { length: 1 }).notNull().default('0'),
  oversellPolicy: varchar('oversell_policy', { length: 20 }).notNull().default('review'),
  reservationMode: varchar('reservation_mode', { length: 20 }).notNull().default('disabled'),
  matchingPolicy: varchar('matching_policy', { length: 40 }).notNull().default('sku'),
  taxMode: varchar('tax_mode', { length: 40 }).notNull().default('domestic_inclusive'),
  /** Where paid orders are settled: default account, per-method accounts, methods seen. */
  paymentSettingsJson: jsonb('payment_settings').notNull().default({}),
  /** Channel settings (WP1): safetyBuffer, allowBackorder, timezone, publishAllMapped. */
  channelSettingsJson: jsonb('channel_settings').notNull().default({}),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  lastCatalogSyncAt: timestamp('last_catalog_sync_at', { withTimezone: true }),
  lastStockSyncAt: timestamp('last_stock_sync_at', { withTimezone: true }),
  lastOrderSyncAt: timestamp('last_order_sync_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
});

export const commerceCredentials = pgTable('commerce_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id),
  prefix: varchar('prefix', { length: 16 }).notNull(),
  secretHash: varchar('secret_hash', { length: 64 }).notNull(),
  scopes: text('scopes').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  rotatedFromId: uuid('rotated_from_id'),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceProductMappings = pgTable('commerce_product_mappings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  bookoneProductId: uuid('bookone_product_id')
    .notNull()
    .references(() => inventoryProducts.id),
  sku: varchar('sku', { length: 80 }).notNull(),
  externalProductId: varchar('external_product_id', { length: 80 }).notNull(),
  externalVariantId: varchar('external_variant_id', { length: 80 }).notNull().default(''),
  status: varchar('status', { length: 20 }).notNull().default('mapped'),
  optedInFields: text('opted_in_fields').notNull().default('sku,name,unit'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceOrders = pgTable('commerce_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  externalId: varchar('external_id', { length: 80 }).notNull(),
  status: varchar('status', { length: 40 }).notNull(),
  reviewReason: text('review_reason'),
  currency: varchar('currency', { length: 5 }).notNull().default('LKR'),
  total: varchar('total', { length: 32 }).notNull(),
  payloadHash: varchar('payload_hash', { length: 64 }).notNull(),
  snapshotJson: jsonb('snapshot_json').notNull(),
  /** BookOne's price quote for a website order (migration 089). Written once (G25); CG-C01 holds the invoice to it. */
  quoteJson: jsonb('quote_json'),
  sourceVersion: varchar('source_version', { length: 80 }),
  sourceTimezone: varchar('source_timezone', { length: 80 }),
  placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
  documentId: uuid('document_id'),
  documentNumber: varchar('document_number', { length: 50 }),
  /** Account the paid order was settled into; null = left open in receivables. */
  settlementAccountCode: varchar('settlement_account_code', { length: 20 }),
  /** Staff fulfilment: confirmed/dispatched/delivered, shipments with courier and tracking. */
  fulfilmentJson: jsonb('fulfilment').notNull().default({}),
  lastEventId: uuid('last_event_id'),
  lastAppliedVersion: varchar('last_applied_version', { length: 80 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceOrderLines = pgTable('commerce_order_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  orderId: uuid('order_id')
    .notNull()
    .references(() => commerceOrders.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  externalLineId: varchar('external_line_id', { length: 80 }).notNull(),
  sku: varchar('sku', { length: 80 }).notNull(),
  bookoneProductId: uuid('bookone_product_id'),
  quantity: varchar('quantity', { length: 32 }).notNull(),
  unitPrice: varchar('unit_price', { length: 32 }).notNull(),
  taxAmount: varchar('tax_amount', { length: 32 }).notNull().default('0'),
  discountAmount: varchar('discount_amount', { length: 32 }).notNull().default('0'),
  restockedQty: varchar('restocked_qty', { length: 32 }).notNull().default('0'),
  refundedAmount: varchar('refunded_amount', { length: 32 }).notNull().default('0'),
});

export const commerceOrderEvents = pgTable('commerce_order_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  orderId: uuid('order_id')
    .notNull()
    .references(() => commerceOrders.id),
  externalEventId: varchar('external_event_id', { length: 80 }).notNull(),
  kind: varchar('kind', { length: 40 }).notNull(),
  status: varchar('status', { length: 20 }).notNull(),
  sourceVersion: varchar('source_version', { length: 80 }),
  effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
  amount: varchar('amount', { length: 32 }),
  restock: varchar('restock', { length: 1 }).notNull().default('0'),
  payloadJson: jsonb('payload_json').notNull(),
  resultJson: jsonb('result_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceRefunds = pgTable('commerce_refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  orderId: uuid('order_id')
    .notNull()
    .references(() => commerceOrders.id),
  externalRefundId: varchar('external_refund_id', { length: 80 }).notNull(),
  amount: varchar('amount', { length: 32 }).notNull(),
  restock: varchar('restock', { length: 1 }).notNull().default('0'),
  documentId: uuid('document_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceIdempotency = pgTable(
  'commerce_idempotency',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => commerceConnections.id),
    idempotencyKey: varchar('idempotency_key', { length: 80 }).notNull(),
    payloadHash: varchar('payload_hash', { length: 64 }).notNull(),
    orderId: uuid('order_id'),
    receiptJson: jsonb('receipt_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.tenantId, t.connectionId, t.idempotencyKey] }),
  }),
);

export const commerceOutbox = pgTable('commerce_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  revision: bigint('revision', { mode: 'number' }).notNull(),
  kind: varchar('kind', { length: 40 }).notNull(),
  productId: uuid('product_id'),
  sku: varchar('sku', { length: 80 }),
  payloadJson: jsonb('payload_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceCheckpoints = pgTable('commerce_checkpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  kind: varchar('kind', { length: 40 }).notNull(),
  cursor: text('cursor'),
  lastRevision: bigint('last_revision', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceActivity = pgTable('commerce_activity', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id').references(() => commerceConnections.id),
  actorUserId: uuid('actor_user_id'),
  action: varchar('action', { length: 80 }).notNull(),
  entity: varchar('entity', { length: 80 }).notNull(),
  entityId: uuid('entity_id'),
  detailJson: jsonb('detail_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commerceMappingProposals = pgTable('commerce_mapping_proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id),
  origin: varchar('origin', { length: 20 }).notNull().default('agent'),
  status: varchar('status', { length: 20 }).notNull().default('proposed'),
  expectedRevision: integer('expected_revision').notNull().default(1),
  itemsJson: jsonb('items_json').notNull(),
  receiptJson: jsonb('receipt_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commercePublishClaims = pgTable('commerce_publish_claims', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  bookoneProductId: uuid('bookone_product_id')
    .notNull()
    .references(() => inventoryProducts.id),
  sku: varchar('sku', { length: 80 }).notNull(),
  claimKey: varchar('claim_key', { length: 120 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('claimed'),
  externalProductId: varchar('external_product_id', { length: 80 }).notNull().default(''),
  externalVariantId: varchar('external_variant_id', { length: 80 }).notNull().default(''),
  issue: text('issue'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Stock held for a web order before it posts (COD / bank transfer). Active
 * commitments reduce `available` for every channel and for POS when negative
 * stock is blocked.
 */
export const commerceStockCommitments = pgTable('commerce_stock_commitments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  /** Null for a reservation hold (WP3). */
  orderId: uuid('order_id').references(() => commerceOrders.id),
  reservationId: uuid('reservation_id'),
  /** Reservation holds stop counting at this time. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  productId: uuid('product_id').notNull(),
  locationId: uuid('location_id'),
  quantity: varchar('quantity', { length: 32 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Products published to a sales channel (WP1 C1). Linked (mapped) products also count as published. */
export const commerceChannelProducts = pgTable(
  'commerce_channel_products',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => commerceConnections.id),
    productId: uuid('product_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.connectionId, t.productId] }) }),
);

/** WP2: price lists (a channel sells at its list; customer-group lists for group pricing). */
export const priceLists = pgTable('price_lists', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  name: varchar('name', { length: 120 }).notNull(),
  currency: varchar('currency', { length: 5 }).notNull().default('LKR'),
  /** e.g. retail, wholesale, school, artist. Null = a general list. */
  customerGroup: varchar('customer_group', { length: 40 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
});

/** WP2: one product's price on a list. Null price = the BookOne sell price. */
export const priceListItems = pgTable(
  'price_list_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id),
    productId: uuid('product_id').notNull(),
    price: varchar('price', { length: 32 }),
    compareAtPrice: varchar('compare_at_price', { length: 32 }),
    salePrice: varchar('sale_price', { length: 32 }),
    saleStartsAt: timestamp('sale_starts_at', { withTimezone: true }),
    saleEndsAt: timestamp('sale_ends_at', { withTimezone: true }),
    /** [{"minQty":"6","price":"1050.00"}] */
    tiers: jsonb('tiers').notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
);

/** WP3: a checkout's stock hold. Lines: [{sku, productId, quantity, status, available}]. */
export const commerceReservations = pgTable('commerce_reservations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  externalId: varchar('external_id', { length: 120 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  locationId: uuid('location_id'),
  partial: varchar('partial', { length: 1 }).notNull().default('0'),
  lines: jsonb('lines').notNull().default([]),
  orderId: uuid('order_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** WP4: an HTTPS endpoint that receives change-feed items. */
export const commerceWebhooks = pgTable('commerce_webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  url: varchar('url', { length: 500 }).notNull(),
  kinds: jsonb('kinds').notNull().default([]),
  secretEnc: text('secret_enc').notNull(),
  previousSecretEnc: text('previous_secret_enc'),
  previousExpiresAt: timestamp('previous_expires_at', { withTimezone: true }),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  lastRevision: bigint('last_revision', { mode: 'number' }).notNull().default(0),
  failingSince: timestamp('failing_since', { withTimezone: true }),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
});

export const commerceWebhookDeliveries = pgTable('commerce_webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  webhookId: uuid('webhook_id')
    .notNull()
    .references(() => commerceWebhooks.id),
  itemId: varchar('item_id', { length: 80 }).notNull(),
  revision: bigint('revision', { mode: 'number' }).notNull().default(0),
  kind: varchar('kind', { length: 40 }).notNull(),
  body: text('body').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
  firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }),
  lastStatusCode: integer('last_status_code'),
  lastError: text('last_error'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** WP6: a website customer linked to a BookOne party. */
export const commerceCustomers = pgTable('commerce_customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  channelCustomerId: varchar('channel_customer_id', { length: 120 }).notNull(),
  partyId: uuid('party_id'),
  name: varchar('name', { length: 200 }).notNull(),
  email: varchar('email', { length: 200 }),
  phone: varchar('phone', { length: 60 }),
  addresses: jsonb('addresses').notNull().default([]),
  marketingOptIn: varchar('marketing_opt_in', { length: 1 }).notNull().default('0'),
  customerGroup: varchar('customer_group', { length: 40 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** WP7: API call log per connection. */
export const commerceApiCalls = pgTable('commerce_api_calls', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id),
  connectionId: uuid('connection_id')
    .notNull()
    .references(() => commerceConnections.id),
  keyPrefix: varchar('key_prefix', { length: 20 }),
  method: varchar('method', { length: 10 }).notNull(),
  path: varchar('path', { length: 300 }).notNull(),
  status: integer('status').notNull(),
  durationMs: integer('duration_ms').notNull().default(0),
  requestId: varchar('request_id', { length: 60 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
