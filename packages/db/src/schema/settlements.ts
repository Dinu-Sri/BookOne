import { boolean, integer, jsonb, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { accounts } from './accounts';
import { tenants } from './tenants';
import { transactions } from './transactions';
import { users } from './users';

/** Payouts of payment gateways and couriers (migration 123, guard G23; docs/ECOMMERCE_SETTLEMENT_DESIGN.md). */
export const settlementChannels = pgTable('settlement_channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  /** gateway | courier */
  kind: varchar('kind', { length: 10 }).notNull(),
  name: varchar('name', { length: 80 }).notNull(),
  clearingAccountId: uuid('clearing_account_id').notNull().references(() => accounts.id),
  feeAccountId: uuid('fee_account_id').notNull().references(() => accounts.id),
  bankAccountId: uuid('bank_account_id').references(() => accounts.id),
  /** Hundredths of a percent; only to warn. */
  expectedFeeRateBp: integer('expected_fee_rate_bp'),
  feeVatRateBp: integer('fee_vat_rate_bp').notNull().default(0),
  overdueDays: integer('overdue_days').notNull().default(10),
  startsOn: varchar('starts_on', { length: 10 }).notNull(),
  importProfile: jsonb('import_profile'),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** status: draft | posted | reversed | cancelled. */
export const settlementBatches = pgTable('settlement_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  channelId: uuid('channel_id').notNull().references(() => settlementChannels.id),
  reference: varchar('reference', { length: 80 }).notNull(),
  settledOn: varchar('settled_on', { length: 10 }).notNull(),
  bankAccountId: uuid('bank_account_id').notNull().references(() => accounts.id),
  chargesAmount: numeric('charges_amount', { precision: 18, scale: 2 }).notNull().default('0'),
  refundsAmount: numeric('refunds_amount', { precision: 18, scale: 2 }).notNull().default('0'),
  chargebacksAmount: numeric('chargebacks_amount', { precision: 18, scale: 2 }).notNull().default('0'),
  codAmount: numeric('cod_amount', { precision: 18, scale: 2 }).notNull().default('0'),
  feeNet: numeric('fee_net', { precision: 18, scale: 2 }).notNull().default('0'),
  feeVat: numeric('fee_vat', { precision: 18, scale: 2 }).notNull().default('0'),
  feeInvoiceNumber: varchar('fee_invoice_number', { length: 80 }),
  netAmount: numeric('net_amount', { precision: 18, scale: 2 }).notNull(),
  status: varchar('status', { length: 10 }).notNull().default('draft'),
  transactionId: uuid('transaction_id').references(() => transactions.id),
  reversalTransactionId: uuid('reversal_transaction_id').references(() => transactions.id),
  note: varchar('note', { length: 500 }),
  draftedByAgent: varchar('drafted_by_agent', { length: 80 }),
  createdBy: uuid('created_by').references(() => users.id),
  postedBy: uuid('posted_by').references(() => users.id),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** kind: charge | refund | chargeback | cod. */
export const settlementBatchLines = pgTable('settlement_batch_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  batchId: uuid('batch_id').notNull().references(() => settlementBatches.id),
  kind: varchar('kind', { length: 10 }).notNull(),
  sourceTransactionId: uuid('source_transaction_id').references(() => transactions.id),
  reference: varchar('reference', { length: 120 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  isLive: boolean('is_live').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
