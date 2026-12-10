import { integer, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { accounts } from './accounts';
import { users } from './users';
import { parties } from './parties';
import { transactions } from './transactions';
import { businessDocuments } from './business-documents';

/**
 * Withholding tax kept from supplier payments (migration 077, guard G16; docs/WITHHOLDING_TAX_DESIGN.md).
 * One row per payment entry that kept tax. Paid to the IRD when `remittanceTransactionId` is set (once).
 */
export const withholdingDeductions = pgTable('withholding_deductions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  paymentTransactionId: uuid('payment_transaction_id').notNull().references(() => transactions.id),
  partyId: uuid('party_id').notNull().references(() => parties.id),
  documentId: uuid('document_id').notNull().references(() => businessDocuments.id),
  /** The withholding tax payable account the payment credited. */
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  deductedOn: varchar('deducted_on', { length: 10 }).notNull(),
  month: varchar('month', { length: 7 }).notNull(),
  grossAmount: numeric('gross_amount', { precision: 18, scale: 2 }).notNull(),
  rateBp: integer('rate_bp').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  kind: varchar('kind', { length: 120 }),
  certificateNumber: varchar('certificate_number', { length: 30 }).notNull(),
  remittanceTransactionId: uuid('remittance_transaction_id').references(() => transactions.id),
  remittedOn: varchar('remitted_on', { length: 10 }),
  remittanceReference: varchar('remittance_reference', { length: 80 }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
