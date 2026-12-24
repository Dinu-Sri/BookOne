import { z } from 'zod';
import { OPERATION_KEY_MESSAGE } from '@/lib/coreguard-error-map';

const accountRefSchema = z.object({
  kind: z.enum(['code', 'subType']),
  value: z.string().min(1, 'Account value is required'),
});

export const baseEntrySchema = z.object({
  /** Made when the form opens (useOperationKey); the same entry is saved once. */
  operationKey: z.string({ error: OPERATION_KEY_MESSAGE }).min(16, OPERATION_KEY_MESSAGE).max(80),
  party: z.string().min(1, 'Party name is required').max(255),
  description: z.string().min(1, 'Description is required').max(1000),
  amount: z.number().positive('Amount must be positive'),
  currency: z.string().max(5).default('LKR'),
  paymentMethod: z.enum(['Cash', 'Bank', 'Card', 'Online', 'Credit']),
  paymentAccount: accountRefSchema,
  brandId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  /** Set by the Simple Entry form: the company's department setting can then stop the entry. */
  departmentRule: z.enum(['ask', 'left_out']).optional(),
  /** personal | business — sole prop / personal workspaces */
  bookDomain: z.enum(['personal', 'business']).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  receiptRef: z.string().max(500).optional(),
  /** Bypass possible double-post warning vs commercial documents */
  forceDuplicate: z.boolean().optional(),
});

export const moneyInSchema = baseEntrySchema.extend({
  direction: z.literal('money_in'),
  moneyInType: z.enum(['customer_payment', 'new_sale', 'owner_contribution', 'loan_received']),
  invoiceRef: z.string().max(100).optional(),
  categoryOverride: z.string().max(20).optional(),
});

export const moneyOutSchema = baseEntrySchema.extend({
  direction: z.literal('money_out'),
  categoryOverride: z.string().max(20).optional(),
});

export const moveMoneySchema = baseEntrySchema.extend({
  direction: z.literal('move_money'),
  fromAccount: accountRefSchema,
  toAccount: accountRefSchema,
  categoryOverride: z.string().max(20).optional(),
});

export const invoiceBillSchema = baseEntrySchema.extend({
  direction: z.literal('invoice_bill'),
  invoiceType: z.enum(['customer_invoice', 'vendor_bill']),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  categoryOverride: z.string().max(20).optional(),
});

export const entrySchema = z.discriminatedUnion('direction', [
  moneyInSchema,
  moneyOutSchema,
  moveMoneySchema,
  invoiceBillSchema,
]);

export type EntryInput = z.infer<typeof entrySchema>;
