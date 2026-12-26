import { boolean, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { accounts } from './accounts';
import { businessDocuments } from './business-documents';
import { tenants } from './tenants';
import { transactions } from './transactions';
import { users } from './users';

/** Foreign currency (migration 126, guard G34; docs/FOREIGN_CURRENCY_DESIGN.md). Rates are LKR for one unit. */
export const fxSettings = pgTable('fx_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  isOn: boolean('is_on').notNull().default(false),
  /** monthly | yearly */
  revalue: varchar('revalue', { length: 10 }).notNull().default('monthly'),
  gainAccountId: uuid('gain_account_id').references(() => accounts.id),
  receivableAccountId: uuid('receivable_account_id').references(() => accounts.id),
  payableAccountId: uuid('payable_account_id').references(() => accounts.id),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const fxRates = pgTable('fx_rates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  currency: varchar('currency', { length: 5 }).notNull(),
  rateDate: varchar('rate_date', { length: 10 }).notNull(),
  rate: numeric('rate', { precision: 18, scale: 6 }).notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** What cleared a foreign document. kind: payment | credit (a credit note, at the document's own rate). */
export const fxSettlements = pgTable('fx_settlements', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').notNull().references(() => businessDocuments.id),
  paymentTransactionId: uuid('payment_transaction_id').notNull().references(() => transactions.id),
  kind: varchar('kind', { length: 10 }).notNull().default('payment'),
  fxAmount: numeric('fx_amount', { precision: 18, scale: 2 }).notNull(),
  rate: numeric('rate', { precision: 18, scale: 6 }).notNull(),
  carryingAmount: numeric('carrying_amount', { precision: 18, scale: 2 }).notNull(),
  cashAmount: numeric('cash_amount', { precision: 18, scale: 2 }).notNull(),
  /** A gain is positive. */
  difference: numeric('difference', { precision: 18, scale: 2 }).notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const fxRevaluations = pgTable('fx_revaluations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  month: varchar('month', { length: 7 }).notNull(),
  currency: varchar('currency', { length: 5 }).notNull(),
  rate: numeric('rate', { precision: 18, scale: 6 }).notNull(),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  reversalTransactionId: uuid('reversal_transaction_id').references(() => transactions.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
});

/** side: receivable | payable. */
export const fxRevaluationLines = pgTable('fx_revaluation_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  revaluationId: uuid('revaluation_id').notNull().references(() => fxRevaluations.id),
  documentId: uuid('document_id').notNull().references(() => businessDocuments.id),
  side: varchar('side', { length: 10 }).notNull(),
  fxOpen: numeric('fx_open', { precision: 18, scale: 2 }).notNull(),
  carrying: numeric('carrying', { precision: 18, scale: 2 }).notNull(),
  value: numeric('value', { precision: 18, scale: 2 }).notNull(),
  difference: numeric('difference', { precision: 18, scale: 2 }).notNull(),
  /** The part this run posted. */
  posted: numeric('posted', { precision: 18, scale: 2 }).notNull(),
});
