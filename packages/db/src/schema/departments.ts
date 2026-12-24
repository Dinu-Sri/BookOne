import { type AnyPgColumn, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';

/** A tag on income and expense lines beside brand and location (docs/DEPARTMENTS_DESIGN.md, migration 115, guard G32). */
export const departments = pgTable('departments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  code: varchar('code', { length: 20 }),
  name: varchar('name', { length: 120 }).notNull(),
  /** One level: a sub-department names its department. */
  parentId: uuid('parent_id').references((): AnyPgColumn => departments.id),
  /** active | archived */
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const departmentSettings = pgTable('department_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  /** off | optional | warn | required. No row: off. */
  mode: varchar('mode', { length: 20 }).notNull().default('off'),
  requiredSince: timestamp('required_since', { withTimezone: true }),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
