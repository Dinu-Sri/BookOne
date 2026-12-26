import { boolean, integer, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { accounts } from './accounts';
import { businessDocumentLines, businessDocuments } from './business-documents';
import { departments } from './departments';
import { parties } from './parties';
import { tenants } from './tenants';
import { transactions } from './transactions';
import { users } from './users';

/** Income billed up front, one row per invoice line earned over time (migration 125, guard G21; docs/DEFERRED_REVENUE_DESIGN.md). */
export const deferredRevenueSchedules = pgTable('deferred_revenue_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').notNull().references(() => businessDocuments.id),
  documentLineId: uuid('document_line_id').notNull().references(() => businessDocumentLines.id),
  partyId: uuid('party_id').notNull().references(() => parties.id),
  incomeAccountId: uuid('income_account_id').notNull().references(() => accounts.id),
  deferralAccountId: uuid('deferral_account_id').notNull().references(() => accounts.id),
  departmentId: uuid('department_id').references(() => departments.id),
  firstMonth: varchar('first_month', { length: 7 }).notNull(),
  months: integer('months').notNull(),
  /** by_month | by_day */
  method: varchar('method', { length: 10 }).notNull().default('by_month'),
  /** Without VAT. */
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  reversalTransactionId: uuid('reversal_transaction_id').references(() => transactions.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** kind: release (a month became income) | credit (a credit note took it back). */
export const deferredRevenueReleases = pgTable('deferred_revenue_releases', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  scheduleId: uuid('schedule_id').notNull().references(() => deferredRevenueSchedules.id),
  kind: varchar('kind', { length: 10 }).notNull().default('release'),
  month: varchar('month', { length: 7 }).notNull(),
  /** The month the entry is in. */
  runMonth: varchar('run_month', { length: 7 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  transactionId: uuid('transaction_id').notNull().references(() => transactions.id),
  creditDocumentId: uuid('credit_document_id').references(() => businessDocuments.id),
  isLive: boolean('is_live').notNull().default(true),
  reversalTransactionId: uuid('reversal_transaction_id').references(() => transactions.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
