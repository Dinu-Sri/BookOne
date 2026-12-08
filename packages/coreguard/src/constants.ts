/**
 * Shared document definitions (guide Step 3, item 4). The Sentinel (CG-A01/A02/A03) and the backup validator
 * (packages/db/src/archive/remap.ts) both import these, so they agree on what an open AR/AP document is.
 */

/** Sales documents whose balance_due is money the customer owes (increases AR). */
/** `returned_cheque`: a customer's cheque the bank returned; `customer_debit_note`: a charge to a customer (cheque management, migration 074). */
export const AR_INVOICE_TYPES = ['sales_invoice', 'customer_invoice', 'pos_sale', 'returned_cheque', 'customer_debit_note'] as const;
/** Sales documents whose balance_due is credit not yet applied (reduces AR). */
export const AR_CREDIT_TYPES = ['sales_return'] as const;
/** Purchase documents whose balance_due is money owed to the supplier (increases AP). */
export const AP_BILL_TYPES = ['vendor_bill', 'purchase', 'import_purchase'] as const;
/** Purchase documents whose balance_due is supplier credit not yet applied (reduces AP). */
export const AP_CREDIT_TYPES = ['purchase_return'] as const;

export const AR_BALANCE_TYPES = [...AR_INVOICE_TYPES, ...AR_CREDIT_TYPES] as const;
export const AP_BALANCE_TYPES = [...AP_BILL_TYPES, ...AP_CREDIT_TYPES] as const;

/** Document statuses that are not posted (lower case). A posted document also has posted_at and no voided_at. */
export const NON_POSTED_STATUSES = ['draft', 'void', 'rejected', 'pending_approval'] as const;

/** BookOne account types (income accounts use 'revenue'). */
export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;

/** SQL text array literal, e.g. ARRAY['a','b']::text[] (values are fixed constants, not user input). */
export function sqlTextArray(values: readonly string[]): string {
  return `ARRAY[${values.map((v) => `'${v.replace(/'/g, "''")}'`).join(',')}]::text[]`;
}
