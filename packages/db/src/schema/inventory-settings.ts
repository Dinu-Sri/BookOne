import { pgTable, uuid, varchar, timestamp } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';

/** Tenant-level inventory costing and stock controls (P2). */
export const inventorySettings = pgTable('inventory_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id)
    .unique(),
  /** allow | block — block prevents stock movements that would drive qty negative */
  negativeStockPolicy: varchar('negative_stock_policy', { length: 10 }).notNull().default('allow'),
  /** last | average | fifo — master cost + COGS. FIFO consumes oldest lots first. */
  costingMethod: varchar('costing_method', { length: 20 }).notNull().default('last'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * What a new company starts with (owner decision D1, 2026-12-21; docs/ONBOARDING_DESIGN.md). FIFO is one of the cost formulas
 * LKAS 2 allows (paragraphs 23 to 27); last cost is not. The column default stays 'last' because a company with no row has
 * always been read as last cost: changing it would silently revalue existing stock. Every path that creates a company inserts
 * this row instead.
 */
export const NEW_COMPANY_INVENTORY_SETTINGS = { costingMethod: 'fifo', negativeStockPolicy: 'block' } as const;
