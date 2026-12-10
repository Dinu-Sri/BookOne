import { boolean, integer, jsonb, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';
import { locations } from './company-settings';
import { inventoryProducts, inventoryStockDocs } from './inventory';

/**
 * Inventory stocktake, Release A (migration 075, docs/STOCKTAKE_DESIGN.md). Guards: G14 (count hold on stock),
 * G15 (states; baselines, count attempts and events append-only). Nothing here posts stock or money.
 */
export const stocktakeSessions = pgTable('stocktake_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  reference: varchar('reference', { length: 30 }).notNull(),
  /** full | selected | spot */
  countType: varchar('count_type', { length: 12 }).notNull(),
  /** counting | in_review | awaiting_posting | posted | closed | cancelled */
  state: varchar('state', { length: 20 }).notNull().default('counting'),
  /** Null: the stock with no location (migration 076). */
  locationId: uuid('location_id').references(() => locations.id),
  scope: jsonb('scope').notNull().default({}),
  cutOffAt: timestamp('cut_off_at', { withTimezone: true }).defaultNow().notNull(),
  accountingDate: varchar('accounting_date', { length: 10 }).notNull(),
  costingMethod: varchar('costing_method', { length: 20 }).notNull(),
  note: varchar('note', { length: 500 }),
  startedBy: uuid('started_by').references(() => users.id),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  handedOverAt: timestamp('handed_over_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedBy: uuid('closed_by').references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: varchar('cancel_reason', { length: 200 }),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  postedBy: uuid('posted_by').references(() => users.id),
  postingOperationKey: varchar('posting_operation_key', { length: 120 }),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  reversedBy: uuid('reversed_by').references(() => users.id),
  reversalOperationKey: varchar('reversal_operation_key', { length: 120 }),
  reversalReason: varchar('reversal_reason', { length: 500 }),
  /** Release C2: the campaign (several places counted together) this count belongs to (migration 081). */
  campaignId: uuid('campaign_id'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stocktakeHolds = pgTable('stocktake_holds', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionId: uuid('session_id').notNull().references(() => stocktakeSessions.id),
  locationId: uuid('location_id').references(() => locations.id),
  acquiredAt: timestamp('acquired_at', { withTimezone: true }).defaultNow().notNull(),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  releasedBy: uuid('released_by').references(() => users.id),
  releaseReason: varchar('release_reason', { length: 200 }),
});

export const stocktakeLines = pgTable('stocktake_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionId: uuid('session_id').notNull().references(() => stocktakeSessions.id),
  productId: uuid('product_id').references(() => inventoryProducts.id),
  foundDescription: varchar('found_description', { length: 200 }),
  /** expected | found */
  source: varchar('source', { length: 10 }).notNull().default('expected'),
  currentBaseline: integer('current_baseline').notNull().default(1),
  /** open | excluded */
  resolution: varchar('resolution', { length: 12 }).notNull().default('open'),
  excludeReason: varchar('exclude_reason', { length: 200 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stocktakeBaselines = pgTable('stocktake_baselines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  lineId: uuid('line_id').notNull().references(() => stocktakeLines.id),
  revision: integer('revision').notNull(),
  expectedQty: numeric('expected_qty', { precision: 18, scale: 4 }).notNull(),
  takenAt: timestamp('taken_at', { withTimezone: true }).defaultNow().notNull(),
  unitCostEstimate: numeric('unit_cost_estimate', { precision: 18, scale: 2 }).notNull().default('0'),
  /** fifo_layers | product_cost | none */
  costBasis: varchar('cost_basis', { length: 20 }).notNull().default('product_cost'),
});

export const stocktakeCountAttempts = pgTable('stocktake_count_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  lineId: uuid('line_id').notNull().references(() => stocktakeLines.id),
  baselineRevision: integer('baseline_revision').notNull(),
  countedBy: uuid('counted_by').references(() => users.id),
  qtyGood: numeric('qty_good', { precision: 18, scale: 4 }).notNull(),
  qtyDamaged: numeric('qty_damaged', { precision: 18, scale: 4 }).notNull().default('0'),
  blind: boolean('blind').notNull().default(true),
  note: varchar('note', { length: 300 }),
  clientOpId: varchar('client_op_id', { length: 80 }).notNull(),
  observedAt: timestamp('observed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stocktakeEvents = pgTable('stocktake_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionId: uuid('session_id').notNull().references(() => stocktakeSessions.id),
  lineId: uuid('line_id').references(() => stocktakeLines.id),
  actor: uuid('actor').references(() => users.id),
  action: varchar('action', { length: 40 }).notNull(),
  detail: jsonb('detail').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Release B (migration 076): the stock documents a posting wrote. Append-only (G15). */
export const stocktakePostings = pgTable('stocktake_postings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionId: uuid('session_id').notNull().references(() => stocktakeSessions.id),
  stockDocId: uuid('stock_doc_id').notNull().references(() => inventoryStockDocs.id),
  /** difference | damaged_move | write_down */
  purpose: varchar('purpose', { length: 20 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Release B: damaged stock written down to net realisable value (FIFO). Append-only (G15). */
export const stocktakeWriteDowns = pgTable('stocktake_write_downs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionId: uuid('session_id').notNull().references(() => stocktakeSessions.id),
  lineId: uuid('line_id').notNull().references(() => stocktakeLines.id),
  productId: uuid('product_id').notNull().references(() => inventoryProducts.id),
  stockDocId: uuid('stock_doc_id').notNull().references(() => inventoryStockDocs.id),
  qty: numeric('qty', { precision: 18, scale: 4 }).notNull(),
  costTotal: numeric('cost_total', { precision: 18, scale: 2 }).notNull(),
  nrvUnit: numeric('nrv_unit', { precision: 18, scale: 2 }).notNull(),
  nrvTotal: numeric('nrv_total', { precision: 18, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
