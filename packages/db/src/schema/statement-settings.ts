import { boolean, date, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';

/** How a company presents its financial statements (docs/SLFRS18_PRESENTATION_DESIGN.md, migration 119). No row: SLFRS for SMEs. */
export const statementSettings = pgTable('statement_settings', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id),
  /** slfrs_sme | slfrs | slfrs_smaller */
  standard: varchar('standard', { length: 20 }).notNull().default('slfrs_sme'),
  /** First day of the year a company chose to apply SLFRS 18 early. Null: from the first year that begins in 2027. */
  earlyFrom: date('early_from'),
  /** Its main business is lending or investing: BookOne does not present the SLFRS 18 layout for it. */
  financeBusiness: boolean('finance_business').notNull().default(false),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
