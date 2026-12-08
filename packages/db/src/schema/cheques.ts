import { integer, numeric, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';
import { parties } from './parties';
import { accounts } from './accounts';
import { transactions } from './transactions';
import { businessDocuments } from './business-documents';

/**
 * Cheques received from customers (migration 074, guard G13; docs/CHEQUE_MANAGEMENT_DESIGN.md).
 * status: pending | deposited | dishonoured | cancelled. A post-dated cheque posts nothing until it is deposited.
 */
export const cheques = pgTable('cheques', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  direction: varchar('direction', { length: 10 }).notNull().default('received'),
  partyId: uuid('party_id').notNull().references(() => parties.id),
  chequeNumber: varchar('cheque_number', { length: 30 }).notNull(),
  bankName: varchar('bank_name', { length: 120 }).notNull(),
  branch: varchar('branch', { length: 120 }),
  chequeDate: varchar('cheque_date', { length: 10 }).notNull(),
  receivedOn: varchar('received_on', { length: 10 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  forDocumentId: uuid('for_document_id').references(() => businessDocuments.id),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  depositAccountId: uuid('deposit_account_id').references(() => accounts.id),
  depositedOn: varchar('deposited_on', { length: 10 }),
  receiptTransactionIds: uuid('receipt_transaction_ids').array(),
  dishonouredOn: varchar('dishonoured_on', { length: 10 }),
  dishonourReason: varchar('dishonour_reason', { length: 200 }),
  dishonourTransactionId: uuid('dishonour_transaction_id').references(() => transactions.id),
  returnedDocumentId: uuid('returned_document_id').references(() => businessDocuments.id),
  cancelledOn: varchar('cancelled_on', { length: 10 }),
  cancelReason: varchar('cancel_reason', { length: 200 }),
  note: varchar('note', { length: 500 }),
  recordedByAgent: varchar('recorded_by_agent', { length: 80 }),
  createdBy: uuid('created_by').references(() => users.id),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
