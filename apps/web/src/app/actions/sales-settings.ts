'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  TAX_INVOICE_CODE_RULE,
  TAX_INVOICE_SERIAL_RESETS,
  isTaxInvoiceCode,
  taxInvoiceCode,
  type TaxInvoiceSerialReset,
} from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, db, eq, isNull, salesSettings, withTenantContext } from '@bookone/db';
import { assertPermission, requireWriteOrRedirect } from '@/lib/access';
import { AttachmentRuleError, changeAttachmentRule, loadThirdPartyRules } from '@/lib/third-party';

/** VAT settings live in Tax → VAT settings from v2.66.0 and are saved on their own (saveVatSettingsFromForm). */
const vatSchema = z.object({
  vatRatePercent: z.number().min(0).max(100),
  exportVatRatePercent: z.number().min(0).max(100),
  vatRegistered: z.boolean(),
  taxInvoiceDeptCode: z.string().refine(isTaxInvoiceCode),
  taxInvoiceSerialReset: z.enum(TAX_INVOICE_SERIAL_RESETS),
  /** Delivery fees charged to customers carry VAT (migration 095; default yes). */
  vatOnDelivery: z.boolean(),
});

/** Sales settings never write the VAT columns: a form without them must not switch VAT registration off. */
const schema = z.object({
  defaultSaleChannel: z.enum(['local', 'export']),
  defaultInvoiceKind: z.enum(['commercial', 'tax_invoice']),
  enforceCreditLimit: z.boolean(),
  allowThirdPartyPayments: z.boolean(),
  /** 'sector' follows the business type in Company details. */
  requireThirdPartyAttachment: z.enum(['sector', 'yes', 'no']),
  editLockDays: z.number().int().min(0).max(3650),
  invoicePrefix: z.string().max(20).optional(),
  invoicePostfix: z.string().max(20).optional(),
  invoicePad: z.number().int().min(2).max(8).optional(),
  invoiceReset: z.enum(['monthly', 'yearly', 'never']).optional(),
  quotePrefix: z.string().max(20).optional(),
  quotePostfix: z.string().max(20).optional(),
  quotePad: z.number().int().min(2).max(8).optional(),
  quoteReset: z.enum(['monthly', 'yearly', 'never']).optional(),
  /** Income earned over time (docs/DEFERRED_REVENUE_DESIGN.md section 12). */
  deferredRelease: z.enum(['button', 'auto']),
  deferredMethod: z.enum(['by_month', 'by_day']),
  deferredCredit: z.enum(['unearned_first', 'pro_rata']),
  deferredAccountCode: z.string().trim().max(20),
});

export interface SalesSettingsRow {
  vatRatePercent: number;
  exportVatRatePercent: number;
  vatRegistered: boolean;
  taxInvoiceDeptCode: string;
  taxInvoiceSerialReset: TaxInvoiceSerialReset;
  vatOnDelivery: boolean;
  defaultSaleChannel: string;
  defaultInvoiceKind: string;
  enforceCreditLimit: boolean;
  allowThirdPartyPayments: boolean;
  requireThirdPartyAttachment: 'sector' | 'yes' | 'no';
  editLockDays: number;
  invoicePrefix: string;
  invoicePostfix: string;
  invoicePad: number;
  invoiceReset: string;
  quotePrefix: string;
  quotePostfix: string;
  quotePad: number;
  quoteReset: string;
  deferredRelease: 'button' | 'auto';
  deferredMethod: 'by_month' | 'by_day';
  deferredCredit: 'unearned_first' | 'pro_rata';
  deferredAccountCode: string;
}

const DEFAULTS: SalesSettingsRow = {
  vatRatePercent: 18,
  exportVatRatePercent: 0,
  vatRegistered: false,
  taxInvoiceDeptCode: '01',
  taxInvoiceSerialReset: 'never',
  vatOnDelivery: true,
  defaultSaleChannel: 'local',
  defaultInvoiceKind: 'commercial',
  enforceCreditLimit: false,
  allowThirdPartyPayments: true,
  requireThirdPartyAttachment: 'sector',
  editLockDays: 0,
  invoicePrefix: 'INV',
  invoicePostfix: '',
  invoicePad: 4,
  invoiceReset: 'monthly',
  quotePrefix: 'QT',
  quotePostfix: '',
  quotePad: 4,
  quoteReset: 'monthly',
  deferredRelease: 'button',
  deferredMethod: 'by_month',
  deferredCredit: 'unearned_first',
  deferredAccountCode: '',
};

export async function getSalesSettings(): Promise<SalesSettingsRow> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [row] = await db()
      .select()
      .from(salesSettings)
      .where(eq(salesSettings.tenantId, user.tenantId))
      .limit(1);
    if (!row) return { ...DEFAULTS };
    return {
      vatRatePercent: Number(row.vatRatePercent),
      exportVatRatePercent: Number(row.exportVatRatePercent),
      vatRegistered: row.vatRegistered === '1',
      // What invoices use: a code saved before the rule is shown as it is printed.
      taxInvoiceDeptCode: taxInvoiceCode(row.taxInvoiceDeptCode),
      taxInvoiceSerialReset: TAX_INVOICE_SERIAL_RESETS.find((r) => r === row.taxInvoiceSerialReset) ?? 'never',
      vatOnDelivery: row.vatOnDelivery !== '0',
      defaultSaleChannel: row.defaultSaleChannel,
      defaultInvoiceKind: row.defaultInvoiceKind,
      enforceCreditLimit: row.enforceCreditLimit === '1',
      allowThirdPartyPayments: row.allowThirdPartyPayments !== '0',
      requireThirdPartyAttachment: row.requireThirdPartyAttachment === '1' ? 'yes' : row.requireThirdPartyAttachment === '0' ? 'no' : 'sector',
      editLockDays: Number(row.editLockDays ?? 0) || 0,
      invoicePrefix: row.invoicePrefix || 'INV',
      invoicePostfix: row.invoicePostfix || '',
      invoicePad: Number(row.invoicePad ?? 4) || 4,
      invoiceReset: row.invoiceReset || 'monthly',
      quotePrefix: row.quotePrefix || 'QT',
      quotePostfix: row.quotePostfix || '',
      quotePad: Number(row.quotePad ?? 4) || 4,
      quoteReset: row.quoteReset || 'monthly',
      deferredRelease: row.deferredRelease === 'auto' ? 'auto' : 'button',
      deferredMethod: row.deferredMethod === 'by_day' ? 'by_day' : 'by_month',
      deferredCredit: row.deferredCredit === 'pro_rata' ? 'pro_rata' : 'unearned_first',
      deferredAccountCode: row.deferredAccountCode ?? '',
    };
  });
}

class AccountChoiceError extends Error {}

async function assertLiabilityAccount(tenantId: string, code: string): Promise<void> {
  const [account] = await db().select({ type: accounts.type, isActive: accounts.isActive, isGroup: accounts.isGroup }).from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt))).limit(1);
  if (account?.type !== 'liability' || account.isActive !== '1' || account.isGroup === '1') throw new AccountChoiceError(`Deferred revenue account: ${code} is not an active liability account in your chart.`);
}

export async function saveSalesSettingsFromForm(formData: FormData): Promise<void> {
  const parsed = schema.parse({
    defaultSaleChannel: String(formData.get('defaultSaleChannel') ?? 'local'),
    defaultInvoiceKind: String(formData.get('defaultInvoiceKind') ?? 'commercial'),
    enforceCreditLimit:
      formData.get('enforceCreditLimit') === 'on' || formData.get('enforceCreditLimit') === '1',
    allowThirdPartyPayments: formData.get('allowThirdPartyPayments') === 'on',
    requireThirdPartyAttachment: String(formData.get('requireThirdPartyAttachment') ?? 'sector'),
    editLockDays: Math.max(0, parseInt(String(formData.get('editLockDays') ?? '0'), 10) || 0),
    invoicePrefix: String(formData.get('invoicePrefix') ?? 'INV'),
    invoicePostfix: String(formData.get('invoicePostfix') ?? ''),
    invoicePad: Math.min(8, Math.max(2, parseInt(String(formData.get('invoicePad') ?? '4'), 10) || 4)),
    invoiceReset: String(formData.get('invoiceReset') ?? 'monthly'),
    quotePrefix: String(formData.get('quotePrefix') ?? 'QT'),
    quotePostfix: String(formData.get('quotePostfix') ?? ''),
    quotePad: Math.min(8, Math.max(2, parseInt(String(formData.get('quotePad') ?? '4'), 10) || 4)),
    quoteReset: String(formData.get('quoteReset') ?? 'monthly'),
    deferredRelease: String(formData.get('deferredRelease') ?? 'button'),
    deferredMethod: String(formData.get('deferredMethod') ?? 'by_month'),
    deferredCredit: String(formData.get('deferredCredit') ?? 'unearned_first'),
    deferredAccountCode: String(formData.get('deferredAccountCode') ?? ''),
  });

  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.sales_settings.write', '/company/sales');
  const setting = { sector: null, yes: '1', no: '0' }[parsed.requireThirdPartyAttachment];
  const { redirect } = await import('next/navigation');
  const refused = await withTenantContext(user.tenantId, () => db().transaction(async () => {
    const { sector } = await loadThirdPartyRules(user.tenantId);
    await changeAttachmentRule({ tenantId: user.tenantId, userId: user.id, next: { setting, sector }, confirmed: formData.get('confirmNoAttachment') === 'on' });
    const [existing] = await db()
      .select({ id: salesSettings.id, release: salesSettings.deferredRelease, autoBy: salesSettings.deferredAutoBy, account: salesSettings.deferredAccountCode })
      .from(salesSettings)
      .where(eq(salesSettings.tenantId, user.tenantId))
      .limit(1);
    const deferredAccount = parsed.deferredAccountCode || null;
    if (deferredAccount && deferredAccount !== existing?.account) await assertLiabilityAccount(user.tenantId, deferredAccount);

    const values = {
      tenantId: user.tenantId,
      defaultSaleChannel: parsed.defaultSaleChannel,
      defaultInvoiceKind: parsed.defaultInvoiceKind,
      enforceCreditLimit: parsed.enforceCreditLimit ? '1' : '0',
      allowThirdPartyPayments: parsed.allowThirdPartyPayments ? '1' : '0',
      requireThirdPartyAttachment: setting,
      editLockDays: parsed.editLockDays,
      invoicePrefix: (parsed.invoicePrefix ?? 'INV').trim() || 'INV',
      invoicePostfix: (parsed.invoicePostfix ?? '').trim(),
      invoicePad: parsed.invoicePad ?? 4,
      invoiceReset: parsed.invoiceReset ?? 'monthly',
      quotePrefix: (parsed.quotePrefix ?? 'QT').trim() || 'QT',
      quotePostfix: (parsed.quotePostfix ?? '').trim(),
      quotePad: parsed.quotePad ?? 4,
      quoteReset: parsed.quoteReset ?? 'monthly',
      deferredRelease: parsed.deferredRelease,
      deferredMethod: parsed.deferredMethod,
      deferredCredit: parsed.deferredCredit,
      deferredAccountCode: deferredAccount,
      // Automatic releases are posted in the name of the person who switched them on.
      deferredAutoBy: parsed.deferredRelease !== 'auto' ? null : existing?.release === 'auto' && existing.autoBy ? existing.autoBy : user.id,
      updatedAt: new Date(),
    };

    if (existing) {
      await db().update(salesSettings).set(values).where(eq(salesSettings.id, existing.id));
    } else {
      await db().insert(salesSettings).values({ ...values, ...vatColumns(DEFAULTS) });
    }
    return null;
  })).catch((error) => {
    if (error instanceof AttachmentRuleError || error instanceof AccountChoiceError) return error.message;
    throw error;
  });
  if (refused) redirect(`/company/sales?err=${encodeURIComponent(refused)}`);

  revalidatePath('/company/sales');
  revalidatePath('/sales/invoices');
  redirect('/company/sales?flash=saved');
}

function vatColumns(
  v: Pick<SalesSettingsRow, 'vatRatePercent' | 'exportVatRatePercent' | 'vatRegistered' | 'taxInvoiceDeptCode' | 'taxInvoiceSerialReset' | 'vatOnDelivery'>,
) {
  return {
    vatRatePercent: v.vatRatePercent.toFixed(2),
    exportVatRatePercent: v.exportVatRatePercent.toFixed(2),
    vatRegistered: v.vatRegistered ? '1' : '0',
    taxInvoiceDeptCode: v.taxInvoiceDeptCode,
    taxInvoiceSerialReset: v.taxInvoiceSerialReset,
    vatOnDelivery: v.vatOnDelivery ? '1' : '0',
  };
}

/** Tax → VAT settings: writes only the VAT columns, under the Sales settings permission they always had. */
export async function saveVatSettingsFromForm(formData: FormData): Promise<void> {
  const code = String(formData.get('taxInvoiceDeptCode') ?? '01').trim().toUpperCase() || '01';
  if (!isTaxInvoiceCode(code)) {
    const { redirect } = await import('next/navigation');
    redirect(`/tax/vat?err=${encodeURIComponent(`Tax invoice code: ${TAX_INVOICE_CODE_RULE}`)}`);
  }
  const parsed = vatSchema.parse({
    vatRatePercent: Number(String(formData.get('vatRatePercent') ?? '18').replace(/[^0-9.]/g, '')) || 18,
    exportVatRatePercent: Number(String(formData.get('exportVatRatePercent') ?? '0').replace(/[^0-9.]/g, '')) || 0,
    vatRegistered: formData.get('vatRegistered') === 'on' || formData.get('vatRegistered') === '1',
    taxInvoiceDeptCode: code,
    taxInvoiceSerialReset: String(formData.get('taxInvoiceSerialReset') ?? 'never'),
    // Absent from the form (an older page) keeps the recommended default.
    vatOnDelivery: String(formData.get('vatOnDelivery') ?? '1') !== '0',
  });
  const user = await requireTenantContext();
  await requireWriteOrRedirect('company.sales_settings.write', '/tax/vat');
  await withTenantContext(user.tenantId, () =>
    db().transaction(async () => {
      const [existing] = await db()
        .select({ id: salesSettings.id })
        .from(salesSettings)
        .where(eq(salesSettings.tenantId, user.tenantId))
        .limit(1);
      const vat = { ...vatColumns(parsed), updatedAt: new Date() };
      if (existing) await db().update(salesSettings).set(vat).where(eq(salesSettings.id, existing.id));
      else await db().insert(salesSettings).values({ tenantId: user.tenantId, ...vat });
    }),
  );
  const { redirect } = await import('next/navigation');
  revalidatePath('/tax/vat');
  revalidatePath('/company/sales');
  revalidatePath('/sales/invoices');
  redirect('/tax/vat?flash=saved');
}
