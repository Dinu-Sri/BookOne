import { pgTable, uuid, varchar, timestamp, numeric, integer, uniqueIndex } from 'drizzle-orm/pg-core';
import { tenants } from './tenants';
import { users } from './users';
import { businessDocuments } from './business-documents';

export const salesSettings = pgTable('sales_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id).unique(),
  vatRatePercent: numeric('vat_rate_percent', { precision: 8, scale: 2 }).notNull().default('18'),
  exportVatRatePercent: numeric('export_vat_rate_percent', { precision: 8, scale: 2 }).notNull().default('0'),
  vatRegistered: varchar('vat_registered', { length: 1 }).notNull().default('0'),
  /** '1' (default): delivery fees charged to customers carry VAT like the goods; '0': outside VAT (migration 095). */
  vatOnDelivery: varchar('vat_on_delivery', { length: 1 }).notNull().default('1'),
  taxInvoiceDeptCode: varchar('tax_invoice_dept_code', { length: 40 }).notNull().default('01'),
  /** 'never' (default): the serial continues from the month before; 'monthly' or 'yearly' restart it (migration 110). */
  taxInvoiceSerialReset: varchar('tax_invoice_serial_reset', { length: 20 }).notNull().default('never'),
  defaultSaleChannel: varchar('default_sale_channel', { length: 20 }).notNull().default('local'),
  defaultInvoiceKind: varchar('default_invoice_kind', { length: 20 }).notNull().default('commercial'),
  /** When '1', block sales invoices that would exceed party creditLimit */
  enforceCreditLimit: varchar('enforce_credit_limit', { length: 1 }).notNull().default('0'),
  /** '1' = someone else may pay a customer's invoice (CoreGuard BR-2). */
  allowThirdPartyPayments: varchar('allow_third_party_payments', { length: 1 }).notNull().default('1'),
  /** Empty follows the business sector: on for gems_jewellery and real_estate. */
  requireThirdPartyAttachment: varchar('require_third_party_attachment', { length: 1 }),
  thirdPartyAttachmentSince: timestamp('third_party_attachment_since', { withTimezone: true }),
  /** 0 = edit anytime. Otherwise lock invoice/quote edits after this many days. */
  editLockDays: integer('edit_lock_days').notNull().default(0),
  invoicePrefix: varchar('invoice_prefix', { length: 20 }).notNull().default('INV'),
  invoicePostfix: varchar('invoice_postfix', { length: 20 }).notNull().default(''),
  invoicePad: integer('invoice_pad').notNull().default(4),
  invoiceReset: varchar('invoice_reset', { length: 20 }).notNull().default('monthly'),
  quotePrefix: varchar('quote_prefix', { length: 20 }).notNull().default('QT'),
  quotePostfix: varchar('quote_postfix', { length: 20 }).notNull().default(''),
  quotePad: integer('quote_pad').notNull().default(4),
  quoteReset: varchar('quote_reset', { length: 20 }).notNull().default('monthly'),
  /** Income earned over time (migration 125). Empty account: 2420 on first use. release: button | auto. */
  deferredAccountCode: varchar('deferred_account_code', { length: 20 }),
  deferredRelease: varchar('deferred_release', { length: 10 }).notNull().default('button'),
  deferredMethod: varchar('deferred_method', { length: 10 }).notNull().default('by_month'),
  /** unearned_first | pro_rata */
  deferredCredit: varchar('deferred_credit', { length: 20 }).notNull().default('unearned_first'),
  deferredAutoBy: uuid('deferred_auto_by').references(() => users.id),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const taxInvoiceSequences = pgTable(
  'tax_invoice_sequences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    yearYy: varchar('year_yy', { length: 2 }).notNull(),
    monthMmm: varchar('month_mmm', { length: 3 }).notNull(),
    deptCode: varchar('dept_code', { length: 40 }).notNull(),
    lastSerial: integer('last_serial').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uq: uniqueIndex('tax_invoice_sequences_uq').on(t.tenantId, t.yearYy, t.monthMmm, t.deptCode),
  }),
);

export const salesInvoiceSources = pgTable(
  'sales_invoice_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
    invoiceId: uuid('invoice_id').notNull().references(() => businessDocuments.id),
    salesOrderId: uuid('sales_order_id').notNull().references(() => businessDocuments.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uq: uniqueIndex('sales_invoice_sources_uq').on(t.invoiceId, t.salesOrderId),
  }),
);
