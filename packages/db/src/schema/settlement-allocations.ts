import { type AnyPgColumn, pgTable, uuid, varchar, timestamp, numeric } from 'drizzle-orm/pg-core';
import { parties } from './parties';
import { tenants } from './tenants';
import { transactions } from './transactions';

export const settlementAllocations = pgTable('settlement_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  paymentTransactionId: uuid('payment_transaction_id').notNull().references(() => transactions.id),
  invoiceTransactionId: uuid('invoice_transaction_id').notNull().references(() => transactions.id),
  allocatedAmount: numeric('allocated_amount', { precision: 18, scale: 2 }).notNull(),
  /** CoreGuard Step 8. Empty on rows from before guard G11. */
  operationKey: varchar('operation_key', { length: 80 }),
  payerPartyId: uuid('payer_party_id').references(() => parties.id),
  debtorPartyId: uuid('debtor_party_id').references(() => parties.id),
  thirdParty: varchar('third_party', { length: 1 }).notNull().default('0'),
  thirdPartyReason: varchar('third_party_reason', { length: 30 }),
  thirdPartyNote: varchar('third_party_note', { length: 500 }),
  thirdPartyReference: varchar('third_party_reference', { length: 120 }),
  thirdPartyAttachmentId: uuid('third_party_attachment_id'),
  /** This row undoes another one. The amount stays positive. */
  reversesAllocationId: uuid('reverses_allocation_id').references((): AnyPgColumn => settlementAllocations.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
});
