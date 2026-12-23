import { defineCheck, s } from '../define';

const WORDS: Record<string, string> = {
  no_number: 'is a tax invoice without a tax invoice number',
  not_the_format: 'has a tax invoice number that is not in the form YYMMM_CODE_SERIAL for its date',
  old_format: 'was given a number in the old form after the company moved to the new one',
  number_used_twice: 'has a tax invoice number that another invoice also has',
  no_date_of_supply: 'is a tax invoice without a date of supply',
};

/**
 * Tax invoices follow gazette 2481/22, Annexure I (migration 110, guard G29): each has a number in the given form, used once, and a date of
 * supply. Numbers in the old form (26JUL_01/1) issued before the company's first new one are kept: an issued number never changes.
 */
export const CG_T06 = defineCheck({
  id: 'CG-T06',
  revision: 1,
  title: 'Tax invoice without a proper number or date of supply',
  explain:
    'A tax invoice needs its own number in the form YYMMM_CODE_SERIAL (gazette 2481/22) and a date of supply. The buyer may not be able to claim the VAT without them.',
  remediation: 'Open the invoice. Credit it and post it again; an issued number is never changed by hand.',
  area: 'tax',
  severity: 'high',
  scope: 'tenant',
  cadence: 'full',
  sql: `WITH d AS (
  SELECT b.id, b.document_number, b.tax_invoice_number AS number, b.issue_date, b.delivery_date, b.created_at,
         coalesce(b.tax_invoice_number ~ '^[0-9]{2}[A-Z]{3}_[^/]+/[0-9]+$', false) AS old_form
    FROM business_documents b
   WHERE b.tenant_id = $1 AND b.document_type IN ('sales_invoice', 'pos_sale') AND b.invoice_kind = 'tax_invoice' AND b.transaction_id IS NOT NULL
), first_new AS (
  SELECT min(created_at) AS at FROM d WHERE number IS NOT NULL AND NOT old_form
)
SELECT document_number, 'no_number' AS problem FROM d WHERE number IS NULL
UNION ALL
SELECT document_number, 'not_the_format' FROM d WHERE number IS NOT NULL AND NOT old_form AND NOT coreguard.tax_invoice_number_ok(number, issue_date)
UNION ALL
SELECT document_number, 'old_format' FROM d, first_new WHERE old_form AND d.created_at > first_new.at
UNION ALL
SELECT document_number, 'number_used_twice' FROM d WHERE number IN (SELECT number FROM d WHERE number IS NOT NULL GROUP BY number HAVING count(*) > 1)
UNION ALL
SELECT document_number, 'no_date_of_supply' FROM d WHERE number IS NOT NULL AND NOT old_form AND delivery_date IS NULL`,
  subjectKey: (row) => `${s(row.document_number)}:${s(row.problem)}`,
  toFinding: (row) => ({
    subject: { document: s(row.document_number), problem: s(row.problem) },
    message: `${s(row.document_number)} ${WORDS[s(row.problem)]}.`,
  }),
});
