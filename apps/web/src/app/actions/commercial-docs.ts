'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { randomUUID } from 'node:crypto';
import { userMessageForError } from '@/lib/coreguard-errors';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  buildSalesInvoicePosting,
  buildSalesReturnPosting,
  buildVendorBillPosting,
  buildCashPurchasePosting,
  buildPurchaseReturnPosting,
  purchaseLineCosts,
  buildGrnPosting,
  onInventoryAccounts,
  takeFromPromise,
  isPhysicalProduct,
  isRentalProduct,
  isLiquidTenderCode,
  exemptGoods,
  exemptOnTaxInvoiceMessage,
  returnsWithoutVat,
  taxableNetOf,
  TAX_INVOICE_SERIAL_RESETS,
  formatTaxInvoiceNumber,
  nextTaxInvoiceSerial,
  taxInvoiceCode,
  taxInvoicePeriod,
  type TaxInvoiceSerialReset,
  salesOutputVatRatePercent,
  resolveSalesTaxProfile,
  ineligibleTaxInvoice,
  ineligibleInputVat,
  salesDocumentPostsOutputVat,
  purchaseDocumentPostsInputVat,
  isPurchaseCommercialDocument,
  INELIGIBLE_TAX_INVOICE_MESSAGE,
  INELIGIBLE_INPUT_VAT_MESSAGE,
  amountInWordsLkr,
  billedQtyAgainstPo,
  remainingQty,
  qtyExceedsRemaining,
  returnQtyExceeded,
  returnValueExceeded,
  asOfOpenBalance,
  prorateLinkedReturn,
  percentDiscountOver100,
  resolveManualHeaderDiscount,
  documentLineKey,
  linkedReturnPartyMismatch,
  PERCENT_DISCOUNT_OVER_100_MESSAGE,
  PERCENT_HEADER_DISCOUNT_OVER_100_MESSAGE,
  HEADER_DISCOUNT_EXCEEDS_NET_MESSAGE,
  GRN_REMAINING_MESSAGE,
  BILL_REMAINING_MESSAGE,
  GRN_BILL_REMAINING_MESSAGE,
  SALES_RETURN_QTY_MESSAGE,
  returnLineDescription,
  SALES_RETURN_VALUE_MESSAGE,
  PURCHASE_RETURN_QTY_MESSAGE,
  PURCHASE_RETURN_VALUE_MESSAGE,
  SALES_RETURN_PARTY_MESSAGE,
  PURCHASE_RETURN_PARTY_MESSAGE,
  conversionBillSupplierInvoiceNumber,
  isCashSettledReturn,
  purchaseReturnRefundCashAccount,
  cashSettledReturnStatus,
  shouldSkipHireSourceConversion,
  vatOn,
  DISCOUNTS_ALLOWED_ACCOUNT,
  DELIVERY_CHARGES_ACCOUNT,
} from '@bookone/accounting';
import { childKey, postOperation, allocate, recordMovements, type OperationKind } from '@bookone/ledger-core';
import { applyInputVatApportionment, type LoyaltySettings } from '@bookone/accounting';
import { planApportionment, recordApportionment, type ApportionmentPlan } from '@/lib/input-vat-db';
import {
  earnOnSale,
  ensureLoyaltyAccounts,
  loyaltySettings,
  planRedeem,
  planReturn,
  recordRedeem,
  recordReturn,
  type RedeemPlan,
  type ReturnPlan,
} from '@/lib/loyalty-db';
import { OPERATION_KEY_MESSAGE } from '@/lib/coreguard-error-map';
import { oncePerForm } from '@/lib/operation';
import { inDimensionScope, requireTenantContext } from '@bookone/auth';
import { postedObligationSql } from '@/lib/posted-obligations';
import {
  accounts,
  auditLog,
  businessDocumentLines,
  businessDocuments,
  commerceStockCommitments,
  db,
  eq,
  and,
  isNull,
  desc,
  gte,
  lte,
  inArray,
  parties,
  periodLocks,
  inventoryProducts,
  inventoryStockLevels,
  rentalKitComponents,
  inventoryMovements,
  salesDiscounts,
  salesSettings,
  taxInvoiceSequences,
  salesInvoiceSources,
  settlementAllocations,
  sql,
  transactions,
  pgClient,
  withTenantContext,
} from '@bookone/db';
import { ensureParty } from '@/app/actions/parties';
import { getPurchaseSettings } from '@/app/actions/purchase-settings';
import { firstFreeNumber, lockNumberSeries } from '@/lib/numbering-lock';
import { notifyCommerce } from '@/lib/commerce-notify';
import {
  INVENTORY_SETTINGS_DEFAULTS,
  PURCHASE_SETTINGS_DEFAULTS,
  loadInventorySettings,
  loadPurchaseSettings,
} from '@/lib/tenant-settings';
import { getInventorySettings } from '@/app/actions/inventory-settings';
import { resolveDimensions } from '@/lib/dimensions';
import { departmentStillInUse, departmentsInUse } from '@/lib/departments';
import { departmentFromForm } from '@/lib/department-words';
import { payersOfInvoice } from '@/lib/third-party';
import type { FxOpen } from '@/components/payments/foreign-payment';
import { documentFx, type DocumentFx } from '@/lib/document-currency';
import { foreignHeader, foreignPrice, lastRates, openForeign, openForeignMany, recordForeignCredit, saveRate, toBookCurrency, type FxLine } from '@/lib/foreign-currency';
import { deferredSettings, earnedDocument, earnOverOf, ensureDeferralAccount, planCredit, recordCredit, recordSchedules, type CreditPart } from '@/lib/deferred-revenue';
import { assertDimensionScope, columnInScope, currentDimensionScope, dimensionScopeForUser } from '@/lib/dimension-scope';
import {
  consumeCostLayers,
  lockProductStock,
  receiveCostLayer,
  restoreSaleLots,
  settleReceivedGoods,
  syncFifoMasterCost,
} from '@/lib/inventory-costing';
import {
  assertHireInvoiceTiming,
  checkRentalAvailability,
  loadRentalEventForDocument,
  persistRentalBookings,
} from '@/app/actions/rental-bookings';
import { INVOICE_TIMINGS, resolveHireWindow, type RentalEventInput } from '@/lib/rental-core';
import { formatDocumentNumber, numberingWindow, type NumberReset } from '@/lib/document-number';

export type CommercialDocType =
  | 'quotation'
  | 'sales_order'
  | 'sales_invoice'
  | 'sales_return'
  | 'pos_sale'
  | 'purchase_order'
  | 'purchase' // local purchase (AP)
  | 'import_purchase' // import purchase (AP + inventory)
  | 'cash_purchase' // paid now — no AP (QBO Expense)
  | 'goods_receipt' // GRN — stock in, no GL
  | 'purchase_return'
  | 'vendor_bill' // legacy alias of purchase
  | 'customer_invoice'; // legacy

const lineSchema = z.object({
  productId: z.string().uuid().optional().nullable(),
  description: z.string().min(1).max(1000),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0),
  unitCost: z.number().min(0).optional().default(0),
  discountAmount: z.number().min(0).optional().default(0),
  discountType: z.enum(['percent', 'fixed']).optional(),
  discountValue: z.number().min(0).optional(),
  sku: z.string().max(80).optional(),
  accountCode: z.string().max(20).optional(),
  /** When this line belongs to another department than the document. */
  departmentId: z.string().uuid().optional().nullable(),
  /** Billed now and earned over these months (docs/DEFERRED_REVENUE_DESIGN.md). Null: at once. Left out: as the product says. */
  earnOver: z.object({ firstMonth: z.string().max(7), months: z.number().int(), method: z.enum(['by_month', 'by_day']).optional() }).nullable().optional(),
});

const createSchema = z.object({
  documentType: z.enum([
    'quotation',
    'sales_order',
    'sales_invoice',
    'sales_return',
    'pos_sale',
    'purchase_order',
    'purchase',
    'import_purchase',
    'cash_purchase',
    'goods_receipt',
    'purchase_return',
    'vendor_bill',
  ]),
  partyName: z.string().min(1).max(255),
  /** Picked party (QA-1126-04): resolves by id so a display name never creates a duplicate. */
  partyId: z.string().uuid().optional().nullable(),
  /** Prices, discounts and charges are in this currency; fxRate is LKR for one unit (docs/FOREIGN_CURRENCY_DESIGN.md). */
  currency: z.string().trim().max(3).optional(),
  fxRate: z.string().trim().max(20).optional(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  notes: z.string().max(1000).optional(),
  additionalInfo: z.string().max(2000).optional(),
  discountId: z.string().uuid().optional().nullable(),
  headerDiscount: z.number().min(0).optional().default(0),
  headerDiscountType: z.enum(['percent', 'fixed']).optional().nullable(),
  headerDiscountValue: z.number().optional().nullable(),
  sourceDocumentId: z.string().uuid().optional().nullable(),
  sourceOrderIds: z.array(z.string().uuid()).optional(),
  paymentAccountCode: z.string().max(20).optional(), // POS / cash invoice / cash purchase
  /** Input VAT apportionment (migration 083): what the VAT on a purchase is for. Absent = taxable (claim all). */
  inputVatUse: z.enum(['taxable', 'exempt', 'common']).optional(),
  /** A counter sale paid in more than one way: these parts go to their own accounts, the rest to paymentAccountCode. */
  otherPayments: z.array(z.object({ accountCode: z.string().max(20), amount: z.number().positive() })).max(5).optional(),
  /** POS: loyalty points paying part of the sale (docs/LOYALTY_POINTS_DESIGN.md). */
  loyaltyPoints: z.number().int().positive().optional(),
  /** POS: earn points on this sale (yes unless false, when the company has points on). */
  loyaltyEarn: z.boolean().optional(),
  saleChannel: z.enum(['local', 'export']).optional().default('local'),
  invoiceKind: z.enum(['commercial', 'tax_invoice']).optional().default('commercial'),
  placeOfSupply: z.string().max(255).optional(),
  paymentMode: z.string().max(40).optional(),
  supplierInvoiceNumber: z.string().max(80).optional(),
  /** Number of the paper invoice, for a sale first written on paper. */
  originalNumber: z.string().max(80).optional(),
  freightAmount: z.number().min(0).optional().default(0),
  dutyAmount: z.number().min(0).optional().default(0),
  otherCharges: z.number().min(0).optional().default(0),
  exportCountry: z.string().max(100).optional(),
  exportRef: z.string().max(120).optional(),
  purchaserTin: z.string().max(50).optional(),
  purchaserPhone: z.string().max(40).optional(),
  purchaserAddress: z.string().max(500).optional(),
  registerId: z.string().uuid().optional().nullable(),
  shiftId: z.string().uuid().optional().nullable(),
  posMode: z.enum(['sale', 'return']).optional().nullable(),
  sourcePosSaleId: z.string().uuid().optional().nullable(),
  /** Warehouse / branch for stock movements */
  locationId: z.string().uuid().optional().nullable(),
  /** Brand dimension for reporting / analysis */
  brandId: z.string().uuid().optional().nullable(),
  /** For the income and expense lines (docs/DEPARTMENTS_DESIGN.md). */
  departmentId: z.string().uuid().optional().nullable(),
  /** Set by a form a person fills in: the company's department setting can then stop the document. */
  departmentRule: z.enum(['ask', 'left_out']).optional(),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  hireFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  hireTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  venue: z.string().max(255).optional(),
  guestCount: z.number().int().min(0).optional().nullable(),
  deliverAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  collectAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).optional(),
  packingNotes: z.string().max(2000).optional(),
  confirmOverlap: z.boolean().optional(),
  overlapOverrideReason: z.string().max(500).optional(),
  invoiceTiming: z.enum(INVOICE_TIMINGS).optional(),
  confirmTimingOverride: z.boolean().optional(),
  /** Link sourceDocumentId without converting the source (hire charge invoices). */
  linkSourceWithoutConversion: z.boolean().optional().default(false),
  intent: z.enum(['draft', 'post', 'post_print']).optional().default('post'),
  idempotencyKey: z.string().max(80).optional().nullable(),
  existingDraftId: z.string().uuid().optional().nullable(),
  lines: z.array(lineSchema).min(1),
});

/** The next tax invoice number, YYMMM_CODE_SERIAL (gazette 2481/22; guard G29). Two invoices at once wait for each other here. */
async function nextTaxInvoiceNumber(tenantId: string, issueDate: string, code: string, reset: TaxInvoiceSerialReset): Promise<string> {
  await lockNumberSeries(`${tenantId}:tax_invoice:${code}`);
  const months = await db()
    .select()
    .from(taxInvoiceSequences)
    .where(and(eq(taxInvoiceSequences.tenantId, tenantId), eq(taxInvoiceSequences.deptCode, code)));
  const lastSerial = nextTaxInvoiceSerial(reset, months, issueDate);
  await db()
    .insert(taxInvoiceSequences)
    .values({ tenantId, ...taxInvoicePeriod(issueDate), deptCode: code, lastSerial })
    .onConflictDoUpdate({
      target: [taxInvoiceSequences.tenantId, taxInvoiceSequences.yearYy, taxInvoiceSequences.monthMmm, taxInvoiceSequences.deptCode],
      set: { lastSerial, updatedAt: new Date() },
    });
  return formatTaxInvoiceNumber(issueDate, code, lastSerial);
}

async function loadSalesVatConfig(tenantId: string, saleChannel: string) {
  const [settings] = await db()
    .select()
    .from(salesSettings)
    .where(eq(salesSettings.tenantId, tenantId))
    .limit(1);
  const vatRegistered = settings?.vatRegistered === '1';
  const code = taxInvoiceCode(settings?.taxInvoiceDeptCode);
  const serialReset = TAX_INVOICE_SERIAL_RESETS.find((r) => r === settings?.taxInvoiceSerialReset) ?? 'never';
  const vatRate = salesOutputVatRatePercent({
    vatRegistered,
    saleChannel,
    domesticRatePercent: Number(settings?.vatRatePercent ?? 18),
    exportRatePercent: Number(settings?.exportVatRatePercent ?? 0),
  });
  return { vatRate, code, serialReset, vatRegistered };
}

const PREFIX: Record<string, string> = {
  quotation: 'QT',
  sales_order: 'SO',
  sales_invoice: 'INV',
  sales_return: 'SR',
  pos_sale: 'POS',
  purchase_order: 'PO',
  purchase: 'PUR',
  import_purchase: 'IMP',
  cash_purchase: 'CSH',
  goods_receipt: 'GRN',
  purchase_return: 'PR',
  vendor_bill: 'BILL',
  customer_invoice: 'INV',
};

const SALES_TYPES = ['quotation', 'sales_order', 'sales_invoice', 'sales_return', 'pos_sale', 'customer_invoice'] as const;
const PURCHASE_TYPES = [
  'purchase_order',
  'purchase',
  'import_purchase',
  'cash_purchase',
  'goods_receipt',
  'purchase_return',
  'vendor_bill',
] as const;

/** Credit purchase bills that open AP */
function isPurchaseBillType(type: string) {
  return type === 'purchase' || type === 'import_purchase' || type === 'vendor_bill';
}

/** Purchases that can move stock / update last cost (subject to GRN match) */
function isStockInPurchaseType(type: string) {
  return isPurchaseBillType(type) || type === 'cash_purchase';
}

const OPERATION_KIND: Record<string, OperationKind> = {
  sales_invoice: 'sales_invoice', customer_invoice: 'customer_invoice', pos_sale: 'pos_sale', sales_return: 'sales_return',
  purchase: 'purchase_bill', import_purchase: 'purchase_bill', vendor_bill: 'purchase_bill', cash_purchase: 'cash_purchase',
  purchase_return: 'purchase_return', goods_receipt: 'grn',
};

function postsToGl(type: string) {
  return [
    'sales_invoice',
    'sales_return',
    'pos_sale',
    'purchase',
    'import_purchase',
    'cash_purchase',
    'purchase_return',
    'vendor_bill',
    'customer_invoice',
  ].includes(type);
}

function defaultStatus(type: string) {
  if (type === 'quotation') return 'draft';
  if (type === 'sales_order' || type === 'purchase_order') return 'confirmed';
  if (type === 'goods_receipt') return 'received';
  if (type === 'pos_sale' || type === 'cash_purchase') return 'paid';
  if (type === 'sales_return') return 'open';
  return 'open';
}

function lineMatchKey(productId: string | null | undefined, description: string) {
  return documentLineKey(productId, description);
}

/** Qty already received via GRNs linked to this PO (or GRN itself). */
async function receivedQtyByLineKey(tenantId: string, sourceId: string): Promise<Map<string, number>> {
  const [source] = await db()
    .select({ id: businessDocuments.id, documentType: businessDocuments.documentType })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.id, sourceId),
        isNull(businessDocuments.voidedAt),
      ),
    )
    .limit(1);
  if (!source) return new Map();

  let grnIds: string[] = [];
  if (source.documentType === 'goods_receipt') {
    grnIds = [source.id];
  } else if (source.documentType === 'purchase_order') {
    const grns = await db()
      .select({ id: businessDocuments.id })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, tenantId),
          eq(businessDocuments.sourceDocumentId, sourceId),
          eq(businessDocuments.documentType, 'goods_receipt'),
          isNull(businessDocuments.voidedAt),
        ),
      );
    grnIds = grns.map((g) => g.id);
  }
  const map = new Map<string, number>();
  for (const grnId of grnIds) {
    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.documentId, grnId), isNull(businessDocumentLines.voidedAt)));
    for (const l of lines) {
      const k = lineMatchKey(l.productId, l.description);
      map.set(k, (map.get(k) ?? 0) + Number(l.quantity));
    }
  }
  return map;
}

async function resolveAccount(tenantId: string, code: string) {
  const [account] = await db()
    .select({
      id: accounts.id,
      code: accounts.code,
      name: accounts.name,
      type: accounts.type,
      isActive: accounts.isActive,
    })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (!account) throw new Error(`Account ${code} not found.`);
  return account;
}

/** What a purchase puts on the inventory account of each product (`values`: per line). */
function goodsShares(lines: ReadonlyArray<{ productType: string; inventoryAccountCode: string; accountCode?: string }>, values: readonly number[]) {
  return lines.flatMap((l, i) => {
    const code = isPhysicalProduct(l.productType) ? l.inventoryAccountCode : l.accountCode;
    return isPhysicalProduct(l.productType) || code === '5100' ? [[code!, values[i]!] as const] : [];
  });
}

function assertEligibleDocumentTender(account: { code: string; type: string; isActive: string }) {
  if (account.type !== 'asset' || account.isActive !== '1' || !isLiquidTenderCode(account.code)) {
    throw new Error('Payment must use an active cash, bank, or card account.');
  }
}

/** Ensure system account exists (e.g. GRNI 2150 on older tenants). */
async function ensureSystemAccount(
  tenantId: string,
  code: string,
  name: string,
  type: string,
  normalSide: string,
) {
  try {
    return await resolveAccount(tenantId, code);
  } catch {
    const [created] = await db()
      .insert(accounts)
      .values({ tenantId, code, name, type, normalSide })
      .returning({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type });
    return created;
  }
}

async function productQtyOnHand(tenantId: string, productId: string): Promise<number> {
  const [row] = await db()
    .select({
      q: sql<string>`coalesce(sum(cast(${inventoryStockLevels.qtyOnHand} as numeric)), 0)`,
    })
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.tenantId, tenantId),
        eq(inventoryStockLevels.productId, productId),
      ),
    );
  return Number(row?.q ?? 0);
}

/** Weighted average unit cost after a receipt of qtyIn @ unitCostIn (qty before receipt). */
function weightedAverageUnitCost(
  qtyBefore: number,
  costBefore: number,
  qtyIn: number,
  unitCostIn: number,
): number {
  if (qtyIn <= 0) return costBefore;
  if (qtyBefore <= 0.00005) return Math.round(unitCostIn * 100) / 100;
  const total = qtyBefore * costBefore + qtyIn * unitCostIn;
  return Math.round((total / (qtyBefore + qtyIn)) * 100) / 100;
}

// CoreGuard Step 2: the period check is guard G05 in the database (any posting dated in a locked month is refused).

async function nextDocumentNumber(tenantId: string, type: string, date: string) {
  let prefix = PREFIX[type] ?? 'DOC';
  let postfix = '';
  let pad = 4;
  let reset: NumberReset = 'monthly';
  if (type === 'sales_invoice' || type === 'customer_invoice' || type === 'quotation') {
    const [ss] = await db()
      .select()
      .from(salesSettings)
      .where(eq(salesSettings.tenantId, tenantId))
      .limit(1);
    if (ss) {
      if (type === 'quotation') {
        prefix = ss.quotePrefix || prefix;
        postfix = ss.quotePostfix || '';
        pad = Number(ss.quotePad ?? 4) || 4;
        reset = (ss.quoteReset as NumberReset) || 'monthly';
      } else {
        prefix = ss.invoicePrefix || prefix;
        postfix = ss.invoicePostfix || '';
        pad = Number(ss.invoicePad ?? 4) || 4;
        reset = (ss.invoiceReset as NumberReset) || 'monthly';
      }
    }
  }
  const types = type === 'sales_invoice' ? ['sales_invoice', 'customer_invoice'] : [type];
  const window = numberingWindow(reset, date);
  await lockNumberSeries(`${tenantId}:${types.join('+')}:${window.from ?? 'all'}`);
  // Count voided documents too, so voiding never frees a number for reuse.
  const conditions = [eq(businessDocuments.tenantId, tenantId), inArray(businessDocuments.documentType, types)];
  if (window.from && window.to) {
    conditions.push(gte(businessDocuments.issueDate, window.from));
    conditions.push(lte(businessDocuments.issueDate, window.to));
  }
  const [{ total }] = await db()
    .select({ total: sql<number>`count(*)` })
    .from(businessDocuments)
    .where(and(...conditions));
  return firstFreeNumber(
    Number(total ?? 0) + 1,
    (sequence) => formatDocumentNumber({ prefix, postfix, pad, reset, date, sequence }),
    async (candidate) => {
      const [hit] = await db()
        .select({ id: businessDocuments.id })
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, tenantId),
            inArray(businessDocuments.documentType, types),
            eq(businessDocuments.documentNumber, candidate),
          ),
        )
        .limit(1);
      return Boolean(hit);
    },
  );
}

async function committedWebOrderQty(tenantId: string, productId: string, locationId: string | null): Promise<number> {
  const [row] = await db()
    .select({ total: sql<string>`coalesce(sum(${commerceStockCommitments.quantity}::numeric), 0)` })
    .from(commerceStockCommitments)
    .where(
      and(
        eq(commerceStockCommitments.tenantId, tenantId),
        eq(commerceStockCommitments.productId, productId),
        eq(commerceStockCommitments.status, 'active'),
        sql`(${commerceStockCommitments.expiresAt} is null or ${commerceStockCommitments.expiresAt} > now())`,
        locationId
          ? eq(commerceStockCommitments.locationId, locationId)
          : sql`${commerceStockCommitments.locationId} is null`,
      ),
    );
  return Number(row?.total ?? 0);
}

async function adjustStock(params: {
  tenantId: string;
  userId: string;
  productId: string;
  quantityDelta: number;
  unitCost: number;
  movementType: string;
  date: string;
  referenceType: string;
  referenceId: string;
  sourceLineId: string;
  transactionId?: string | null;
  memo?: string;
  locationId?: string | null;
  /** When true, refuse if this location level would go negative */
  blockNegative?: boolean;
}) {
  if (params.quantityDelta < 0) await lockProductStock(params.tenantId, params.productId);
  const [level] = await db()
    .select()
    .from(inventoryStockLevels)
    .where(
      and(
        eq(inventoryStockLevels.tenantId, params.tenantId),
        eq(inventoryStockLevels.productId, params.productId),
        params.locationId
          ? eq(inventoryStockLevels.locationId, params.locationId)
          : sql`${inventoryStockLevels.locationId} is null`,
      ),
    )
    .limit(1);

  const current = Number(level?.qtyOnHand ?? 0);
  const next = current + params.quantityDelta;
  // Stock held for open web orders (COD / bank transfer) is not sellable here either.
  const held = params.blockNegative && params.quantityDelta < 0
    ? await committedWebOrderQty(params.tenantId, params.productId, params.locationId ?? null)
    : 0;

  if (params.blockNegative && params.quantityDelta < 0 && next - held < -0.00005) {
    const [prod] = await db()
      .select({ sku: inventoryProducts.sku, name: inventoryProducts.name })
      .from(inventoryProducts)
      .where(eq(inventoryProducts.id, params.productId))
      .limit(1);
    const label = prod ? `${prod.sku} ${prod.name}` : params.productId;
    throw new Error(
      held > 0
        ? `Insufficient stock for ${label}: on hand ${current.toFixed(4)}, of which ${held.toFixed(4)} is held for web orders; need ${Math.abs(params.quantityDelta).toFixed(4)}.`
        : `Insufficient stock for ${label}: on hand ${current.toFixed(4)}, need ${Math.abs(params.quantityDelta).toFixed(4)}. Adjust stock or allow negative stock in Inventory Settings.`,
    );
  }

  if (level) {
    await db()
      .update(inventoryStockLevels)
      .set({ qtyOnHand: next.toFixed(4), updatedAt: new Date() })
      .where(eq(inventoryStockLevels.id, level.id));
  } else {
    await db().insert(inventoryStockLevels).values({
      tenantId: params.tenantId,
      productId: params.productId,
      locationId: params.locationId ?? null,
      qtyOnHand: next.toFixed(4),
    });
  }

  await recordMovements([{
    tenantId: params.tenantId,
    userId: params.userId,
    movementType: params.movementType,
    productId: params.productId,
    quantity: params.quantityDelta.toFixed(4),
    unitCost: params.unitCost.toFixed(2),
    fromLocationId: params.quantityDelta < 0 ? params.locationId ?? null : null,
    toLocationId: params.quantityDelta > 0 ? params.locationId ?? null : null,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    sourceLineId: params.sourceLineId,
    transactionId: params.transactionId ?? null,
    memo: params.memo ?? null,
    movementDate: params.date,
  }]);
}

export interface CommercialDocRow {
  id: string;
  documentType: string;
  documentNumber: string;
  taxInvoiceNumber: string | null;
  originalNumber: string | null;
  invoiceKind: string;
  saleChannel: string;
  partyName: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
  subtotal: number;
  discountTotal: number;
  total: number;
  paidAmount: number;
  balanceDue: number;
  currency: string;
  sourceDocumentId: string | null;
}

async function searchPostedDocumentsForReturn(
  query: string,
  types: string[],
): Promise<
  {
    id: string;
    documentNumber: string;
    taxInvoiceNumber: string | null;
    partyName: string;
    issueDate: string;
    total: number;
  }[]
> {
  const user = await requireTenantContext();
  const q = query.trim().toLowerCase();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentNumber: businessDocuments.documentNumber,
        taxInvoiceNumber: businessDocuments.taxInvoiceNumber,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        total: businessDocuments.total,
      })
      .from(businessDocuments)
      .innerJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.documentType, types),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .orderBy(desc(businessDocuments.issueDate))
      .limit(40);
    if (q.length < 2) return [];
    return rows
      .filter(
        (r) =>
          r.documentNumber.toLowerCase().includes(q) ||
          (r.taxInvoiceNumber ?? '').toLowerCase().includes(q) ||
          (r.partyName ?? '').toLowerCase().includes(q),
      )
      .slice(0, 12)
      .map((r) => ({ ...r, total: Number(r.total) }));
  });
}

export async function searchInvoicesForReturn(query: string): Promise<
  {
    id: string;
    documentNumber: string;
    taxInvoiceNumber: string | null;
    partyName: string;
    issueDate: string;
    total: number;
  }[]
> {
  return searchPostedDocumentsForReturn(query, ['sales_invoice', 'customer_invoice', 'pos_sale']);
}

export async function searchBillsForReturn(query: string): Promise<
  {
    id: string;
    documentNumber: string;
    taxInvoiceNumber: string | null;
    partyName: string;
    issueDate: string;
    total: number;
  }[]
> {
  return searchPostedDocumentsForReturn(query, [
    'purchase',
    'vendor_bill',
    'import_purchase',
    'cash_purchase',
  ]);
}

async function loadPriorReturnsForSource(
  tenantId: string,
  sourceId: string,
  returnType: string,
): Promise<{
  alreadyReturnedTotal: number;
  alreadyReturnedNet: number;
  priorReturnLines: { productId: string | null; description: string; quantity: number }[];
}> {
  const priorReturns = await db()
    .select({
      id: businessDocuments.id,
      total: businessDocuments.total,
      subtotal: businessDocuments.subtotal,
    })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.sourceDocumentId, sourceId),
        eq(businessDocuments.documentType, returnType),
        isNull(businessDocuments.voidedAt),
      ),
    );
  const priorIds = priorReturns.map((row) => row.id);
  const priorLines =
    priorIds.length > 0
      ? await db()
          .select({
            productId: businessDocumentLines.productId,
            description: businessDocumentLines.description,
            quantity: businessDocumentLines.quantity,
          })
          .from(businessDocumentLines)
          .where(
            and(
              inArray(businessDocumentLines.documentId, priorIds),
              isNull(businessDocumentLines.voidedAt),
            ),
          )
      : [];
  return {
    alreadyReturnedTotal: priorReturns.reduce((s, row) => s + Number(row.total), 0),
    alreadyReturnedNet: priorReturns.reduce((s, row) => s + Number(row.subtotal), 0),
    priorReturnLines: priorLines.map((line) => ({
      productId: line.productId,
      description: line.description,
      quantity: Number(line.quantity),
    })),
  };
}

export async function loadInvoiceForReturn(invoiceId: string): Promise<{
  partyName: string;
  brandId: string | null;
  locationId: string | null;
  departmentId: string | null;
  documentNumber: string;
  headerDiscount: number;
  sourceTotal: number;
  sourceNet: number;
  sourceTax: number;
  vatRate: number;
  invoiceKind: string;
  saleChannel: string;
  alreadyReturnedTotal: number;
  alreadyReturnedNet: number;
  priorReturnLines: { productId: string | null; description: string; quantity: number }[];
  lines: {
    productId: string;
    description: string;
    quantity: string;
    unitPrice: string;
    sku?: string;
    discountAmount?: string;
    departmentId?: string;
  }[];
} | null> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, invoiceId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;
    const [party] = await db().select({ name: parties.name }).from(parties).where(eq(parties.id, doc.partyId)).limit(1);
    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)));
    const returnProductIds = [
      ...new Set(lines.map((l) => l.productId).filter((id): id is string => Boolean(id))),
    ];
    const returnProducts =
      returnProductIds.length > 0
        ? await db()
            .select({ id: inventoryProducts.id, sku: inventoryProducts.sku })
            .from(inventoryProducts)
            .where(
              and(
                eq(inventoryProducts.tenantId, user.tenantId),
                inArray(inventoryProducts.id, returnProductIds),
              ),
            )
        : [];
    const returnSkuById = new Map(returnProducts.map((p) => [p.id, p.sku]));
    const returnType =
      isPurchaseBillType(doc.documentType) || doc.documentType === 'cash_purchase'
        ? 'purchase_return'
        : 'sales_return';
    const prior = await loadPriorReturnsForSource(user.tenantId, doc.id, returnType);
    return {
      partyName: party?.name ?? '',
      brandId: doc.brandId,
      locationId: doc.locationId,
      departmentId: doc.departmentId,
      documentNumber: doc.documentNumber,
      headerDiscount: Number(doc.discountTotal) || 0,
      sourceTotal: Number(doc.total) || 0,
      sourceNet: Number(doc.subtotal) || 0,
      sourceTax: Number(doc.taxTotal) || 0,
      vatRate: Number(doc.vatRate) || 0,
      invoiceKind: doc.invoiceKind ?? 'commercial',
      saleChannel: doc.saleChannel ?? 'local',
      alreadyReturnedTotal: prior.alreadyReturnedTotal,
      alreadyReturnedNet: prior.alreadyReturnedNet,
      priorReturnLines: prior.priorReturnLines,
      lines: lines.map((l) => ({
        productId: l.productId ?? '',
        description: l.description,
        quantity: String(l.quantity),
        unitPrice: String(l.unitPrice),
        sku: l.lineRef || (l.productId ? returnSkuById.get(l.productId) : undefined) || undefined,
        discountAmount: Number(l.discountAmount ?? 0) > 0 ? String(l.discountAmount) : undefined,
        departmentId: l.departmentId ?? undefined,
      })),
    };
  });
}

export async function loadOrdersForInvoice(orderIds: string[]): Promise<{
  partyName: string;
  brandId: string | null;
  locationId: string | null;
  departmentId: string | null;
  lines: {
    productId: string;
    description: string;
    quantity: string;
    unitPrice: string;
    sku?: string;
    discountAmount?: string;
    departmentId?: string;
  }[];
  error?: string;
} | null> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (ids.length === 0) return { partyName: '', brandId: null, locationId: null, departmentId: null, lines: [] };
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const orders = await db()
      .select({
        id: businessDocuments.id,
        partyId: businessDocuments.partyId,
        brandId: businessDocuments.brandId,
        locationId: businessDocuments.locationId,
        departmentId: businessDocuments.departmentId,
        status: businessDocuments.status,
        partyName: parties.name,
      })
      .from(businessDocuments)
      .innerJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.id, ids),
          eq(businessDocuments.documentType, 'sales_order'),
          isNull(businessDocuments.voidedAt),
        ),
      );
    if (orders.length === 0) return { partyName: '', brandId: null, locationId: null, departmentId: null, lines: [], error: 'No sales orders found.' };
    const partyId = orders[0]!.partyId;
    if (orders.some((o) => o.partyId !== partyId)) {
      return {
        partyName: orders[0]!.partyName,
        brandId: orders[0]!.brandId,
        locationId: orders[0]!.locationId,
        departmentId: orders[0]!.departmentId,
        lines: [],
        error: 'Pick orders for the same customer only.',
      };
    }
    const lines: {
      productId: string;
      description: string;
      quantity: string;
      unitPrice: string;
      sku?: string;
      discountAmount?: string;
      departmentId?: string;
    }[] = [];
    for (const order of orders) {
      const orderLines = await db()
        .select()
        .from(businessDocumentLines)
        .where(and(eq(businessDocumentLines.documentId, order.id), isNull(businessDocumentLines.voidedAt)));
      for (const l of orderLines) {
        lines.push({
          productId: l.productId ?? '',
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: String(l.unitPrice),
          sku: l.lineRef ?? undefined,
          discountAmount: Number(l.discountAmount ?? 0) > 0 ? String(l.discountAmount) : undefined,
          departmentId: l.departmentId ?? undefined,
        });
      }
    }
    return {
      partyName: orders[0]!.partyName,
      brandId: orders[0]!.brandId,
      locationId: orders[0]!.locationId,
      departmentId: orders[0]!.departmentId,
      lines,
    };
  });
}

export async function listCommercialDocuments(types: string[], period?: string): Promise<CommercialDocRow[]> {
  const user = await requireTenantContext();
  const { resolvePeriodBounds } = await import('@/lib/period-range');
  const periodBounds = resolvePeriodBounds(period ?? 'all');

  return withTenantContext(user.tenantId, async () => {
    const conditions = [
      eq(businessDocuments.tenantId, user.tenantId),
      inArray(businessDocuments.documentType, types),
      isNull(businessDocuments.voidedAt),
    ];
    if (periodBounds.from && periodBounds.to) {
      conditions.push(gte(businessDocuments.issueDate, periodBounds.from));
      conditions.push(lte(businessDocuments.issueDate, periodBounds.to));
    }
    const scope = await currentDimensionScope();
    const locScope = columnInScope(businessDocuments.locationId, scope.locationIds);
    const brandScope = columnInScope(businessDocuments.brandId, scope.brandIds);
    if (locScope) conditions.push(locScope);
    if (brandScope) conditions.push(brandScope);

    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentType: businessDocuments.documentType,
        documentNumber: businessDocuments.documentNumber,
        taxInvoiceNumber: businessDocuments.taxInvoiceNumber,
        originalNumber: businessDocuments.originalNumber,
        invoiceKind: businessDocuments.invoiceKind,
        saleChannel: businessDocuments.saleChannel,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        dueDate: businessDocuments.dueDate,
        status: businessDocuments.status,
        subtotal: businessDocuments.subtotal,
        discountTotal: businessDocuments.discountTotal,
        total: businessDocuments.total,
        paidAmount: businessDocuments.paidAmount,
        balanceDue: businessDocuments.balanceDue,
        currency: businessDocuments.currency,
        sourceDocumentId: businessDocuments.sourceDocumentId,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(and(...conditions))
      .orderBy(desc(businessDocuments.issueDate), desc(businessDocuments.createdAt));

    return rows.map((row) => ({
      id: row.id,
      documentType: row.documentType,
      documentNumber: row.documentNumber,
      taxInvoiceNumber: row.taxInvoiceNumber,
      originalNumber: row.originalNumber,
      invoiceKind: row.invoiceKind ?? 'commercial',
      saleChannel: row.saleChannel ?? 'local',
      partyName: row.partyName ?? 'Unknown',
      issueDate: row.issueDate,
      dueDate: row.dueDate,
      status: row.status,
      subtotal: Number(row.subtotal),
      discountTotal: Number(row.discountTotal),
      total: Number(row.total),
      paidAmount: Number(row.paidAmount),
      balanceDue: Number(row.balanceDue),
      currency: row.currency,
      sourceDocumentId: row.sourceDocumentId,
    }));
  });
}

function permissionForDocumentType(documentType: string, need: 'read' | 'write' = 'write'): string {
  let key = '';
  switch (documentType) {
    case 'quotation':
      key = 'sales.quotations.write';
      break;
    case 'sales_order':
      key = 'sales.orders.write';
      break;
    case 'sales_invoice':
    case 'customer_invoice':
      key = 'sales.invoices.write';
      break;
    case 'sales_return':
      key = 'sales.returns.write';
      break;
    case 'pos_sale':
      key = 'pos.terminal.write';
      break;
    case 'purchase_order':
      key = 'purchase.orders.write';
      break;
    case 'goods_receipt':
      key = 'purchase.receipts.write';
      break;
    case 'purchase':
    case 'vendor_bill':
    case 'import_purchase':
      key = documentType === 'import_purchase' ? 'purchase.import.write' : 'purchase.bills.write';
      break;
    case 'cash_purchase':
      key = 'purchase.expenses.write';
      break;
    case 'purchase_return':
      key = 'purchase.returns.write';
      break;
    default:
      key = '';
  }
  if (!key) return '';
  if (need === 'read') return key.replace(/\.write$/, '.read');
  return key;
}

async function assertCanReadCommercialDocument(doc: {
  documentType: string;
  locationId: string | null;
  brandId: string | null;
}): Promise<void> {
  const { assertPermission } = await import('@/lib/access');
  const perm = permissionForDocumentType(doc.documentType, 'read');
  if (!perm) throw new Error('You do not have permission to do that.');
  // Job read + dimension scope. Disabled modules are a write ceiling in allows() (BUG-0043).
  await assertPermission(perm, 'read');
  await assertDimensionScope({ locationId: doc.locationId, brandId: doc.brandId });
}

const PRODUCT_NOT_IN_COMPANY = 'That product is not in this company.';

async function requireOwnedProductIds(
  tenantId: string,
  productIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = [
    ...new Set(productIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
  ];
  if (ids.length === 0) return;
  const rows = await db()
    .select({ id: inventoryProducts.id })
    .from(inventoryProducts)
    .where(
      and(
        eq(inventoryProducts.tenantId, tenantId),
        inArray(inventoryProducts.id, ids),
        isNull(inventoryProducts.voidedAt),
      ),
    );
  if (rows.length !== ids.length) {
    throw new Error(PRODUCT_NOT_IN_COMPANY);
  }
}

async function requireOwnedDocumentId(
  tenantId: string,
  documentId: string | null | undefined,
  label = 'Related document',
): Promise<void> {
  if (!documentId) return;
  const [row] = await db()
    .select({ id: businessDocuments.id })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.id, documentId),
        isNull(businessDocuments.voidedAt),
      ),
    )
    .limit(1);
  if (!row) throw new Error(`${label} was not found in this company.`);
}

async function assertPurchaseWrite(documentType: string): Promise<void> {
  const { assertPermission } = await import('@/lib/access');
  const perm = permissionForDocumentType(documentType);
  if (!perm) throw new Error('You do not have permission to do that.');
  await assertPermission(perm, 'write');
}

export async function createCommercialDocument(
  input: z.input<typeof createSchema>,
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const user = await requireTenantContext();
  return createCommercialDocumentWithUser(user, input);
}

export async function createCommercialDocumentWithUser(
  user: Awaited<ReturnType<typeof requireTenantContext>>,
  input: z.input<typeof createSchema>,
  /** mixedVat: a shop order with taxed and exempt goods posts VAT on the taxed goods without a tax invoice number, like a mixed till bill. */
  opts?: { alreadyAuthorized?: boolean; forceBlockNegative?: boolean; mixedVat?: boolean; /** The VAT inside money given back without goods (moneyRefundParts). */ refundVat?: number },
): Promise<{ ok: boolean; error?: string; id?: string }> {
  const started = Date.now();
  let parsedType = 'document';
  let claimed = false;
  let committedId: string | undefined;
  let tenantId: string | undefined;
  let idempotencyKey: string | null | undefined;
  try {
    const parsed = createSchema.parse(input);
    parsedType = parsed.documentType;
    tenantId = user.tenantId;
    idempotencyKey = parsed.idempotencyKey;
    const perm = permissionForDocumentType(parsed.documentType);
    if (!perm) return { ok: false, error: 'You do not have permission to do that.' };
    if (!opts?.alreadyAuthorized) {
      const { assertPermission } = await import('@/lib/access');
      await assertPermission(perm, 'write');
    }
    const { claimIdempotency, writeIdempotency, concludeCommercialCreateClaim } = await import(
      '@/lib/idempotency'
    );
    const { logIfSlow, logOps } = await import('@/lib/ops-log');
    const refuseAfterClaim = async (error: string) => {
      if (claimed && tenantId && parsed.intent !== 'draft') {
        await withTenantContext(tenantId, () =>
          concludeCommercialCreateClaim(tenantId!, idempotencyKey, { outcome: 'conclusive-failure' }),
        );
      }
      return { ok: false as const, error };
    };
    const postKey = parsed.idempotencyKey?.trim() ?? '';
    // Drafts are saved again and again with the same key; only what posts or moves stock happens once per key.
    const postsOnce = parsed.intent !== 'draft' && (postsToGl(parsed.documentType) || parsed.documentType === 'goods_receipt');
    if (postsOnce && !postKey) return { ok: false, error: OPERATION_KEY_MESSAGE };
    const { idempotencyKey: _key, ...request } = parsed;
    const once = (work: () => Promise<{ ok: true; id: string }>) =>
      postsOnce
        ? oncePerForm({ tenantId: user.tenantId, operationKey: childKey(postKey, 'document'), kind: 'commercial_document', request }, work)
        : db().transaction(work);
    if (parsed.intent !== 'draft') {
      const claim = await withTenantContext(user.tenantId, () =>
        claimIdempotency(user.tenantId, parsed.idempotencyKey),
      );
      if (claim.state === 'done') {
        const saved = claim.result as { ok: true; id: string };
        // Goes through the key check too: the same key with other contents is refused.
        return postsOnce ? await withTenantContext(user.tenantId, () => once(async () => saved)) : saved;
      }
      if (claim.state === 'busy') {
        return { ok: false, error: 'This save is already running. Wait a moment.' };
      }
      if (claim.state === 'claimed') claimed = true;
    }
    const isSales = (SALES_TYPES as readonly string[]).includes(parsed.documentType);

    // Brand + location (required when company has configured either).
    // POS has no brand UI — auto-fill from register location / single masters.
    const isPosDoc =
      parsed.documentType === 'pos_sale' ||
      (parsed.documentType === 'sales_return' && Boolean(parsed.posMode));
    let dimensions: { brandId: string | null; locationId: string | null };
    try {
      const scope = opts?.alreadyAuthorized
        ? await dimensionScopeForUser(user)
        : await currentDimensionScope();
      dimensions = await resolveDimensions(user.tenantId, parsed.brandId, parsed.locationId, {
        auto: isPosDoc,
        allowedLocationIds: scope.locationIds,
        allowedBrandIds: scope.brandIds,
      });
      if (!inDimensionScope(scope, dimensions)) {
        throw new Error('You can only work in your assigned shops.');
      }
    } catch (e) {
      return refuseAfterClaim(userMessageForError(e, 'Invalid brand/location.'));
    }

    // Purchase P3 controls (defaults if settings row missing)
    // Tenant-scoped: commerce and AgentBridge post without a browser session (QA-1126-16).
    const purchaseCfg = await loadPurchaseSettings(user.tenantId).catch(() => ({ ...PURCHASE_SETTINGS_DEFAULTS }));
    const invCfg = await loadInventorySettings(user.tenantId).catch(() => ({ ...INVENTORY_SETTINGS_DEFAULTS }));
    // Commerce never sells below zero, whatever the company policy (QA-1126-16).
    const blockNegative = invCfg.negativeStockPolicy === 'block' || Boolean(opts?.forceBlockNegative);
    const costingMethod = invCfg.costingMethod;

    const isApBill = isPurchaseBillType(parsed.documentType);
    const supplierInv = parsed.supplierInvoiceNumber?.trim() || '';
    const originalNumber = parsed.documentType === 'sales_invoice' ? parsed.originalNumber?.replace(/\s+/g, ' ').trim() || null : null;

    if (isApBill && purchaseCfg.requireSupplierInvoiceNo && !supplierInv) {
      return refuseAfterClaim('Supplier invoice number is required (Purchase settings).');
    }

    const needsApproval = isApBill && purchaseCfg.requireBillApproval;

    const documentId = parsed.existingDraftId ?? randomUUID();
    const { id } = await withTenantContext(user.tenantId, async () => {
      return once(async () => {
        // From here on everything is LKR.
        const fx = await toBookCurrency(user.tenantId, parsed);
        const isLinkedReturnDoc =
          Boolean(parsed.sourceDocumentId) &&
          (parsed.documentType === 'sales_return' || parsed.documentType === 'purchase_return');
        let partyNameForEnsure = parsed.partyName;
        let partyIdForEnsure: string | undefined = parsed.partyId ?? undefined;
        if (isLinkedReturnDoc && parsed.sourceDocumentId) {
          const [src] = await db()
            .select({ partyId: businessDocuments.partyId })
            .from(businessDocuments)
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.id, parsed.sourceDocumentId),
                isNull(businessDocuments.voidedAt),
              ),
            )
            .limit(1);
          if (!src) throw new Error('Source document was not found in this company.');
          const [srcParty] = await db()
            .select({ name: parties.name })
            .from(parties)
            .where(eq(parties.id, src.partyId))
            .limit(1);
          if (!srcParty?.name) throw new Error('Source party was not found in this company.');
          if (linkedReturnPartyMismatch(srcParty.name, parsed.partyName)) {
            throw new Error(
              parsed.documentType === 'purchase_return'
                ? PURCHASE_RETURN_PARTY_MESSAGE
                : SALES_RETURN_PARTY_MESSAGE,
            );
          }
          partyNameForEnsure = srcParty.name;
          partyIdForEnsure = src.partyId ?? undefined;
        }
        const party = await ensureParty(
          {
            id: partyIdForEnsure,
            name: partyNameForEnsure,
            kind: isSales ? 'customer' : 'vendor',
            isCustomer: isSales,
            isVendor: !isSales,
          },
          user,
        );
        if (party.status === 'blocked') {
          throw new Error('This party is blocked. Unblock them in Parties before posting.');
        }
        if (party.status === 'inactive') {
          throw new Error('This party is inactive. Restore them in Parties before posting.');
        }

        if (originalNumber) {
          const [taken] = await db()
            .select({ documentNumber: businessDocuments.documentNumber, issueDate: businessDocuments.issueDate, status: businessDocuments.status })
            .from(businessDocuments)
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.documentType, 'sales_invoice'),
                sql`lower(btrim(${businessDocuments.originalNumber})) = lower(${originalNumber})`,
                isNull(businessDocuments.voidedAt),
                parsed.existingDraftId ? sql`${businessDocuments.id} <> ${parsed.existingDraftId}` : undefined,
              ),
            )
            .limit(1);
          if (taken) {
            throw new Error(`Paper invoice ${originalNumber} is already entered: ${taken.documentNumber}, dated ${taken.issueDate}${taken.status === 'draft' ? ' (draft)' : ''}.`);
          }
        }

        if (isApBill && purchaseCfg.blockDuplicateBills && supplierInv) {
          const dup = await db()
            .select({
              id: businessDocuments.id,
              documentNumber: businessDocuments.documentNumber,
              total: businessDocuments.total,
            })
            .from(businessDocuments)
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.partyId, party.id),
                eq(businessDocuments.supplierInvoiceNumber, supplierInv),
                inArray(businessDocuments.documentType, ['purchase', 'import_purchase', 'vendor_bill']),
                isNull(businessDocuments.voidedAt),
              ),
            )
            .limit(3);
          if (dup.length > 0) {
            const match = dup[0]!;
            throw new Error(
              `Duplicate bill: supplier invoice “${supplierInv}” already on ${match.documentNumber}. Change the number or disable duplicate blocking in Purchase settings.`,
            );
          }
        }

        await requireOwnedProductIds(
          user.tenantId,
          parsed.lines.map((line) => line.productId),
        );
        await requireOwnedDocumentId(user.tenantId, parsed.sourceDocumentId, 'Source document');
        for (const orderId of parsed.sourceOrderIds ?? []) {
          await requireOwnedDocumentId(user.tenantId, orderId, 'Sales order');
        }
        await requireOwnedDocumentId(user.tenantId, parsed.existingDraftId, 'Draft');

        for (const line of parsed.lines) {
          if (line.discountType != null && percentDiscountOver100(line.discountType, line.discountValue ?? 0)) {
            throw new Error(PERCENT_DISCOUNT_OVER_100_MESSAGE);
          }
        }

      // GRN-before-bill: if billing a PO that has physical lines, require at least one GRN
      if (
        isApBill &&
        purchaseCfg.requireGrnBeforeBill &&
        parsed.sourceDocumentId
      ) {
        const [src] = await db()
          .select({ documentType: businessDocuments.documentType })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.sourceDocumentId),
            ),
          )
          .limit(1);
        if (src?.documentType === 'purchase_order') {
          const hasPhysical = parsed.lines.some((l) => l.productId);
          if (hasPhysical) {
            const [grn] = await db()
              .select({ id: businessDocuments.id })
              .from(businessDocuments)
              .where(
                and(
                  eq(businessDocuments.tenantId, user.tenantId),
                  eq(businessDocuments.sourceDocumentId, parsed.sourceDocumentId),
                  eq(businessDocuments.documentType, 'goods_receipt'),
                  isNull(businessDocuments.voidedAt),
                ),
              )
              .limit(1);
            if (!grn) {
              throw new Error(
                'Receive goods (GRN) before billing this PO. Enable/disable in Purchase settings.',
              );
            }
          }
        }
      }

      if (parsed.sourceDocumentId) {
        const [srcDoc] = await db()
          .select({
            id: businessDocuments.id,
            documentType: businessDocuments.documentType,
          })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.sourceDocumentId),
              isNull(businessDocuments.voidedAt),
            ),
          )
          .limit(1);
        if (srcDoc?.documentType === 'purchase_order') {
          const poLines = await db()
            .select({
              productId: businessDocumentLines.productId,
              description: businessDocumentLines.description,
              quantity: businessDocumentLines.quantity,
            })
            .from(businessDocumentLines)
            .where(
              and(
                eq(businessDocumentLines.documentId, srcDoc.id),
                isNull(businessDocumentLines.voidedAt),
              ),
            );
          const ordered = new Map<string, number>();
          for (const l of poLines) {
            ordered.set(lineMatchKey(l.productId, l.description), Number(l.quantity));
          }
          if (parsed.documentType === 'goods_receipt') {
            const received = await receivedQtyByLineKey(user.tenantId, srcDoc.id);
            for (const line of parsed.lines) {
              const k = lineMatchKey(line.productId, line.description);
              const left = remainingQty(ordered.get(k) ?? 0, received.get(k) ?? 0);
              if (qtyExceedsRemaining(line.quantity, left)) {
                throw new Error(GRN_REMAINING_MESSAGE);
              }
            }
          }
          if (isApBill) {
            const billed = await billedQtyByLineKey(user.tenantId, srcDoc.id);
            for (const line of parsed.lines) {
              const k = lineMatchKey(line.productId, line.description);
              const left = remainingQty(ordered.get(k) ?? 0, billed.get(k) ?? 0);
              if (qtyExceedsRemaining(line.quantity, left)) {
                throw new Error(BILL_REMAINING_MESSAGE);
              }
            }
          }
        }
        if (srcDoc?.documentType === 'goods_receipt' && isApBill) {
          const grnLines = await db()
            .select({
              productId: businessDocumentLines.productId,
              description: businessDocumentLines.description,
              quantity: businessDocumentLines.quantity,
            })
            .from(businessDocumentLines)
            .where(
              and(
                eq(businessDocumentLines.documentId, srcDoc.id),
                isNull(businessDocumentLines.voidedAt),
              ),
            );
          const ordered = new Map<string, number>();
          for (const l of grnLines) {
            ordered.set(lineMatchKey(l.productId, l.description), Number(l.quantity));
          }
          const billed = await billedQtyByLineKey(user.tenantId, srcDoc.id);
          for (const line of parsed.lines) {
            const k = lineMatchKey(line.productId, line.description);
            const left = remainingQty(ordered.get(k) ?? 0, billed.get(k) ?? 0);
            if (qtyExceedsRemaining(line.quantity, left)) {
              throw new Error(GRN_BILL_REMAINING_MESSAGE);
            }
          }
        }
      }

      // Enrich lines from products
      const isPurchaseDoc =
        isStockInPurchaseType(parsed.documentType) || parsed.documentType === 'goods_receipt';
      const freightAmount = Math.max(0, Number(parsed.freightAmount) || 0);
      const dutyAmount = Math.max(0, Number(parsed.dutyAmount) || 0);
      const otherCharges = Math.max(0, Number(parsed.otherCharges) || 0);
      const landedExtra = Math.round((freightAmount + dutyAmount + otherCharges) * 100) / 100;

      // Credit limit enforcement (optional — Sales Settings)
      const postsAr =
        isSales &&
        ['sales_invoice', 'customer_invoice'].includes(parsed.documentType) &&
        !parsed.paymentAccountCode;
      if (postsAr && parsed.intent !== 'draft') {
        const [salesCfg] = await db()
          .select()
          .from(salesSettings)
          .where(eq(salesSettings.tenantId, user.tenantId))
          .limit(1);
        if (
          salesCfg?.enforceCreditLimit === '1' &&
          party.creditLimit != null &&
          Number(party.creditLimit) > 0
        ) {
          const openAr = await db()
            .select({
              bal: sql<string>`coalesce(sum(cast(${businessDocuments.balanceDue} as numeric)), 0)`,
            })
            .from(businessDocuments)
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.partyId, party.id),
                inArray(businessDocuments.documentType, [
                  'sales_invoice',
                  'customer_invoice',
                  'pos_sale',
                ]),
                isNull(businessDocuments.voidedAt),
                postedObligationSql(),
              ),
            );
          const open = Number(openAr[0]?.bal ?? 0);
          const thisTotal = parsed.lines.reduce(
            (s, l) => s + l.quantity * l.unitPrice - (l.discountAmount ?? 0),
            0,
          );
          if (open + thisTotal > Number(party.creditLimit) + 0.005) {
            throw new Error(
              `Credit limit exceeded for ${party.name}: open AR LKR ${open.toFixed(2)} + this invoice ~LKR ${thisTotal.toFixed(2)} > limit LKR ${Number(party.creditLimit).toFixed(2)}. Raise limit in Parties or disable enforcement in Sales Settings.`,
            );
          }
        }
      }

      let sourceLines: (z.infer<typeof lineSchema> & FxLine)[] = [...parsed.lines];
      if (['quotation', 'sales_order', 'sales_invoice', 'pos_sale'].includes(parsed.documentType)) {
        const exploded: typeof sourceLines = [];
        for (const line of sourceLines) {
          if (!line.productId) {
            exploded.push(line);
            continue;
          }
          const components = await db()
            .select({
              productId: rentalKitComponents.componentProductId,
              qty: rentalKitComponents.qty,
              name: inventoryProducts.name,
              sellPrice: inventoryProducts.sellPrice,
              unitCost: inventoryProducts.unitCost,
            })
            .from(rentalKitComponents)
            .innerJoin(inventoryProducts, eq(inventoryProducts.id, rentalKitComponents.componentProductId))
            .where(
              and(
                eq(rentalKitComponents.tenantId, user.tenantId),
                eq(rentalKitComponents.kitProductId, line.productId),
                isNull(inventoryProducts.voidedAt),
              ),
            );
          if (components.length === 0) {
            exploded.push(line);
            continue;
          }
          for (const c of components) {
            exploded.push({
              productId: c.productId,
              description: c.name,
              quantity: line.quantity * Number(c.qty),
              unitPrice: Number(c.sellPrice),
              unitCost: Number(c.unitCost),
              discountAmount: 0,
              departmentId: line.departmentId,
            });
          }
        }
        sourceLines = exploded;
      }

      await requireOwnedProductIds(
        user.tenantId,
        sourceLines.map((line) => line.productId),
      );
      // A refund a website or another connected app sends goes back to the departments of its sale; a person's form has them already.
      if (opts?.alreadyAuthorized && parsed.sourceDocumentId && parsed.documentType === 'sales_return' && !parsed.departmentId && !sourceLines.some((l) => l.departmentId)) {
        const [sale] = await db()
          .select({ departmentId: businessDocuments.departmentId })
          .from(businessDocuments)
          .where(and(eq(businessDocuments.tenantId, user.tenantId), eq(businessDocuments.id, parsed.sourceDocumentId)));
        const sold = await db()
          .select({ productId: businessDocumentLines.productId, description: businessDocumentLines.description, departmentId: businessDocumentLines.departmentId })
          .from(businessDocumentLines)
          .where(and(eq(businessDocumentLines.tenantId, user.tenantId), eq(businessDocumentLines.documentId, parsed.sourceDocumentId), isNull(businessDocumentLines.voidedAt)));
        sourceLines = sourceLines.map((line) => {
          const from = sold.find((l) => (line.productId ? l.productId === line.productId : l.description === line.description));
          return { ...line, departmentId: from?.departmentId ?? sale?.departmentId ?? undefined };
        });
      }
      // A line copied from an older document may name a department archived since: the document's own applies then.
      const inUse = await departmentsInUse(user.tenantId, sourceLines.map((line) => line.departmentId));
      sourceLines = sourceLines.map((line) => ({ ...line, departmentId: line.departmentId && inUse.has(line.departmentId) ? line.departmentId : undefined }));

      const enriched: Array<{
        productId?: string | null;
        description: string;
        quantity: number;
        unitPrice: number;
        unitCost: number;
        /** FIFO: exact cost of the lots used, once consumed. */
        totalCost?: number;
        /** Quantity of a purchase line that a goods receipt already put in stock. */
        receivedQty?: number;
        /** FIFO sales return: the lots of the sale are back, no new lot is needed. */
        lotsRestored?: boolean;
        discountAmount: number;
        discountType?: 'percent' | 'fixed';
        discountValue?: number;
        sku?: string;
        lineTotal: number;
        productType: string;
        taxStatus: string;
        accountCode?: string;
        revenueAccountCode: string;
        cogsAccountCode: string;
        inventoryAccountCode: string;
        departmentId?: string | null;
        earnOver?: { firstMonth: string; months: number; method?: 'by_month' | 'by_day' } | null;
        /** The product's own "Earned over … months". */
        productMonths: number | null;
        fxUnitPrice?: number;
        fxDiscount?: number;
        /** From the practice catalog of a test web shop. */
        practice: boolean;
      }> = [];
      const linkedReturn =
        Boolean(parsed.sourceDocumentId) &&
        (parsed.documentType === 'sales_return' || parsed.documentType === 'purchase_return');
      for (const line of sourceLines) {
        let unitCost = line.unitCost ?? 0;
        let productType = 'service';
        let description = line.description;
        let revenueAccountCode = '4000';
        let cogsAccountCode = '5000';
        let inventoryAccountCode = '5100';
        let taxStatus = 'unknown';
        let sku = line.sku?.trim() || '';
        let practice = false;
        let productMonths: number | null = null;
        if (line.productId) {
          const [product] = await db()
            .select()
            .from(inventoryProducts)
            .where(
              and(
                eq(inventoryProducts.tenantId, user.tenantId),
                eq(inventoryProducts.id, line.productId),
                isNull(inventoryProducts.voidedAt),
              ),
            )
            .limit(1);
          if (!product) {
            throw new Error(PRODUCT_NOT_IN_COMPANY);
          }
          // Purchases: cost is what we pay (line unit price). Linked returns keep source slices.
          unitCost = isPurchaseDoc
            ? line.unitPrice
            : linkedReturn
              ? Number(line.unitCost) || Number(product.unitCost) || 0
              : Number(product.unitCost) || line.unitCost || 0;
          productType = product.productType === 'stocked' ? 'physical' : product.productType;
          taxStatus = String(product.taxStatus ?? 'unknown');
          if (!description) description = product.name;
          if (!sku) sku = product.sku || '';
          practice = Boolean(product.sku?.startsWith('SAMPLE-'));
          productMonths = product.earnOverMonths;
          revenueAccountCode = String(product.revenueAccountCode ?? '4000') || '4000';
          cogsAccountCode = String(product.cogsAccountCode ?? '5000') || '5000';
          inventoryAccountCode = String(product.inventoryAccountCode ?? '5100') || '5100';
        } else if (isPurchaseDoc) {
          // Free-text purchase line — treat cost as unit price for expense total consistency
          unitCost = line.unitPrice;
        } else if (line.accountCode) {
          revenueAccountCode = line.accountCode;
        }
        const lineGross = line.quantity * line.unitPrice;
        const discountAmount = line.discountAmount ?? 0;
        const lineTotal = Math.max(0, lineGross - discountAmount);
        if (productType === 'rental' && (revenueAccountCode === '4000' || revenueAccountCode === '4200')) {
          revenueAccountCode = '4400';
        }
        enriched.push({
          ...line,
          description,
          unitCost,
          productType,
          taxStatus,
          lineTotal,
          discountAmount,
          sku: sku || undefined,
          revenueAccountCode,
          cogsAccountCode,
          inventoryAccountCode,
          practice,
          productMonths,
        });
      }

      const rentalPreview = enriched.filter((l) => l.productId && isRentalProduct(l.productType));
      const rentalEvent: RentalEventInput = {
        eventDate: parsed.eventDate || null,
        hireFrom: parsed.hireFrom || null,
        hireTo: parsed.hireTo || null,
        venue: parsed.venue || null,
        guestCount: parsed.guestCount ?? null,
        deliverAt: parsed.deliverAt || parsed.deliveryDate || null,
        collectAt: parsed.collectAt || null,
        packingNotes: parsed.packingNotes || null,
        confirmOverlap: Boolean(parsed.confirmOverlap),
        overlapOverrideReason: parsed.overlapOverrideReason || null,
        invoiceTiming: parsed.invoiceTiming ?? null,
        confirmTimingOverride: Boolean(parsed.confirmTimingOverride),
      };
      if (
        rentalPreview.length > 0 &&
        ['quotation', 'sales_order', 'sales_invoice', 'pos_sale'].includes(parsed.documentType)
      ) {
        const window = resolveHireWindow(rentalEvent);
        if (!window) {
          throw new Error('Set hire from/to (or event date) when the document includes rental products.');
        }
        await checkRentalAvailability({
          tenantId: user.tenantId,
          userRole: user.role,
          hireFrom: window.hireFrom,
          hireTo: window.hireTo,
          lines: rentalPreview.map((l) => ({ productId: l.productId!, quantity: l.quantity })),
          excludeDocumentId: parsed.sourceDocumentId ?? null,
          confirmOverlap: Boolean(parsed.confirmOverlap),
          overlapOverrideReason: parsed.overlapOverrideReason,
        });
        const timing = await assertHireInvoiceTiming({
          tenantId: user.tenantId,
          documentType: parsed.documentType,
          sourceDocumentId: parsed.sourceDocumentId ?? null,
          hasRentalLines: true,
          requestedTiming: parsed.invoiceTiming ?? null,
          confirmTimingOverride: Boolean(parsed.confirmTimingOverride),
        });
        if (timing) rentalEvent.invoiceTiming = timing;
      }

      type LinkedSourceLine = {
        id: string;
        productId: string | null;
        description: string;
        quantity: string | number;
        unitPrice: string | number;
        unitCost: string | number;
        discountAmount: string | number;
        fxUnitPrice?: string | null;
      };
      let linkedSource: {
        id: string;
        documentType: string;
        total: string | number;
        subtotal: string | number;
        taxTotal: string | number;
        discountTotal: string | number;
        vatRate: string | number | null;
        invoiceKind: string | null;
        saleChannel: string | null;
        transactionId: string | null;
      } | null = null;
      let linkedSourceLines: LinkedSourceLine[] = [];
      let linkedPrior = {
        alreadyReturnedTotal: 0,
        alreadyReturnedNet: 0,
        priorReturnLines: [] as { productId: string | null; description: string; quantity: number }[],
      };
      let linkedProrated: ReturnType<typeof prorateLinkedReturn> | null = null;
      if (linkedReturn && parsed.sourceDocumentId) {
        await pgClient()`
          select id from business_documents
          where id = ${parsed.sourceDocumentId}::uuid and tenant_id = ${user.tenantId}::uuid
          for update
        `;
        const [src] = await db()
          .select({
            id: businessDocuments.id,
            documentType: businessDocuments.documentType,
            total: businessDocuments.total,
            subtotal: businessDocuments.subtotal,
            taxTotal: businessDocuments.taxTotal,
            discountTotal: businessDocuments.discountTotal,
            vatRate: businessDocuments.vatRate,
            invoiceKind: businessDocuments.invoiceKind,
            saleChannel: businessDocuments.saleChannel,
            transactionId: businessDocuments.transactionId,
          })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.sourceDocumentId),
              isNull(businessDocuments.voidedAt),
            ),
          )
          .limit(1);
        if (!src) throw new Error('Source document was not found in this company.');
        linkedSource = src;
        linkedSourceLines = await db()
          .select({
            id: businessDocumentLines.id,
            productId: businessDocumentLines.productId,
            description: businessDocumentLines.description,
            quantity: businessDocumentLines.quantity,
            unitPrice: businessDocumentLines.unitPrice,
            unitCost: businessDocumentLines.unitCost,
            discountAmount: businessDocumentLines.discountAmount,
            fxUnitPrice: businessDocumentLines.fxUnitPrice,
          })
          .from(businessDocumentLines)
          .where(
            and(
              eq(businessDocumentLines.documentId, src.id),
              isNull(businessDocumentLines.voidedAt),
            ),
          );
        // The saved LKR price is rounded; the price at the rate is what the line was worked out from.
        if (fx) linkedSourceLines = linkedSourceLines.map((l) => (l.fxUnitPrice ? { ...l, unitPrice: Number(l.fxUnitPrice) * Number(fx.rate) } : l));
        linkedPrior = await loadPriorReturnsForSource(
          user.tenantId,
          src.id,
          parsed.documentType,
        );
        // An amount line of a credit note (a settlement discount on its own account) is not goods of the invoice: it keeps its price.
        const goodsLines = enriched.filter((line) => !(parsed.documentType === 'sales_return' && !line.productId && line.accountCode));
        const sold = linkedSourceLines.map((s) => ({ productId: s.productId, description: s.description, quantity: Number(s.quantity) }));
        for (const line of goodsLines) line.description = returnLineDescription({ productId: line.productId ?? null, description: line.description, quantity: line.quantity }, sold);
        linkedProrated = prorateLinkedReturn(
          linkedSourceLines.map((s) => ({
            productId: s.productId,
            description: s.description,
            quantity: Number(s.quantity),
            unitPrice: Number(s.unitPrice),
            unitCost: Number(s.unitCost),
            discountAmount: Number(s.discountAmount),
          })),
          Number(linkedSource.discountTotal) || 0,
          goodsLines.map((line) => ({
            productId: line.productId ?? null,
            description: line.description,
            quantity: line.quantity,
          })),
          {
            sourceTotal: Number(linkedSource.subtotal) || 0,
            priorReturnTotal: linkedPrior.alreadyReturnedNet,
            priorReturnLines: linkedPrior.priorReturnLines,
          },
        );
        for (let i = 0; i < goodsLines.length; i++) {
          const p = linkedProrated.lines[i];
          const line = goodsLines[i];
          if (!p || !line) continue;
          line.unitPrice = p.unitPrice;
          line.unitCost = p.unitCost;
          line.discountAmount = p.discountAmount;
          line.lineTotal = p.lineTotal;
        }
      }

      // Each line is rounded to the cent first, as in the journal and on the printed document (found by property P06).
      const toCents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      let subtotal = enriched.reduce((s, l) => s + toCents(l.quantity * l.unitPrice), 0);
      let lineDiscountSum = enriched.reduce((s, l) => s + toCents(l.discountAmount), 0);
      let headerDiscount = parsed.headerDiscount ?? 0;

      for (const line of enriched) {
        const lineGross = Math.round(line.quantity * line.unitPrice * 100) / 100;
        if (line.discountAmount > lineGross + 0.005) {
          throw new Error('Line discount cannot exceed the line amount.');
        }
      }
      const afterLines = Math.round((subtotal - lineDiscountSum) * 100) / 100;

      if (linkedSource && linkedProrated) {
        headerDiscount = linkedProrated.headerDiscount;
      } else {
        let savedDiscount: { discountType: string; value: number } | null = null;
        if (parsed.discountId) {
          const [disc] = await db()
            .select()
            .from(salesDiscounts)
            .where(
              and(
                eq(salesDiscounts.tenantId, user.tenantId),
                eq(salesDiscounts.id, parsed.discountId),
                isNull(salesDiscounts.voidedAt),
              ),
            )
            .limit(1);
          if (disc && disc.isActive === '1') {
            savedDiscount = { discountType: disc.discountType, value: Number(disc.value) };
          }
        }
        const resolved = resolveManualHeaderDiscount({
          lineNet: afterLines,
          headerDiscountAmount: parsed.headerDiscount,
          headerDiscountType: parsed.headerDiscountType,
          headerDiscountValue: parsed.headerDiscountValue,
          savedDiscount,
        });
        if (!resolved.ok) throw new Error(resolved.error);
        headerDiscount = resolved.amount;
      }

      if (headerDiscount > afterLines + 0.005) {
        throw new Error(HEADER_DISCOUNT_EXCEEDS_NET_MESSAGE);
      }

      let supplyExVat = Math.max(0, Math.round((subtotal - lineDiscountSum - headerDiscount) * 100) / 100);
      if (linkedProrated) {
        // Goods as prorated from the invoice, plus amount lines of a credit note at their own price.
        const amountLines = enriched
          .filter((line) => parsed.documentType === 'sales_return' && !line.productId && line.accountCode)
          .reduce((t, line) => t + Math.round(line.lineTotal * 100), 0);
        supplyExVat = Math.round(linkedProrated.total * 100 + amountLines) / 100;
      }
      // What each line costs after discounts and landed extras, the same split as the journal.
      const purchaseCosts = isStockInPurchaseType(parsed.documentType)
        ? purchaseLineCosts(
            enriched.map((l) => ({ lineTotal: l.lineTotal, quantity: l.quantity, isInventory: isPhysicalProduct(l.productType) })),
            supplyExVat,
            landedExtra,
          )
        : [];
      for (const [i, cost] of purchaseCosts.entries()) enriched[i]!.unitCost = cost.unitCost;
      const isSalesInvoiceType = parsed.documentType === 'sales_invoice';
      const isPosSale = parsed.documentType === 'pos_sale';
      const skipSourceConversion = shouldSkipHireSourceConversion({
        linkSourceWithoutConversion: parsed.linkSourceWithoutConversion,
        documentType: parsed.documentType,
      });
      const channelHint =
        parsed.saleChannel ?? linkedSource?.saleChannel ?? 'local';
      const vatCfgPreview = await loadSalesVatConfig(
        user.tenantId,
        channelHint === 'export' ? 'export' : 'local',
      );
      if (parsed.invoiceKind === 'tax_invoice' && !vatCfgPreview.vatRegistered) {
        const ineligible = isPurchaseCommercialDocument(parsed.documentType)
          ? ineligibleInputVat({
              invoiceKind: 'tax_invoice',
              vatRegistered: false,
            })
          : ineligibleTaxInvoice({
              invoiceKind: 'tax_invoice',
              vatRegistered: false,
            });
        if (ineligible) throw new Error(ineligible);
      }
      const taxProfile = resolveSalesTaxProfile({
        vatRegistered: vatCfgPreview.vatRegistered,
        requestedKind: parsed.invoiceKind,
        requestedChannel: parsed.saleChannel,
        sourceKind: linkedSource?.invoiceKind,
        sourceChannel: linkedSource?.saleChannel,
        preferSource:
          (parsed.documentType === 'sales_return' || parsed.documentType === 'purchase_return') &&
          Boolean(linkedSource),
      });
      const saleChannel = taxProfile.saleChannel;
      const invoiceKind = taxProfile.invoiceKind;
      const appliesSalesVat =
        isSalesInvoiceType || isPosSale || parsed.documentType === 'sales_return';
      const appliesPurchaseVat = purchaseDocumentPostsInputVat({
        documentType: parsed.documentType,
        invoiceKind,
      });

      const vatCfg =
        appliesSalesVat || appliesPurchaseVat
          ? await loadSalesVatConfig(user.tenantId, saleChannel)
          : vatCfgPreview;

      let purchaseVatRate = 0;
      if (appliesPurchaseVat) {
        const [settings] = await db()
          .select()
          .from(salesSettings)
          .where(eq(salesSettings.tenantId, user.tenantId))
          .limit(1);
        if (settings?.vatRegistered === '1') {
          purchaseVatRate = Number(settings.vatRatePercent ?? 18);
        }
      }

      const taxableNet = taxableNetOf(enriched, headerDiscount);
      // Gazette 2481/22, rule 4.2: a tax invoice is refused with exempt goods on it. A mixed POS bill goes on as a receipt, without a tax invoice number.
      const exempt = exemptGoods(enriched);
      if (isSalesInvoiceType && invoiceKind === 'tax_invoice' && parsed.intent !== 'draft' && !opts?.mixedVat) {
        const refusal = exemptOnTaxInvoiceMessage(exempt);
        if (refusal) throw new Error(`${refusal} No document was posted.`);
      }

      let effectiveVatRate = 0;
      if (linkedSource) {
        effectiveVatRate = Number(linkedSource.vatRate) || 0;
      } else if (appliesSalesVat) {
        effectiveVatRate = salesDocumentPostsOutputVat({
          documentType: parsed.documentType,
          invoiceKind,
        })
          ? vatCfg.vatRate
          : 0;
      } else if (appliesPurchaseVat) {
        effectiveVatRate = purchaseVatRate;
      }

      // A supplier's delivery and other charges on a local tax invoice carry VAT like the goods (golden GC-001 E10). Import duty does not.
      // Exempt goods returned from a sale that charged less than full VAT were sold without it, so none is given back on them.
      const mixedSource =
        parsed.documentType === 'sales_return' && exempt !== '' && linkedSource !== null &&
        returnsWithoutVat({ vatRate: effectiveVatRate, subtotal: Number(linkedSource.subtotal), taxTotal: Number(linkedSource.taxTotal) });
      const chargesWithVat =
        appliesPurchaseVat && !linkedSource && ['purchase', 'cash_purchase', 'vendor_bill'].includes(parsed.documentType) ? freightAmount + otherCharges : 0;
      const vatBase =
        appliesSalesVat && (!linkedSource || mixedSource) ? taxableNet : Math.round((supplyExVat + chargesWithVat) * 100) / 100;
      let vatTotal = effectiveVatRate > 0 ? vatOn(vatBase, effectiveVatRate) : 0;
      let returnVatRate = effectiveVatRate;
      if (linkedSource && vatTotal > 0) {
        // Each return rounds its own VAT, so together they can miss the VAT of the original by some cents. The last one takes exactly what is left.
        const left = Math.round((Number(linkedSource.taxTotal) - linkedPrior.alreadyReturnedTotal + linkedPrior.alreadyReturnedNet) * 100) / 100;
        const last = Math.abs(supplyExVat + linkedPrior.alreadyReturnedNet - Number(linkedSource.subtotal)) < 0.005;
        const cents = Math.round(Math.abs(vatTotal - left) * 100);
        if (left >= 0 && cents > 0 && cents <= linkedPrior.priorReturnLines.length + 1 && (last || vatTotal > left)) {
          vatTotal = left;
          returnVatRate = (vatTotal / supplyExVat) * 100;
        }
      }
      // The entry spreads the VAT over the whole return, as a mixed sale does.
      if (mixedSource && supplyExVat > 0) returnVatRate = (vatTotal / supplyExVat) * 100;
      if (opts?.refundVat !== undefined && linkedSource && supplyExVat > 0) {
        vatTotal = opts.refundVat;
        returnVatRate = (vatTotal / supplyExVat) * 100;
      }
      // Document total includes landed extras + VAT (landed not VAT'd for simplicity)
      const total = Math.round((supplyExVat + landedExtra + vatTotal) * 100) / 100;

      let documentNumber: string;
      if (parsed.existingDraftId) {
        const [draftRow] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            status: businessDocuments.status,
            transactionId: businessDocuments.transactionId,
            documentType: businessDocuments.documentType,
          })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.existingDraftId),
              isNull(businessDocuments.voidedAt),
            ),
          )
          .limit(1);
        if (!draftRow) throw new Error('Draft not found.');
        if (draftRow.status !== 'draft' || draftRow.transactionId) {
          throw new Error('Only unposted drafts can be rewritten.');
        }
        if (draftRow.documentType !== parsed.documentType) {
          throw new Error('Draft type does not match this form.');
        }
        documentNumber = draftRow.documentNumber;
      } else {
        documentNumber = await nextDocumentNumber(user.tenantId, parsed.documentType, parsed.issueDate);
      }
      let taxInvoiceNumber: string | null = null;
      if (
        (isSalesInvoiceType || isPosSale) &&
        invoiceKind === 'tax_invoice' &&
        vatCfg.vatRegistered &&
        parsed.intent !== 'draft' &&
        !exempt
      ) {
        taxInvoiceNumber = await nextTaxInvoiceNumber(user.tenantId, parsed.issueDate, vatCfg.code, vatCfg.serialReset);
      }

      const asDraft =
        parsed.intent === 'draft' &&
        (parsed.documentType === 'sales_invoice' || parsed.documentType === 'quotation');
      let status = asDraft ? 'draft' : defaultStatus(parsed.documentType);
      if (parsed.documentType === 'quotation' && parsed.intent !== 'draft') {
        status = 'sent';
      }
      if (linkedSource) {
        const isPurchaseReturn = parsed.documentType === 'purchase_return';
        // An amount line of a credit note (a settlement discount on its own account) returns no goods.
        const thisQtyLines = enriched.filter((line) => !(parsed.documentType === 'sales_return' && !line.productId && line.accountCode)).map((line) => ({
          productId: line.productId ?? null,
          description: line.description,
          quantity: line.quantity,
        }));
        const sourceQtyLines = linkedSourceLines.map((s) => ({
          productId: s.productId,
          description: s.description,
          quantity: Number(s.quantity),
        }));
        if (returnQtyExceeded(sourceQtyLines, linkedPrior.priorReturnLines, thisQtyLines)) {
          throw new Error(isPurchaseReturn ? PURCHASE_RETURN_QTY_MESSAGE : SALES_RETURN_QTY_MESSAGE);
        }
        if (returnValueExceeded(Number(linkedSource.total), linkedPrior.alreadyReturnedTotal, total)) {
          throw new Error(isPurchaseReturn ? PURCHASE_RETURN_VALUE_MESSAGE : SALES_RETURN_VALUE_MESSAGE);
        }
      }

      if (parsed.paymentAccountCode) {
        const tender = await resolveAccount(user.tenantId, parsed.paymentAccountCode);
        assertEligibleDocumentTender(tender);
      }
      if (parsed.otherPayments?.length) {
        if (parsed.documentType !== 'pos_sale') throw new Error('Only a counter sale can be paid in more than one way.');
        for (const p of parsed.otherPayments) assertEligibleDocumentTender(await resolveAccount(user.tenantId, p.accountCode));
      }

      const cashRefund = isCashSettledReturn({
        documentType: parsed.documentType,
        paymentAccountCode: parsed.paymentAccountCode,
        sourceDocumentType: linkedSource?.documentType ?? null,
        hasSource: Boolean(parsed.sourceDocumentId),
      });
      if (cashRefund && parsed.documentType === 'sales_return' && parsed.sourceDocumentId) {
        const other = (await payersOfInvoice(user.tenantId, parsed.sourceDocumentId)).find((p) => p.thirdParty);
        if (other) {
          throw new Error(
            `Someone else paid this invoice (${other.name}). Save the return without a refund account, then refund from the return.`,
          );
        }
      }
      const settled =
        parsed.documentType === 'pos_sale' ||
        parsed.documentType === 'cash_purchase' ||
        cashRefund ||
        Boolean(
          parsed.paymentAccountCode &&
            postsToGl(parsed.documentType) &&
            !isPurchaseBillType(parsed.documentType) &&
            parsed.documentType !== 'purchase_return' &&
            parsed.documentType !== 'sales_return',
        );
      const refundedStatus = cashRefund ? cashSettledReturnStatus(parsed.documentType) : null;
      if (refundedStatus) {
        status = refundedStatus;
      }
      if (parsed.documentType === 'cash_purchase') {
        status = 'paid';
      }
      if (needsApproval) {
        status = 'pending_approval';
      }

      const spread = earnedDocument(parsed.documentType) ? await deferredSettings(user.tenantId) : null;
      const earned = enriched.map((l) =>
        spread ? earnOverOf({ productType: l.productType, earnOver: l.earnOver, productMonths: l.productMonths, net: l.lineTotal, description: l.description }, { documentType: parsed.documentType, issueDate: parsed.issueDate, method: spread.method }) : null,
      );
      let deferralAccount: { id: string; code: string } | null = null;
      let creditParts: CreditPart[] = [];
      let entryLines: { accountCode: string; side: string; amount: number; departmentId?: string | null }[] = [];
      let transactionId: string | null = null;
      let loyaltyCfg: LoyaltySettings | undefined;
      let loyaltyRedeem: RedeemPlan | null = null;
      let loyaltyReturn: ReturnPlan | null = null;
      let postedAt: Date | null = null;
      let amountInWords: string | null = null;
      // May be adjusted when sales return reverses VAT
      let docTaxTotal = vatTotal;
      let docTotal = total;
      // Input VAT apportionment (docs/INPUT_VAT_APPORTIONMENT_DESIGN.md): the claim this purchase is posted with, if not all of it.
      let vatPlan: ApportionmentPlan | null = null;
      let docInputVatUse: 'taxable' | 'exempt' | 'common' = parsed.documentType === 'purchase_return' ? 'taxable' : (parsed.inputVatUse ?? 'taxable');
      const documentAudit = () => ({
        tableName: 'business_documents',
        recordId: documentId,
        newValues: { documentNumber, documentType: parsed.documentType, total: docTotal },
        notes: postsToGl(parsed.documentType)
          ? 'Created commercial document and posted journal.'
          : 'Created commercial document (no journal).',
      });

      const outboundTypes = ['sales_invoice', 'pos_sale', 'customer_invoice', 'purchase_return'];
      // A purchase return takes the goods of its own bill: lots of the bill, or of the receipts it billed.
      const returnLotSources =
        parsed.documentType === 'purchase_return' && parsed.sourceDocumentId
          ? [
              parsed.sourceDocumentId,
              ...(
                await pgClient()`
                  select g.id from business_documents b join business_documents g
                    on g.tenant_id = b.tenant_id and g.document_type = 'goods_receipt' and g.voided_at is null
                   and (g.id = b.source_document_id or g.source_document_id = b.source_document_id)
                   where b.id = ${parsed.sourceDocumentId}::uuid and b.tenant_id = ${user.tenantId}::uuid`
              ).map((g) => String(g.id)),
            ]
          : undefined;
      if (costingMethod === 'fifo' && parsed.documentType === 'sales_return' && parsed.sourceDocumentId) {
        for (const line of enriched) {
          if (!line.productId || !isPhysicalProduct(line.productType) || line.quantity <= 0) continue;
          const back = await restoreSaleLots({
            tenantId: user.tenantId,
            productId: line.productId,
            locationId: dimensions.locationId,
            qty: line.quantity,
            saleId: parsed.sourceDocumentId,
            returnId: documentId,
          });
          if (!back) continue;
          line.unitCost = back.unitCost;
          line.totalCost = back.totalCost;
          line.lotsRestored = true;
        }
      }
      if (!asDraft && outboundTypes.includes(parsed.documentType)) {
        for (const line of enriched) {
          if (!line.productId || !isPhysicalProduct(line.productType) || line.quantity <= 0) continue;
          const productCost = line.unitCost;
          const used = await consumeCostLayers({
            tenantId: user.tenantId,
            productId: line.productId,
            locationId: dimensions.locationId,
            qty: line.quantity,
            date: parsed.issueDate,
            sourceType: parsed.documentType,
            sourceId: documentId,
            fallbackUnitCost: line.unitCost,
            blockNegative,
            preferSourceIds: returnLotSources,
          });
          if (costingMethod === 'fifo') {
            line.unitCost = used.unitCost;
            line.totalCost = used.totalCost;
          }
          // BR-4. The practice catalog for a test web shop is made without costs on purpose.
          const cost = costingMethod === 'fifo' ? used.totalCost : line.unitCost;
          if (parsed.documentType !== 'purchase_return' && cost <= 0 && !line.practice) {
            throw new Error(
              costingMethod === 'fifo' && productCost > 0
                ? `The stock of ${line.description} was received without a cost. Take it out and put it back in under Stock adjustments, then save the sale again.`
                : `${line.description} has no cost, so its profit would be wrong. Set the cost on the product, then save the sale again.`,
            );
          }
        }
      }

      // Defer GL until Approve when purchase settings require bill approval
      // GRN optionally posts GRNI when purchase setting enabled
      const isGrnDoc = parsed.documentType === 'goods_receipt';
      const postGrni = isGrnDoc && purchaseCfg.postGrniOnReceipt;
      if (!asDraft && ((postsToGl(parsed.documentType) && !needsApproval) || postGrni)) {
        const saleLines = enriched.map((l) => ({
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          unitCost: l.unitCost,
          totalCost: l.totalCost,
          discountAmount: l.discountAmount,
          productType: l.productType,
          revenueAccountCode: l.revenueAccountCode,
          // A credit note line with no product may name its account (a settlement discount goes to discounts allowed).
          returnAccountCode: parsed.documentType === 'sales_return' && !l.productId ? l.accountCode : undefined,
          cogsAccountCode: l.cogsAccountCode,
          inventoryAccountCode: l.inventoryAccountCode,
          departmentId: l.departmentId,
        }));
        // A line earned over time credits the promise to the customer, not income yet.
        if (earned.some(Boolean)) {
          deferralAccount = await ensureDeferralAccount(user.tenantId);
          for (const [i, l] of saleLines.entries()) if (earned[i]) l.revenueAccountCode = deferralAccount.code;
        }
        for (const l of saleLines) {
          if (!l.returnAccountCode) continue;
          const account =
            l.returnAccountCode === DISCOUNTS_ALLOWED_ACCOUNT.code
              ? await ensureSystemAccount(
                  user.tenantId,
                  DISCOUNTS_ALLOWED_ACCOUNT.code,
                  DISCOUNTS_ALLOWED_ACCOUNT.name,
                  DISCOUNTS_ALLOWED_ACCOUNT.type,
                  DISCOUNTS_ALLOWED_ACCOUNT.normalSide,
                )
              : await resolveAccount(user.tenantId, l.returnAccountCode);
          if (account.type !== 'revenue' && account.type !== 'expense') {
            throw new Error(`A credit note line can go to an income or expense account, not ${account.code} ${account.name}.`);
          }
        }

        let postingLines;
        let accountingType = 'invoice_bill';
        let direction = 'money_in';
        let paymentAccountCode = '1300';
        let postedTotal = total;

        // Per-line inventory vs expense buckets (mixed bills)
        const purchaseBuckets = enriched.map((l) => ({
          amount: Math.max(0, l.lineTotal),
          isInventory: isPhysicalProduct(l.productType),
          expenseAccountCode: l.accountCode || '6800',
          departmentId: l.departmentId,
        }));
        // Scale buckets so they sum to supplyExVat (header discounts)
        const bucketSum = purchaseBuckets.reduce((s, b) => s + b.amount, 0) || 1;
        const scaledBuckets = purchaseBuckets.map((b) => ({
          ...b,
          amount: Math.round(((b.amount / bucketSum) * supplyExVat) * 100) / 100,
        }));

        const settledGoods = await settleReceivedGoods({
          tenantId: user.tenantId,
          sourceDocumentId: isStockInPurchaseType(parsed.documentType) ? parsed.sourceDocumentId : null,
          billId: documentId,
          billType: parsed.documentType,
          fifo: costingMethod === 'fifo',
          lines: enriched.map((l, i) => ({
            productId: isPhysicalProduct(l.productType) ? l.productId : null,
            quantity: l.quantity,
            value: purchaseCosts[i]?.value ?? 0,
            unitCost: l.unitCost,
          })),
        });
        settledGoods.matched.forEach((qty, i) => {
          enriched[i]!.receivedQty = qty;
        });
        const grniClearAmount = settledGoods.clear;
        const billShares = goodsShares(enriched, enriched.map((l, i) => (isPhysicalProduct(l.productType) ? (purchaseCosts[i]?.value ?? 0) - settledGoods.settled[i]! : scaledBuckets[i]!.amount)));

        if (postGrni) {
          const grnInvAmt = Math.round(
            enriched
              .filter((l) => isPhysicalProduct(l.productType))
              .reduce((s, l) => s + Math.max(0, l.quantity * l.unitCost), 0) * 100,
          ) / 100;
          await ensureSystemAccount(
            user.tenantId,
            '2150',
            'Goods Received Not Invoiced',
            'liability',
            'credit',
          );
          postingLines = onInventoryAccounts(
            buildGrnPosting({
              inventoryAmount: grnInvAmt,
              memo: documentNumber,
            }),
            enriched.filter((l) => isPhysicalProduct(l.productType)).map((l) => [l.inventoryAccountCode, Math.max(0, l.quantity * l.unitCost)] as const),
          );
          accountingType = 'goods_receipt';
          direction = 'move_money';
          paymentAccountCode = '5100';
          postedTotal = grnInvAmt;
        } else if (parsed.documentType === 'sales_return') {
          const returnInput = {
            lines: saleLines,
            headerDiscount,
            refundCashAccountCode: parsed.paymentAccountCode ?? null,
            vatRatePercent: returnVatRate,
            memo: documentNumber,
          };
          let built = buildSalesReturnPosting(returnInput);
          // A POS sale paid partly with points gives the points back first, cash after (docs/LOYALTY_POINTS_DESIGN.md section 3).
          if (linkedSource?.documentType === 'pos_sale' && parsed.sourceDocumentId && !asDraft) {
            loyaltyCfg = await loyaltySettings(user.tenantId);
            loyaltyReturn = await planReturn({ tenantId: user.tenantId, sourceDocumentId: parsed.sourceDocumentId, returnTotal: built.grandTotal }, loyaltyCfg);
            if (loyaltyReturn.tender) {
              await ensureLoyaltyAccounts(user.tenantId, loyaltyCfg);
              built = buildSalesReturnPosting({ ...returnInput, pointsRefund: loyaltyReturn.tender });
            }
          }
          postingLines = built.lines;
          // What was billed up front and never earned comes off the promise first (docs/DEFERRED_REVENUE_DESIGN.md section 4).
          if (linkedSource?.documentType === 'sales_invoice') {
            const before = (key: string) => linkedPrior.priorReturnLines.filter((l) => lineMatchKey(l.productId, l.description) === key).reduce((t, l) => t + l.quantity, 0);
            const debits = new Map(postingLines.filter((l) => l.accountCode === '4100' && l.side === 'debit').map((l) => [l.departmentId ?? '', l.amount]));
            creditParts = await planCredit(user.tenantId, {
              sourceDocumentId: linkedSource.id,
              issueDate: parsed.issueDate,
              lines: enriched.filter((l) => l.productId || !l.accountCode || l.accountCode === '4100').map((l) => ({ key: lineMatchKey(l.productId, l.description), quantity: l.quantity, net: l.lineTotal, departmentId: l.departmentId })),
              sold: linkedSourceLines.map((l) => {
                const key = lineMatchKey(l.productId, l.description);
                return { documentLineId: l.id, key, quantity: Number(l.quantity), returnedBefore: before(key) };
              }),
              debits,
            });
            postingLines = takeFromPromise(postingLines, creditParts);
          }
          accountingType = 'sales_return';
          direction = 'money_out';
          paymentAccountCode = parsed.paymentAccountCode ?? '1300';
          postedTotal = built.grandTotal;
          docTaxTotal = built.vatTotal;
          docTotal = built.grandTotal;
        } else if (parsed.documentType === 'cash_purchase') {
          const expenseCode = enriched[0]?.accountCode || '6800';
          const forceInventory = enriched.some((l) => isPhysicalProduct(l.productType));
          const payCode = parsed.paymentAccountCode || '1000';
          if (grniClearAmount > 0) {
            await ensureSystemAccount(
              user.tenantId,
              '2150',
              'Goods Received Not Invoiced',
              'liability',
              'credit',
            );
          }
          postingLines = buildCashPurchasePosting({
            total: supplyExVat,
            expenseAccountCode: expenseCode,
            paymentAccountCode: payCode,
            memo: documentNumber,
            isInventoryPurchase: forceInventory,
            vatRatePercent: effectiveVatRate,
            vatAmount: vatTotal,
            landedExtra,
            lineBuckets: scaledBuckets,
            grniClearAmount,
            priceToCogs: settledGoods.toCogs,
          });
          postingLines = onInventoryAccounts(postingLines, billShares);
          accountingType = 'purchase';
          direction = 'money_out';
          paymentAccountCode = payCode;
          postedTotal = total;
        } else if (isPurchaseBillType(parsed.documentType)) {
          const expenseCode = enriched[0]?.accountCode || '6800';
          const forceInventory =
            parsed.documentType === 'import_purchase' ||
            enriched.some((l) => isPhysicalProduct(l.productType));
          if (grniClearAmount > 0) {
            await ensureSystemAccount(
              user.tenantId,
              '2150',
              'Goods Received Not Invoiced',
              'liability',
              'credit',
            );
          }
          postingLines = buildVendorBillPosting({
            total: supplyExVat,
            expenseAccountCode: expenseCode,
            memo: documentNumber,
            isInventoryPurchase: forceInventory,
            vatRatePercent: effectiveVatRate,
            vatAmount: vatTotal,
            // Landed extras on any bill (import or local) when provided
            landedExtra,
            lineBuckets: scaledBuckets,
            grniClearAmount,
            priceToCogs: settledGoods.toCogs,
          });
          postingLines = onInventoryAccounts(postingLines, billShares);
          accountingType = parsed.documentType === 'import_purchase' ? 'import_purchase' : 'invoice_bill';
          direction = 'money_out';
          paymentAccountCode = '2100';
          postedTotal = total;
        } else if (parsed.documentType === 'purchase_return') {
          const expenseCode = enriched[0]?.accountCode || '6800';
          // Cash purchase returns refund cash; credit bills reduce AP
          const refundCash = purchaseReturnRefundCashAccount({
            sourceDocumentType: linkedSource?.documentType ?? null,
            paymentAccountCode: parsed.paymentAccountCode,
            hasSource: Boolean(parsed.sourceDocumentId),
          });
          postingLines = buildPurchaseReturnPosting({
            total: supplyExVat,
            expenseAccountCode: expenseCode,
            isInventoryPurchase: enriched.some((l) => isPhysicalProduct(l.productType)),
            memo: documentNumber,
            vatRatePercent: returnVatRate,
            refundCashAccountCode: refundCash,
            lineBuckets: scaledBuckets,
            inventoryCost:
              costingMethod === 'fifo'
                ? enriched.reduce((s, l) => s + (isPhysicalProduct(l.productType) ? (l.totalCost ?? l.quantity * l.unitCost) : 0), 0)
                : undefined,
          });
          postingLines = onInventoryAccounts(
            postingLines,
            goodsShares(enriched, enriched.map((l, i) => -(isPhysicalProduct(l.productType) && costingMethod === 'fifo' ? (l.totalCost ?? l.quantity * l.unitCost) : scaledBuckets[i]!.amount))),
          );
          accountingType = 'purchase_return';
          direction = 'money_in';
          paymentAccountCode = refundCash ?? '2100';
          postedTotal = total;
        } else {
          // sales_invoice | pos_sale
          const cashCode =
            parsed.documentType === 'pos_sale'
              ? parsed.paymentAccountCode || '1000'
              : parsed.paymentAccountCode || null;
          const postingVatRate =
            appliesSalesVat && supplyExVat > 0 ? (vatTotal / supplyExVat) * 100 : 0;
          // A delivery fee on the invoice is owed with the sale: income of its own on 4050. As freight it is outside VAT
          // (before R2c it was in the document total but not in the entry, CG-A05); as a delivery line (a company that
          // charges VAT on delivery, v2.70.0) it is taxed like the goods.
          if (landedExtra > 0 || enriched.some((l) => !l.productId && l.revenueAccountCode === DELIVERY_CHARGES_ACCOUNT.code)) {
            await ensureSystemAccount(
              user.tenantId,
              DELIVERY_CHARGES_ACCOUNT.code,
              DELIVERY_CHARGES_ACCOUNT.name,
              DELIVERY_CHARGES_ACCOUNT.type,
              DELIVERY_CHARGES_ACCOUNT.normalSide,
            );
          }
          const saleInput = {
            lines: saleLines,
            headerDiscount,
            settledCashAccountCode: cashCode,
            vatRatePercent: postingVatRate,
            deliveryCharge: landedExtra,
            memo: taxInvoiceNumber ?? documentNumber,
          };
          let built = buildSalesInvoicePosting(saleInput);
          const others = parsed.documentType === 'pos_sale' ? (parsed.otherPayments ?? []) : [];
          // Loyalty points paying part of a POS sale: checked and the customer's points locked here, written after the document.
          if (parsed.documentType === 'pos_sale' && parsed.loyaltyPoints && !asDraft) {
            loyaltyCfg = await loyaltySettings(user.tenantId);
            loyaltyRedeem = await planRedeem(
              { tenantId: user.tenantId, partyId: party.id, partyName: party.name, points: parsed.loyaltyPoints, billTotal: built.grandTotal },
              loyaltyCfg,
            );
            await ensureLoyaltyAccounts(user.tenantId, loyaltyCfg);
          }
          const pointsTender = loyaltyRedeem?.tender;
          if (others.length > 0 || pointsTender) {
            const rest =
              (Math.round(built.grandTotal * 100) -
                others.reduce((t, p) => t + Math.round(p.amount * 100), 0) -
                Math.round((pointsTender?.amount ?? 0) * 100)) /
              100;
            if (rest < 0) throw new Error(pointsTender ? 'The points, card and bank parts are more than the sale.' : 'The card and bank parts are more than the sale.');
            built = buildSalesInvoicePosting({
              ...saleInput,
              ...(others.length > 0 ? { cashSplit: [{ accountCode: cashCode!, amount: rest }, ...others] } : {}),
              ...(pointsTender ? { pointsTender } : {}),
            });
            // VAT on the cash part only (company setting) moves the points part's VAT into revenue.
            if (pointsTender && built.vatTotal !== docTaxTotal) {
              docTaxTotal = built.vatTotal;
              supplyExVat = built.netTotal;
            }
          }
          postingLines = built.lines;
          paymentAccountCode = cashCode ?? '1300';
          direction = 'money_in';
          accountingType = cashCode ? 'sale' : 'invoice_bill';
          postedTotal = built.grandTotal;
          amountInWords = amountInWordsLkr(built.grandTotal);
        }

        // Exempt or shared use claims only part of the VAT; the rest goes on the cost lines. Worked out here, in the posting
        // transaction, from the month's sales so far or the fixed ratio; a purchase return follows its original (CG-T04, G20).
        const isPurchasePosting =
          !postGrni && (parsed.documentType === 'cash_purchase' || parsed.documentType === 'purchase_return' || isPurchaseBillType(parsed.documentType));
        if (isPurchasePosting && postingLines && postingLines.length > 0) {
          const vatOnEntry = Math.round(postingLines.filter((l) => l.accountCode === '2300').reduce((t, l) => t + l.amount, 0) * 100) / 100;
          vatPlan = await planApportionment({
            tenantId: user.tenantId,
            use: docInputVatUse,
            documentType: parsed.documentType,
            vatAmount: vatOnEntry,
            stdNet: Math.round((supplyExVat + (parsed.documentType === 'purchase_return' ? 0 : chargesWithVat)) * 100) / 100,
            issueDate: parsed.issueDate,
            hasStock: parsed.documentType === 'import_purchase' || enriched.some((l) => isPhysicalProduct(l.productType)),
            source: linkedSource ? { documentId: linkedSource.id, transactionId: linkedSource.transactionId } : null,
          });
          if (vatPlan) {
            postingLines = applyInputVatApportionment(postingLines, {
              vatAccountCode: '2300',
              claimableCents: vatPlan.claimable,
              blockedCents: vatPlan.blocked,
              blockedAccountCode: vatPlan.blockedAccountCode,
            });
            docInputVatUse = vatPlan.use;
          }
        }

        // Resolve account ids and write journal (skip empty GRN with zero inventory value)
        if (postingLines && postingLines.length > 0) {
          const accountMap = new Map<string, { id: string; code: string; name: string }>();
          for (const pl of postingLines) {
            if (!accountMap.has(pl.accountCode)) {
              accountMap.set(pl.accountCode, await resolveAccount(user.tenantId, pl.accountCode));
            }
          }
          const paymentAccount =
            accountMap.get(paymentAccountCode) ??
            (await resolveAccount(user.tenantId, paymentAccountCode));

          const posted = await postOperation({
            tenantId: user.tenantId,
            userId: user.id,
            operationKey: childKey(postKey, 'entry'),
            kind: OPERATION_KIND[parsed.documentType] ?? 'sales_invoice',
            source: { kind: 'business_document', id: documentId },
            date: parsed.issueDate,
            partyId: party.id,
            transaction: {
              accountingType,
              direction,
              party: party.name,
              description:
                `${taxInvoiceNumber ?? documentNumber}: ${enriched[0]?.description ?? parsed.documentType}`.slice(
                  0,
                  1000,
                ),
              amount: postedTotal.toFixed(2),
              paymentMethod:
                paymentAccount.code === '1000'
                  ? 'Cash'
                  : paymentAccount.code === '1200'
                    ? 'Card'
                    : paymentAccount.code === '1100'
                      ? 'Bank'
                      : 'Credit',
              paymentAccountId: paymentAccount.id,
              categoryCode: postingLines.find(
                (l) =>
                  l.accountCode === '4000' ||
                  l.accountCode === '4100' ||
                  l.accountCode === '5100' ||
                  l.accountCode.startsWith('6'),
              )?.accountCode,
              categoryConfidence: '1.00',
              categorySource: 'document',
              invoiceRef: documentNumber,
              isAlreadySettled: settled || parsed.documentType === 'pos_sale' || postGrni,
              notes: parsed.notes,
              brandId: dimensions.brandId ?? undefined,
              locationId: dimensions.locationId ?? undefined,
              departmentId: parsed.departmentId ?? undefined,
            },
            departmentRule: isPosDoc ? undefined : parsed.departmentRule,
            memo: `${documentNumber} ${party.name}`,
            lines: postingLines.map((pl) => ({
              accountId: accountMap.get(pl.accountCode)!.id,
              side: pl.side,
              amount: pl.amount.toFixed(2),
              memo: pl.memo,
              departmentId: pl.departmentId,
            })),
            audit: documentAudit(),
          });
          transactionId = posted.transactionId;
          postedAt = new Date();
          entryLines = postingLines;
        }
      }

      const headerValues = {
        userId: user.id,
        partyId: party.id,
        transactionId,
        documentType: parsed.documentType,
        documentNumber,
        issueDate: parsed.issueDate,
        dueDate: parsed.dueDate || null,
        status,
        sourceDocumentId: parsed.sourceDocumentId ?? null,
        discountId: parsed.discountId ?? null,
        discountTotal: headerDiscount.toFixed(2),
        brandId: dimensions.brandId,
        locationId: dimensions.locationId,
        departmentId: parsed.departmentId ?? null,
        subtotal: supplyExVat.toFixed(2),
        taxTotal: docTaxTotal.toFixed(2),
        total: docTotal.toFixed(2),
        paidAmount:
          settled || parsed.documentType === 'pos_sale' || parsed.documentType === 'cash_purchase'
            ? docTotal.toFixed(2)
            : '0',
        balanceDue:
          settled ||
          parsed.documentType === 'pos_sale' ||
          parsed.documentType === 'cash_purchase' ||
          parsed.documentType === 'goods_receipt'
            ? '0'
            : docTotal.toFixed(2),
        currency: fx?.currency ?? 'LKR',
        ...(fx ? foreignHeader(fx, { lines: enriched, headerDiscount, vat: docTaxTotal, total: docTotal }) : { fxRate: null, fxTotal: null, fxTax: null, fxDiscount: null, fxCharges: null }),
        notes: parsed.notes ?? null,
        saleChannel,
        invoiceKind,
        // A tax invoice must show a date of supply (gazette 2481/22): the invoice date unless another was entered.
        deliveryDate: parsed.deliveryDate || (taxInvoiceNumber ? parsed.issueDate : null),
        placeOfSupply: parsed.placeOfSupply || null,
        paymentMode: parsed.paymentMode || null,
        taxInvoiceNumber,
        supplierInvoiceNumber: parsed.supplierInvoiceNumber?.trim() || null,
        originalNumber,
        exportCountry: saleChannel === 'export' ? parsed.exportCountry || null : null,
        exportRef: saleChannel === 'export' ? parsed.exportRef || null : null,
        additionalInfo: parsed.additionalInfo || null,
        freightAmount: freightAmount.toFixed(2),
        dutyAmount: dutyAmount.toFixed(2),
        otherCharges: otherCharges.toFixed(2),
        vatRate:
          parsed.documentType === 'sales_return' && docTaxTotal > 0
            ? supplyExVat > 0
              ? ((docTaxTotal / supplyExVat) * 100).toFixed(2)
              : effectiveVatRate.toFixed(2)
            : effectiveVatRate.toFixed(2),
        amountInWords:
          amountInWords ??
          (appliesSalesVat ||
          appliesPurchaseVat ||
          isPosSale ||
          (parsed.documentType === 'sales_return' && settled)
            ? amountInWordsLkr(docTotal)
            : null),
        purchaserTin: parsed.purchaserTin || party.tin || null,
        purchaserPhone: parsed.purchaserPhone || party.phoneMobile || party.phone || null,
        purchaserAddress: parsed.purchaserAddress || party.addressLine1 || party.address || null,
        registerId: parsed.registerId ?? null,
        shiftId: parsed.shiftId ?? null,
        posMode:
          parsed.posMode ??
          (isPosSale ? 'sale' : parsed.documentType === 'sales_return' ? 'return' : null),
        sourcePosSaleId: parsed.sourcePosSaleId ?? null,
        postedAt,
        inputVatUse: docInputVatUse,
      };

      let document: { id: string };
      if (parsed.existingDraftId) {
        await db()
          .update(businessDocuments)
          .set({ ...headerValues, updatedAt: new Date() })
          .where(
            and(
              eq(businessDocuments.id, parsed.existingDraftId),
              eq(businessDocuments.tenantId, user.tenantId),
            ),
          );
        await db()
          .update(businessDocumentLines)
          .set({ voidedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(businessDocumentLines.documentId, parsed.existingDraftId),
              eq(businessDocumentLines.tenantId, user.tenantId),
              isNull(businessDocumentLines.voidedAt),
            ),
          );
        document = { id: parsed.existingDraftId };
      } else {
        const [inserted] = await db()
          .insert(businessDocuments)
          .values({ id: documentId, tenantId: user.tenantId, ...headerValues })
          .returning({ id: businessDocuments.id });
        if (!inserted) throw new Error('Could not create document.');
        document = inserted;
      }
      if (vatPlan && transactionId) {
        await recordApportionment({ tenantId: user.tenantId, userId: user.id, documentId: document.id, transactionId, issueDate: parsed.issueDate, plan: vatPlan });
      }

      // Multi sales-order → invoice links
      const orderIds = [
        ...(parsed.sourceOrderIds ?? []),
        ...(parsed.sourceDocumentId ? [parsed.sourceDocumentId] : []),
      ].filter((v, i, a) => a.indexOf(v) === i);

      const insertedRentalLines: {
        documentLineId: string;
        productId: string | null;
        productType: string;
        quantity: number;
      }[] = [];

      const scheduled: Parameters<typeof recordSchedules>[1]['lines'] = [];
      for (const [lineIndex, line] of enriched.entries()) {
        let accountId: string | null = null;
        const code = line.accountCode || (isSales ? '4000' : '6800');
        try {
          const acc = await resolveAccount(user.tenantId, code);
          accountId = acc.id;
        } catch {
          accountId = null;
        }

        const [docLine] = await db()
          .insert(businessDocumentLines)
          .values({
            tenantId: user.tenantId,
            documentId: document.id,
            productId: line.productId ?? null,
            accountId,
            departmentId: line.departmentId ?? null,
            description: line.description,
            quantity: line.quantity.toFixed(4),
            unitPrice: line.unitPrice.toFixed(2),
            unitCost: line.unitCost.toFixed(2),
            lineRef: line.sku?.trim() || null,
            discountPercent:
              line.discountType === 'percent' && Number(line.discountValue ?? 0) > 0
                ? Number(line.discountValue).toFixed(2)
                : '0',
            discountAmount: line.discountAmount.toFixed(2),
            lineTotal: line.lineTotal.toFixed(2),
            fxUnitPrice: fx ? foreignPrice(fx, line).toFixed(4) : null,
            fxDiscount: fx ? (line.fxDiscount ?? line.discountAmount / Number(fx.rate)).toFixed(2) : null,
            earnFirstMonth: earned[lineIndex]?.firstMonth ?? null,
            earnMonths: earned[lineIndex]?.months ?? null,
            earnMethod: earned[lineIndex]?.method ?? null,
          })
          .returning({ id: businessDocumentLines.id });
        const earnOver = earned[lineIndex];
        if (earnOver && deferralAccount) {
          scheduled.push({ documentLineId: docLine.id, earnOver, incomeCode: line.revenueAccountCode, departmentId: line.departmentId ?? parsed.departmentId ?? null, entryDepartmentId: line.departmentId ?? null, net: line.lineTotal });
        }
        insertedRentalLines.push({
          documentLineId: docLine.id,
          productId: line.productId ?? null,
          productType: line.productType,
          quantity: line.quantity,
        });

        // Stock qty for physical products: sales/returns, GRN, purchases (respect GRN match)
        // Pending-approval bills skip stock until approved
        if (line.productId && isPhysicalProduct(line.productType) && !needsApproval && !asDraft) {
          const isSalesReturn = parsed.documentType === 'sales_return';
          const isSale = ['sales_invoice', 'pos_sale', 'customer_invoice'].includes(parsed.documentType);
          const isPurchase = isStockInPurchaseType(parsed.documentType);
          const isPurchaseReturn = parsed.documentType === 'purchase_return';
          const isGrn = parsed.documentType === 'goods_receipt';
          let delta = 0;
          if (postsToGl(parsed.documentType) || isGrn) {
            if (isSale) delta = -line.quantity;
            if (isSalesReturn) delta = line.quantity;
            if (isPurchaseReturn) delta = -line.quantity;
            if (isGrn) delta = line.quantity;
            if (isPurchase) {
              // Goods receipts already put this part in stock.
              delta = Math.max(0, Math.round((line.quantity - (line.receivedQty ?? 0)) * 10000) / 10000);
            }
          }
          if (delta !== 0) {
            if (delta > 0 && (isPurchase || isGrn)) {
              const [laterSale] = await db()
                .select({ id: inventoryMovements.id })
                .from(inventoryMovements)
                .where(
                  and(
                    eq(inventoryMovements.tenantId, user.tenantId),
                    eq(inventoryMovements.productId, line.productId),
                    eq(inventoryMovements.movementType, 'sale'),
                    sql`${inventoryMovements.movementDate} > ${parsed.issueDate}`,
                  ),
                )
                .limit(1);
              if (laterSale) {
                throw new Error(
                  'Cannot backdate a stock receipt before a later valued sale. Use a controlled correction.',
                );
              }
            }
            // For average cost receipts, read qty before this movement
            let qtyBefore = 0;
            let costBefore = 0;
            if ((isPurchase || isGrn) && delta > 0 && costingMethod === 'average' && line.unitCost > 0) {
              qtyBefore = await productQtyOnHand(user.tenantId, line.productId);
              const [p] = await db()
                .select({ unitCost: inventoryProducts.unitCost })
                .from(inventoryProducts)
                .where(eq(inventoryProducts.id, line.productId))
                .limit(1);
              costBefore = Number(p?.unitCost ?? 0);
            }

            await adjustStock({
              tenantId: user.tenantId,
              userId: user.id,
              productId: line.productId,
              quantityDelta: delta,
              unitCost: line.unitCost,
              movementType: isSalesReturn || isPurchaseReturn ? 'return' : isGrn || isPurchase ? 'purchase' : 'sale',
              date: parsed.issueDate,
              referenceType: 'business_document',
              referenceId: document.id,
              sourceLineId: docLine.id,
              transactionId,
              memo: documentNumber,
              locationId: dimensions.locationId,
              blockNegative: blockNegative && delta < 0,
            });

            if (delta > 0 && !line.lotsRestored) {
              await receiveCostLayer({
                tenantId: user.tenantId,
                productId: line.productId,
                locationId: dimensions.locationId,
                qty: delta,
                unitCost: line.unitCost,
                date: parsed.issueDate,
                sourceType: parsed.documentType,
                sourceId: document.id,
              });
            }
            if (costingMethod === 'fifo') {
              await syncFifoMasterCost(user.tenantId, line.productId);
            }

            // Costing: last cost or weighted average on physical purchase/GRN stock-in
            if ((isPurchase || isGrn) && line.unitCost > 0 && delta > 0 && costingMethod !== 'fifo') {
              const newCost =
                costingMethod === 'average'
                  ? weightedAverageUnitCost(qtyBefore, costBefore, delta, line.unitCost)
                  : line.unitCost;
              await db()
                .update(inventoryProducts)
                .set({ unitCost: newCost.toFixed(2), updatedAt: new Date() })
                .where(
                  and(
                    eq(inventoryProducts.tenantId, user.tenantId),
                    eq(inventoryProducts.id, line.productId),
                  ),
                );
            }
          } else if ((isPurchase || isGrn) && line.unitCost > 0 && costingMethod === 'last') {
            // Bill of fully GRN'd goods: still refresh last cost from invoice price
            await db()
              .update(inventoryProducts)
              .set({ unitCost: line.unitCost.toFixed(2), updatedAt: new Date() })
              .where(
                and(
                  eq(inventoryProducts.tenantId, user.tenantId),
                  eq(inventoryProducts.id, line.productId),
                ),
              );
          }
        }
      }

      let rentalBillingOnly = false;
      if (insertedRentalLines.some((l) => l.productId && isRentalProduct(l.productType))) {
        const persisted = await persistRentalBookings({
          tenantId: user.tenantId,
          userId: user.id,
          userRole: user.role,
          documentId: document.id,
          documentType: parsed.documentType,
          sourceDocumentId: parsed.sourceDocumentId ?? null,
          locationId: dimensions.locationId,
          event: rentalEvent,
          lines: insertedRentalLines,
          skipAvailabilityCheck: true,
        });
        rentalBillingOnly = persisted.billingOnly;
      }

      // Mark source converted only for true conversions (not returns / credits /
      // hire-charge invoices that only link the live booking, and not after-return
      // hire invoices that bill a reserved/dispatched/returned/deposited order).
      // Honor the skip flag solely on sales invoices so quote→order cannot opt out.
      const skipHireSourceRewrite = skipSourceConversion || rentalBillingOnly;
      if (isSalesInvoiceType && orderIds.length > 0 && !asDraft && !skipHireSourceRewrite) {
        for (const orderId of orderIds) {
          await db().insert(salesInvoiceSources).values({
            tenantId: user.tenantId,
            invoiceId: document.id,
            salesOrderId: orderId,
          });
          await db()
            .update(businessDocuments)
            .set({ status: 'fully_invoiced', updatedAt: new Date() })
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.id, orderId),
                eq(businessDocuments.documentType, 'sales_order'),
              ),
            );
        }
      }
      if (
        !asDraft &&
        parsed.sourceDocumentId &&
        !skipHireSourceRewrite &&
        !['sales_return', 'purchase_return'].includes(parsed.documentType)
      ) {
        await db()
          .update(businessDocuments)
          .set({ status: 'converted', updatedAt: new Date() })
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.sourceDocumentId),
            ),
          );
      }

      // Income earned over time: its schedules, and what a credit note takes back, belong to this same transaction (guard G21, CG-A14).
      if (transactionId && deferralAccount && scheduled.length) {
        await recordSchedules({ tenantId: user.tenantId, userId: user.id }, { documentId: document.id, partyId: party.id, account: deferralAccount, entry: entryLines, lines: scheduled });
      }
      if (transactionId && creditParts.length) {
        await recordCredit({ tenantId: user.tenantId, userId: user.id }, { parts: creditParts, issueDate: parsed.issueDate, transactionId, creditDocumentId: document.id });
      }

      // Loyalty points (docs/LOYALTY_POINTS_DESIGN.md): written in this transaction, after the document they name.
      if (!asDraft && transactionId && (loyaltyRedeem || parsed.documentType === 'pos_sale' || loyaltyReturn)) {
        const loyaltyCtx = {
          tenantId: user.tenantId,
          userId: user.id,
          partyName: party.name,
          brandId: dimensions.brandId,
          locationId: dimensions.locationId,
        };
        if (loyaltyRedeem) {
          await recordRedeem(
            { tenantId: user.tenantId, userId: user.id, partyId: party.id, documentId: document.id, transactionId, date: parsed.issueDate, operationKey: postKey },
            loyaltyRedeem,
          );
        }
        if (parsed.documentType === 'pos_sale' && parsed.loyaltyEarn !== false) {
          loyaltyCfg ??= await loyaltySettings(user.tenantId);
          await earnOnSale(
            loyaltyCtx,
            {
              partyId: party.id,
              documentId: document.id,
              documentNumber,
              date: parsed.issueDate,
              operationKey: postKey,
              sale: {
                totalInclVat: docTotal,
                netExclVat: supplyExVat,
                exemptAmount: Math.max(0, Math.round((supplyExVat - taxableNet) * 100) / 100),
                pointsPaid: loyaltyRedeem?.tender.amount ?? 0,
              },
            },
            loyaltyCfg,
          );
        }
        if (loyaltyReturn && loyaltyCfg && parsed.sourceDocumentId) {
          await recordReturn(
            loyaltyCtx,
            {
              partyId: party.id,
              sourceDocumentId: parsed.sourceDocumentId,
              returnDocumentId: document.id,
              returnNumber: documentNumber,
              transactionId,
              date: parsed.issueDate,
              operationKey: postKey,
              returnTotal: docTotal,
              returnNet: supplyExVat,
            },
            loyaltyReturn,
            loyaltyCfg,
          );
        }
      }

      // P1: apply return against source open balance (subledger integrity).
      // Marks both source invoice/bill and this credit as settled for the applied amount
      // so party AR/AP rollups do not double-count. Cash refunds keep the original receipt
      // and settle the credit through the cash/bank control account.
      if (
        parsed.sourceDocumentId &&
        ['sales_return', 'purchase_return'].includes(parsed.documentType) &&
        postsToGl(parsed.documentType) &&
        !needsApproval &&
        !cashRefund
      ) {
        const [src] = await db()
          .select()
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, user.tenantId),
              eq(businessDocuments.id, parsed.sourceDocumentId),
              isNull(businessDocuments.voidedAt),
            ),
          )
          .limit(1);
        if (src?.transactionId && transactionId) {
          const applyAmt = Math.min(Number(src.balanceDue), docTotal);
          if (applyAmt > 0.005) {
            // Close applied portion on the return / credit note
            const retBal = Math.max(0, docTotal - applyAmt);
            await db()
              .update(businessDocuments)
              .set({
                paidAmount: applyAmt.toFixed(2),
                balanceDue: retBal.toFixed(2),
                status: retBal <= 0.005 ? 'paid' : 'partial',
                updatedAt: new Date(),
              })
              .where(eq(businessDocuments.id, document.id));

            const owed = fx ? await openForeign(user.tenantId, src.id) : null;
            // Settles the source document too.
            await allocate({
              tenantId: user.tenantId,
              operationKey: childKey(postKey!, 'allocation'),
              paymentTransactionId: transactionId,
              invoiceTransactionId: src.transactionId,
              amount: applyAmt.toFixed(2),
            });
            if (owed) await recordForeignCredit({ tenantId: user.tenantId, userId: user.id }, owed, { transactionId, amount: applyAmt });
          }
        }
      }
      if (fx && !fx.source && transactionId) await saveRate({ tenantId: user.tenantId, userId: user.id }, { currency: fx.currency, date: parsed.issueDate, rate: fx.rate }, { keep: true });

      // A posted entry already wrote this row.
      if (!transactionId) {
        await db().insert(auditLog).values({ tenantId: user.tenantId, userId: user.id, action: 'CREATE', ...documentAudit() });
      }

      return { ok: true as const, id: document.id };
      });
    });
    committedId = id;
    // Websites see stock moved by invoices, POS, purchases and returns (commerce posts emit their own).
    if (parsed.intent !== 'draft' && !opts?.forceBlockNegative) {
      await notifyCommerce(
        user.tenantId,
        parsed.lines.map((line) => line.productId),
        'inventory',
      );
    }

    revalidatePath('/sales/quotations');
    revalidatePath('/sales/orders');
    revalidatePath('/sales/invoices');
    revalidatePath('/sales/returns');
    revalidatePath('/sales/pos');
    revalidatePath('/purchase/orders');
    revalidatePath('/purchase/purchases');
    revalidatePath('/purchase/import');
    revalidatePath('/purchase/expenses');
    revalidatePath('/purchase/receipts');
    revalidatePath('/purchase/returns');
    revalidatePath('/purchase/payments');
    revalidatePath('/purchase/aging');
    revalidatePath('/purchase/bills');
    revalidatePath('/documents');
    revalidatePath('/transactions');
    revalidatePath('/journal');
    revalidatePath('/reports');
    revalidatePath('/inventory/products');
    revalidatePath('/inventory/levels');
    revalidatePath('/inventory/calendar');
    if (parsed.intent !== 'draft') {
      await withTenantContext(user.tenantId, () =>
        writeIdempotency(user.tenantId, parsed.idempotencyKey, { ok: true, id }),
      );
    }
    await logIfSlow(`action:create:${parsed.documentType}:${parsed.intent ?? 'post'}`, started, {
      status: 'ok',
      message: id,
    });
    return { ok: true, id };
  } catch (error) {
    const message = userMessageForError(error, 'Could not create document.');
    const { logOps } = await import('@/lib/ops-log');
    await logOps({ kind: 'error', path: `action:create:${parsedType}`, status: 'error', message });
    if (tenantId && idempotencyKey) {
      const { concludeCommercialCreateClaim } = await import('@/lib/idempotency');
      if (committedId) {
        await withTenantContext(tenantId, () =>
          concludeCommercialCreateClaim(tenantId!, idempotencyKey, {
            outcome: 'uncertain-commit',
            id: committedId!,
          }),
        );
        return { ok: true, id: committedId };
      }
      if (claimed) {
        await withTenantContext(tenantId, () =>
          concludeCommercialCreateClaim(tenantId!, idempotencyKey, { outcome: 'conclusive-failure' }),
        );
      }
    }
    return { ok: false, error: message };
  }
}

export async function createCommercialDocumentFromForm(
  formData: FormData,
): Promise<{ ok: false; error: string } | { ok: true; id: string } | void> {
  const documentType = String(formData.get('documentType') ?? 'quotation') as z.infer<typeof createSchema>['documentType'];
  const lineCount = Number(formData.get('lineCount') ?? 1);
  const lines = [];
  let percentOver100 = false;
  for (let i = 0; i < lineCount; i++) {
    const description = String(formData.get(`line_${i}_description`) ?? '').trim();
    const quantity = Number(String(formData.get(`line_${i}_quantity`) ?? '1').replace(/[^0-9.-]/g, '')) || 1;
    const unitPrice = Number(String(formData.get(`line_${i}_unitPrice`) ?? '0').replace(/[^0-9.-]/g, '')) || 0;
    const productId = String(formData.get(`line_${i}_productId`) ?? '');
    const discountAmount = Number(String(formData.get(`line_${i}_discount`) ?? '0').replace(/[^0-9.-]/g, '')) || 0;
    const discountTypeRaw = String(formData.get(`line_${i}_discountType`) ?? 'percent');
    const discountType = discountTypeRaw === 'fixed' ? ('fixed' as const) : ('percent' as const);
    const discountValue = Number(String(formData.get(`line_${i}_discountValue`) ?? '0').replace(/[^0-9.-]/g, '')) || 0;
    if (!description && !productId) continue;
    if (percentDiscountOver100(discountType, discountValue)) percentOver100 = true;
    lines.push({
      productId: productId || null,
      description: description || 'Line item',
      quantity,
      unitPrice,
      unitCost: 0,
      discountAmount,
      discountType,
      discountValue,
      sku: String(formData.get(`line_${i}_sku`) ?? '').trim() || undefined,
      accountCode: String(formData.get(`line_${i}_accountCode`) ?? '') || undefined,
      // The form says how the line is earned only when it shows the switch; otherwise the product decides.
      earnOver:
        formData.get(`line_${i}_earnAsked`) !== '1'
          ? undefined
          : formData.get(`line_${i}_earnOver`) === '1'
            ? { firstMonth: String(formData.get(`line_${i}_earnFirst`) ?? ''), months: Number(formData.get(`line_${i}_earnMonths`)) || 0, method: formData.get(`line_${i}_earnMethod`) === 'by_day' ? ('by_day' as const) : ('by_month' as const) }
            : null,
      departmentId: String(formData.get(`line_${i}_departmentId`) ?? '') || null,
    });
  }

  if (lines.length === 0) {
    lines.push({
      productId: null,
      description: String(formData.get('description') ?? 'Item'),
      quantity: Number(String(formData.get('quantity') ?? '1').replace(/[^0-9.-]/g, '')) || 1,
      unitPrice: Number(String(formData.get('unitPrice') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
      unitCost: 0,
      discountAmount: 0,
      accountCode: String(formData.get('accountCode') ?? '') || undefined,
    });
  }

  const selectedParty = String(formData.get('partyName') ?? '').trim();
  const overrideParty = String(formData.get('partyNameOverride') ?? '').trim();
  const selectedPartyIdRaw = String(formData.get('partyId') ?? '').trim();
  // The picker's id only counts when the user did not type a new name instead.
  const selectedPartyId =
    !overrideParty && selectedParty && /^[0-9a-f-]{36}$/i.test(selectedPartyIdRaw) ? selectedPartyIdRaw : null;
  let partyName =
    overrideParty ||
    (selectedParty && selectedParty !== '__new__' ? selectedParty : '') ||
    overrideParty;

  const listPath: Record<string, string> = {
    quotation: '/sales/quotations',
    sales_order: '/sales/orders',
    sales_invoice: '/sales/invoices',
    sales_return: '/sales/returns',
    pos_sale: '/sales/pos',
    purchase_order: '/purchase/orders',
    purchase: '/purchase/purchases',
    import_purchase: '/purchase/import',
    cash_purchase: '/purchase/expenses',
    goods_receipt: '/purchase/receipts',
    purchase_return: '/purchase/returns',
    vendor_bill: '/purchase/purchases',
  };
  if (percentOver100) {
    return { ok: false, error: PERCENT_DISCOUNT_OVER_100_MESSAGE };
  }

  const headerTypeRaw = String(formData.get('headerDiscountType') ?? '');
  const headerDiscountType =
    headerTypeRaw === 'percent' || headerTypeRaw === 'fixed' ? headerTypeRaw : null;
  const headerValueRaw = String(formData.get('headerDiscountValue') ?? '').trim();
  const headerDiscountValue =
    headerValueRaw === '' ? null : Number(headerValueRaw.replace(/[^0-9.-]/g, '')) || 0;
  if (headerDiscountType === 'percent' && headerDiscountValue != null && headerDiscountValue > 100 + 0.0001) {
    return { ok: false, error: PERCENT_HEADER_DISCOUNT_OVER_100_MESSAGE };
  }
  const purchasePartyTypes = new Set([
    'purchase_order',
    'purchase',
    'import_purchase',
    'cash_purchase',
    'goods_receipt',
    'purchase_return',
    'vendor_bill',
  ]);
  if (!partyName) {
    if (purchasePartyTypes.has(documentType)) {
      return { ok: false, error: 'Enter a vendor name or pick a vendor.' };
    }
    partyName = 'Walk-in';
  }

  // Input VAT apportionment: when the form asks what the VAT is for, an answer is required (nothing is defaulted silently).
  const inputVatRaw = String(formData.get('inputVatUse') ?? '');
  const inputVatUse = inputVatRaw === 'taxable' || inputVatRaw === 'exempt' || inputVatRaw === 'common' ? inputVatRaw : undefined;
  if (formData.get('inputVatAsked') === '1' && !inputVatUse) {
    return { ok: false, error: 'Choose what the VAT on this bill is for.' };
  }

  const sourceOrderIds = formData
    .getAll('sourceOrderIds')
    .map(String)
    .filter((id) => id && id.length > 10);

  const result = await createCommercialDocument({
    documentType,
    partyName,
    partyId: selectedPartyId,
    currency: String(formData.get('currency') ?? '') || undefined,
    fxRate: String(formData.get('fxRate') ?? '') || undefined,
    issueDate: String(formData.get('issueDate') ?? sriLankaToday()),
    dueDate: String(formData.get('dueDate') ?? ''),
    deliveryDate: String(formData.get('deliveryDate') ?? ''),
    notes: String(formData.get('notes') ?? ''),
    additionalInfo: String(formData.get('additionalInfo') ?? ''),
    discountId: String(formData.get('discountId') ?? '') || null,
    headerDiscount: Number(String(formData.get('headerDiscount') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    headerDiscountType,
    headerDiscountValue,
    sourceDocumentId: String(formData.get('sourceDocumentId') ?? '') || null,
    sourceOrderIds,
    paymentAccountCode: String(formData.get('paymentAccountCode') ?? '') || undefined,
    saleChannel: (String(formData.get('saleChannel') ?? 'local') as 'local' | 'export') || 'local',
    invoiceKind: (String(formData.get('invoiceKind') ?? 'commercial') as 'commercial' | 'tax_invoice') || 'commercial',
    inputVatUse,
    placeOfSupply: String(formData.get('placeOfSupply') ?? ''),
    paymentMode: String(formData.get('paymentMode') ?? ''),
    supplierInvoiceNumber: String(formData.get('supplierInvoiceNumber') ?? ''),
    originalNumber: String(formData.get('originalNumber') ?? ''),
    freightAmount: Number(String(formData.get('freightAmount') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    dutyAmount: Number(String(formData.get('dutyAmount') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    otherCharges: Number(String(formData.get('otherCharges') ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    exportCountry: String(formData.get('exportCountry') ?? ''),
    exportRef: String(formData.get('exportRef') ?? ''),
    purchaserTin: String(formData.get('purchaserTin') ?? ''),
    purchaserPhone: String(formData.get('purchaserPhone') ?? ''),
    purchaserAddress: String(formData.get('purchaserAddress') ?? ''),
    brandId: String(formData.get('brandId') ?? '') || null,
    locationId: String(formData.get('locationId') ?? '') || null,
    ...departmentFromForm(formData.get('departmentId')),
    eventDate: String(formData.get('eventDate') ?? ''),
    hireFrom: String(formData.get('hireFrom') ?? ''),
    hireTo: String(formData.get('hireTo') ?? ''),
    venue: String(formData.get('venue') ?? ''),
    guestCount: (() => {
      const n = parseInt(String(formData.get('guestCount') ?? ''), 10);
      return Number.isFinite(n) ? n : null;
    })(),
    deliverAt: String(formData.get('deliverAt') ?? ''),
    collectAt: String(formData.get('collectAt') ?? ''),
    packingNotes: String(formData.get('packingNotes') ?? ''),
    existingDraftId: String(formData.get('existingDraftId') ?? '') || null,
    idempotencyKey: String(formData.get('idempotencyKey') ?? '') || null,
    confirmOverlap: formData.get('confirmOverlap') === 'on',
    overlapOverrideReason: String(formData.get('overlapOverrideReason') ?? ''),
    intent: ((): 'draft' | 'post' | 'post_print' => {
      const v = String(formData.get('intent') ?? 'post');
      if (v === 'draft' || v === 'post_print') return v;
      return 'post';
    })(),
    invoiceTiming: (() => {
      const v = String(formData.get('invoiceTiming') ?? '');
      return (INVOICE_TIMINGS as readonly string[]).includes(v) ? (v as (typeof INVOICE_TIMINGS)[number]) : undefined;
    })(),
    confirmTimingOverride: formData.get('confirmTimingOverride') === 'on',
    lines,
  });

  const { redirect } = await import('next/navigation');
  const base = listPath[documentType] ?? '/sales/invoices';
  if (!result.ok) {
    const error = result.error ?? 'Could not create document.';
    if (/permission/i.test(error)) {
      redirect(`${base}?flash=denied_write`);
    }
    return { ok: false, error };
  }

  const intent = String(formData.get('intent') ?? 'post');
  if (intent === 'post_print' && result.id) {
    redirect(`${base}?print=${result.id}`);
  }
  // “Post and add next”: the form opens a fresh one itself, with the same date, brand and place.
  if (intent === 'post_next' && result.id) return { ok: true, id: result.id };
  redirect(base);
}

function lineKey(productId: string | null, description: string) {
  return lineMatchKey(productId, description);
}

async function loadLinkedChildrenWithLines(
  tenantId: string,
  ids: string[],
): Promise<
  {
    id: string;
    documentType: string;
    sourceDocumentId: string | null;
    lines: { productId: string | null; description: string; quantity: number }[];
  }[]
> {
  if (ids.length === 0) return [];
  const docs = await db()
    .select({
      id: businessDocuments.id,
      documentType: businessDocuments.documentType,
      sourceDocumentId: businessDocuments.sourceDocumentId,
    })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        inArray(businessDocuments.id, ids),
        isNull(businessDocuments.voidedAt),
      ),
    );
  const lineRows = await db()
    .select({
      documentId: businessDocumentLines.documentId,
      productId: businessDocumentLines.productId,
      description: businessDocumentLines.description,
      quantity: businessDocumentLines.quantity,
    })
    .from(businessDocumentLines)
    .where(
      and(inArray(businessDocumentLines.documentId, ids), isNull(businessDocumentLines.voidedAt)),
    );
  const byDoc = new Map<string, { productId: string | null; description: string; quantity: number }[]>();
  for (const l of lineRows) {
    const arr = byDoc.get(l.documentId) ?? [];
    arr.push({
      productId: l.productId,
      description: l.description,
      quantity: Number(l.quantity),
    });
    byDoc.set(l.documentId, arr);
  }
  return docs.map((d) => ({
    id: d.id,
    documentType: d.documentType,
    sourceDocumentId: d.sourceDocumentId,
    lines: byDoc.get(d.id) ?? [],
  }));
}

/** Qty already billed from this PO (direct bills + bills of GRNs of the PO). */
async function billedQtyByLineKey(tenantId: string, sourceId: string): Promise<Map<string, number>> {
  const direct = await db()
    .select({
      id: businessDocuments.id,
      documentType: businessDocuments.documentType,
    })
    .from(businessDocuments)
    .where(
      and(
        eq(businessDocuments.tenantId, tenantId),
        eq(businessDocuments.sourceDocumentId, sourceId),
        isNull(businessDocuments.voidedAt),
      ),
    );
  const grnIds = direct.filter((d) => d.documentType === 'goods_receipt').map((d) => d.id);
  let grnBillIds: string[] = [];
  if (grnIds.length > 0) {
    const grnBills = await db()
      .select({ id: businessDocuments.id })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, tenantId),
          inArray(businessDocuments.sourceDocumentId, grnIds),
          inArray(businessDocuments.documentType, ['purchase', 'import_purchase', 'vendor_bill', 'cash_purchase']),
          isNull(businessDocuments.voidedAt),
        ),
      );
    grnBillIds = grnBills.map((b) => b.id);
  }
  const allIds = [...new Set([...direct.map((d) => d.id), ...grnBillIds])];
  const children = await loadLinkedChildrenWithLines(tenantId, allIds);
  return billedQtyAgainstPo(sourceId, children);
}

export type PoRemainingLine = {
  id: string;
  productId: string | null;
  description: string;
  orderedQty: number;
  billedQty: number;
  receivedQty: number;
  remainingQty: number;
  remainingReceiveQty: number;
  unitPrice: number;
  unitCost: number;
  discountAmount: number;
};

export async function getPurchaseOrderRemainingLines(poId: string): Promise<{
  ok: boolean;
  error?: string;
  partyName?: string;
  documentNumber?: string;
  status?: string;
  lines?: PoRemainingLine[];
}> {
  try {
    const user = await requireTenantContext();
    return withTenantContext(user.tenantId, async () => {
      const [source] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, poId),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!source || source.documentType !== 'purchase_order') {
        return { ok: false, error: 'Purchase order not found.' };
      }
      const [party] = await db()
        .select({ name: parties.name })
        .from(parties)
        .where(eq(parties.id, source.partyId))
        .limit(1);
      const lines = await db()
        .select()
        .from(businessDocumentLines)
        .where(
          and(
            eq(businessDocumentLines.documentId, poId),
            isNull(businessDocumentLines.voidedAt),
          ),
        );
      const billed = await billedQtyByLineKey(user.tenantId, poId);
      const received = await receivedQtyByLineKey(user.tenantId, poId);
      return {
        ok: true,
        partyName: party?.name ?? 'Unknown',
        documentNumber: source.documentNumber,
        status: source.status,
        lines: lines.map((l) => {
          const ordered = Number(l.quantity);
          const billedQty = billed.get(lineKey(l.productId, l.description)) ?? 0;
          const receivedQty = received.get(lineKey(l.productId, l.description)) ?? 0;
          return {
            id: l.id,
            productId: l.productId,
            description: l.description,
            orderedQty: ordered,
            billedQty,
            receivedQty,
            remainingQty: remainingQty(ordered, billedQty),
            remainingReceiveQty: remainingQty(ordered, receivedQty),
            unitPrice: Number(l.unitPrice),
            unitCost: Number(l.unitCost),
            discountAmount: Number(l.discountAmount),
          };
        }),
      };
    });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not load PO lines.') };
  }
}

export async function convertDocument(
  sourceId: string,
  targetType:
    | 'sales_order'
    | 'sales_invoice'
    | 'purchase_order'
    | 'purchase'
    | 'vendor_bill'
    | 'goods_receipt',
  options?: {
    /** Partial convert: only these lines (qty already remaining-checked by caller) */
    lines?: {
      productId?: string | null;
      description: string;
      quantity: number;
      unitPrice: number;
      unitCost?: number;
      discountAmount?: number;
    }[];
    /** Entered vendor bill number. Source PO/GRN references are not inherited. */
    supplierInvoiceNumber?: string | null;
    /** Override source tax profile when converting to a sales invoice. */
    invoiceKind?: 'commercial' | 'tax_invoice';
    saleChannel?: 'local' | 'export';
    idempotencyKey?: string;
  },
): Promise<{ ok: boolean; error?: string; id?: string }> {
  try {
    const user = await requireTenantContext();
    return withTenantContext(user.tenantId, async () => {
      const [source] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, sourceId),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!source) throw new Error('Source document not found.');

      const [party] = await db()
        .select({ name: parties.name })
        .from(parties)
        .where(eq(parties.id, source.partyId))
        .limit(1);

      const sourceLines = await db()
        .select()
        .from(businessDocumentLines)
        .where(
          and(
            eq(businessDocumentLines.documentId, sourceId),
            isNull(businessDocumentLines.voidedAt),
          ),
        );

      let convertLines = options?.lines;
      if (!convertLines) {
        if (
          source.documentType === 'purchase_order' &&
          (targetType === 'purchase' || targetType === 'goods_receipt')
        ) {
          const billed =
            targetType === 'purchase'
              ? await billedQtyByLineKey(user.tenantId, sourceId)
              : await receivedQtyByLineKey(user.tenantId, sourceId);
          convertLines = sourceLines
            .map((l) => {
              const remaining = Math.max(
                0,
                Number(l.quantity) - (billed.get(lineKey(l.productId, l.description)) ?? 0),
              );
              return {
                productId: l.productId,
                description: l.description,
                quantity: remaining,
                unitPrice: Number(l.unitPrice),
                unitCost: Number(l.unitCost),
                discountAmount: Number(l.discountAmount),
              };
            })
            .filter((l) => l.quantity > 0);
        } else if (source.documentType === 'goods_receipt' && targetType === 'purchase') {
          convertLines = sourceLines.map((l) => ({
            productId: l.productId,
            description: l.description,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
            unitCost: Number(l.unitCost),
            discountAmount: Number(l.discountAmount),
          }));
        } else {
          convertLines = sourceLines.map((l) => ({
            productId: l.productId,
            description: l.description,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
            unitCost: Number(l.unitCost),
            discountAmount: Number(l.discountAmount),
          }));
        }
      }

      const sourceOf = new Map(sourceLines.map((l) => [lineKey(l.productId, l.description), l]));
      convertLines = convertLines
        .filter((l) => l.quantity > 0)
        .map((l) => {
          const from = sourceOf.get(lineKey(l.productId ?? null, l.description));
          const earnOver = from?.earnMonths && from.earnFirstMonth ? { firstMonth: from.earnFirstMonth, months: from.earnMonths, method: from.earnMethod === 'by_day' ? ('by_day' as const) : ('by_month' as const) } : undefined;
          return { ...l, departmentId: from?.departmentId, earnOver };
        });
      if (convertLines.length === 0) throw new Error('No remaining quantity to convert.');

      if (source.documentType === 'purchase_order') {
        const used =
          targetType === 'goods_receipt'
            ? await receivedQtyByLineKey(user.tenantId, source.id)
            : await billedQtyByLineKey(user.tenantId, source.id);
        const ordered = new Map<string, number>();
        for (const l of sourceLines) {
          ordered.set(lineKey(l.productId, l.description), Number(l.quantity));
        }
        for (const line of convertLines) {
          const k = lineKey(line.productId ?? null, line.description);
          const left = remainingQty(ordered.get(k) ?? 0, used.get(k) ?? 0);
          if (qtyExceedsRemaining(line.quantity, left)) {
            throw new Error(targetType === 'goods_receipt' ? GRN_REMAINING_MESSAGE : BILL_REMAINING_MESSAGE);
          }
        }
      }
      if (source.documentType === 'goods_receipt' && targetType === 'purchase') {
        const used = await billedQtyByLineKey(user.tenantId, source.id);
        const ordered = new Map<string, number>();
        for (const l of sourceLines) {
          ordered.set(lineKey(l.productId, l.description), Number(l.quantity));
        }
        for (const line of convertLines) {
          const k = lineKey(line.productId ?? null, line.description);
          const left = remainingQty(ordered.get(k) ?? 0, used.get(k) ?? 0);
          if (qtyExceedsRemaining(line.quantity, left)) {
            throw new Error(GRN_BILL_REMAINING_MESSAGE);
          }
        }
      }

      const rentalFrom = await loadRentalEventForDocument(user.tenantId, sourceId);

      const vatCfg = await loadSalesVatConfig(user.tenantId, source.saleChannel ?? 'local');
      if (options?.invoiceKind === 'tax_invoice' && !vatCfg.vatRegistered) {
        throw new Error(
          isPurchaseCommercialDocument(targetType)
            ? INELIGIBLE_INPUT_VAT_MESSAGE
            : INELIGIBLE_TAX_INVOICE_MESSAGE,
        );
      }
      const taxProfile = resolveSalesTaxProfile({
        vatRegistered: vatCfg.vatRegistered,
        requestedKind: options?.invoiceKind,
        requestedChannel: options?.saleChannel,
        sourceKind: source.invoiceKind,
        sourceChannel: source.saleChannel,
      });

      // Create without auto-marking full converted when partial — createCommercialDocument always marks converted.
      // We'll recompute PO status after.
      const result = await createCommercialDocument({
        documentType: targetType,
        partyName: party?.name ?? 'Unknown',
        issueDate: sriLankaToday(),
        dueDate: source.dueDate ?? '',
        notes: source.notes ?? undefined,
        sourceDocumentId: source.id,
        headerDiscount: Number(source.discountTotal),
        supplierInvoiceNumber: conversionBillSupplierInvoiceNumber(
          targetType,
          options?.supplierInvoiceNumber,
        ),
        paymentMode: source.paymentMode ?? undefined,
        deliveryDate: source.deliveryDate ?? undefined,
        brandId: source.brandId ?? null,
        locationId: source.locationId ?? null,
        departmentId: await departmentStillInUse(user.tenantId, source.departmentId),
        saleChannel: taxProfile.saleChannel,
        invoiceKind: taxProfile.invoiceKind,
        eventDate: rentalFrom?.eventDate || undefined,
        hireFrom: rentalFrom?.hireFrom || undefined,
        hireTo: rentalFrom?.hireTo || undefined,
        venue: rentalFrom?.venue || undefined,
        guestCount: rentalFrom?.guestCount ?? undefined,
        deliverAt: rentalFrom?.deliverAt || undefined,
        collectAt: rentalFrom?.collectAt || undefined,
        packingNotes: rentalFrom?.packingNotes || undefined,
        invoiceTiming: rentalFrom?.invoiceTiming || undefined,
        idempotencyKey: options?.idempotencyKey,
        lines: convertLines,
      });

      if (result.ok && source.documentType === 'purchase_order' && targetType === 'purchase') {
        const remaining = await getPurchaseOrderRemainingLines(sourceId);
        const left = remaining.lines?.reduce((s, l) => s + l.remainingQty, 0) ?? 0;
        await db()
          .update(businessDocuments)
          .set({
            status: left > 0.0001 ? 'partial' : 'converted',
            updatedAt: new Date(),
          })
          .where(
            and(eq(businessDocuments.tenantId, user.tenantId), eq(businessDocuments.id, sourceId)),
          );
      }
      if (result.ok && source.documentType === 'goods_receipt' && targetType === 'purchase') {
        await db()
          .update(businessDocuments)
          .set({ status: 'converted', updatedAt: new Date() })
          .where(
            and(eq(businessDocuments.tenantId, user.tenantId), eq(businessDocuments.id, sourceId)),
          );
        if (source.sourceDocumentId) {
          const remaining = await getPurchaseOrderRemainingLines(source.sourceDocumentId);
          const left = remaining.lines?.reduce((s, l) => s + l.remainingQty, 0) ?? 0;
          await db()
            .update(businessDocuments)
            .set({
              status: left > 0.0001 ? 'partial' : 'converted',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(businessDocuments.tenantId, user.tenantId),
                eq(businessDocuments.id, source.sourceDocumentId),
                eq(businessDocuments.documentType, 'purchase_order'),
              ),
            );
        }
      }

      return result;
    });
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Convert failed.') };
  }
}

export async function convertDocumentAction(formData: FormData): Promise<void> {
  const sourceId = String(formData.get('sourceId') ?? '');
  const targetType = String(formData.get('targetType') ?? 'sales_order') as
    | 'sales_order'
    | 'sales_invoice'
    | 'purchase_order'
    | 'purchase'
    | 'vendor_bill'
    | 'goods_receipt';

  const lineCount = Number(formData.get('lineCount') ?? 0);
  let lines:
    | {
        productId?: string | null;
        description: string;
        quantity: number;
        unitPrice: number;
        unitCost?: number;
        discountAmount?: number;
      }[]
    | undefined;
  if (lineCount > 0) {
    lines = [];
    for (let i = 0; i < lineCount; i++) {
      const qty = Number(String(formData.get(`line_${i}_quantity`) ?? '0').replace(/[^0-9.-]/g, '')) || 0;
      if (qty <= 0) continue;
      lines.push({
        productId: String(formData.get(`line_${i}_productId`) ?? '') || null,
        description: String(formData.get(`line_${i}_description`) ?? 'Line'),
        quantity: qty,
        unitPrice: Number(String(formData.get(`line_${i}_unitPrice`) ?? '0').replace(/[^0-9.-]/g, '')) || 0,
        unitCost: Number(String(formData.get(`line_${i}_unitCost`) ?? '0').replace(/[^0-9.-]/g, '')) || 0,
        discountAmount:
          Number(String(formData.get(`line_${i}_discount`) ?? '0').replace(/[^0-9.-]/g, '')) || 0,
      });
    }
  }

  const supplierInvoiceNumber = String(formData.get('supplierInvoiceNumber') ?? '').trim() || null;
  const kindRaw = String(formData.get('invoiceKind') ?? '').trim();
  const channelRaw = String(formData.get('saleChannel') ?? '').trim();
  const result = await convertDocument(sourceId, targetType, {
    idempotencyKey: String(formData.get('idempotencyKey') ?? ''),
    ...(lines ? { lines } : {}),
    supplierInvoiceNumber,
    ...(kindRaw === 'tax_invoice' || kindRaw === 'commercial'
      ? { invoiceKind: kindRaw as 'commercial' | 'tax_invoice' }
      : {}),
    ...(channelRaw === 'export' || channelRaw === 'local'
      ? { saleChannel: channelRaw as 'local' | 'export' }
      : {}),
  });
  const { redirect } = await import('next/navigation');
  const listPath: Record<string, string> = {
    sales_order: '/sales/orders',
    sales_invoice: '/sales/invoices',
    purchase_order: '/purchase/orders',
    purchase: '/purchase/purchases',
    vendor_bill: '/purchase/purchases',
    goods_receipt: '/purchase/receipts',
  };
  if (!result.ok) {
    const error = result.error ?? 'Convert failed';
    const dest = listPath[targetType] ?? '/purchase/purchases';
    if (/permission/i.test(error)) {
      redirect(`${dest}?flash=denied_write`);
    }
    redirect(`${dest}?err=${encodeURIComponent(error.slice(0, 180))}`);
  }
  if (targetType === 'purchase' && result.id) {
    redirect(`/purchase/purchases/${result.id}`);
  }
  if (targetType === 'goods_receipt' && result.id) {
    redirect(`/purchase/receipts/${result.id}`);
  }
  redirect(listPath[targetType] ?? '/sales/orders');
}

/**
 * Immediate full-source purchase return. Supported UI entry is the qty form at
 * `/purchase/returns/new?from=` (bill detail, list Return, and bill picker).
 * Keep this action for remaining callers; do not use it as the only entry.
 */
export async function createReturnFromBillAction(formData: FormData): Promise<void> {
  const sourceId = String(formData.get('sourceId') ?? '');
  const user = await requireTenantContext();
  const { redirect } = await import('next/navigation');
  const failDest = sourceId ? `/purchase/purchases/${sourceId}` : '/purchase/purchases';
  const detail = await getCommercialDocument(sourceId);
  if (!detail) {
    redirect(`${failDest}?err=${encodeURIComponent('Bill not found.')}`);
    return;
  }
  if (!['purchase', 'import_purchase', 'vendor_bill', 'cash_purchase'].includes(detail.documentType)) {
    redirect(`${failDest}?err=${encodeURIComponent('Returns can only be created from purchase bills.')}`);
    return;
  }

  const lineCount = Number(formData.get('lineCount') ?? 0);
  let lines = detail.lines.map((l) => ({
    productId: null as string | null,
    description: l.description,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    unitCost: 0,
    discountAmount: 0,
    departmentId: l.departmentId,
  }));

  // Prefer product ids from DB lines
  const dbLines = await withTenantContext(user.tenantId, async () =>
    db()
      .select()
      .from(businessDocumentLines)
      .where(
        and(eq(businessDocumentLines.documentId, sourceId), isNull(businessDocumentLines.voidedAt)),
      ),
  );
  lines = dbLines.map((l) => ({
    productId: l.productId,
    description: l.description,
    quantity: Number(l.quantity),
    unitPrice: Number(l.unitPrice),
    unitCost: Number(l.unitCost),
    discountAmount: Number(l.discountAmount),
    departmentId: l.departmentId,
  }));

  if (lineCount > 0) {
    const partial: typeof lines = [];
    for (let i = 0; i < lineCount; i++) {
      const qty = Number(String(formData.get(`line_${i}_quantity`) ?? '0').replace(/[^0-9.-]/g, '')) || 0;
      if (qty <= 0) continue;
      const src = dbLines[i];
      if (!src) continue;
      partial.push({
        productId: src.productId,
        description: src.description,
        quantity: Math.min(qty, Number(src.quantity)),
        unitPrice: Number(src.unitPrice),
        unitCost: Number(src.unitCost),
        discountAmount: 0,
        departmentId: src.departmentId,
      });
    }
    if (partial.length) lines = partial;
  }

  const result = await createCommercialDocument({
    documentType: 'purchase_return',
    partyName: detail.partyName,
    issueDate: sriLankaToday(),
    notes: `Return from ${detail.documentNumber}`,
    sourceDocumentId: sourceId,
    headerDiscount: detail.discountTotal,
    // Cash purchase returns refund cash (not AP)
    paymentAccountCode: detail.documentType === 'cash_purchase' ? '1000' : undefined,
    brandId: detail.brandId ?? null,
    locationId: detail.locationId ?? null,
    departmentId: detail.departmentId,
    idempotencyKey: String(formData.get('idempotencyKey') ?? ''),
    lines,
  });
  if (!result.ok) {
    const error = result.error ?? 'Could not create return';
    const dest = `/purchase/purchases/${sourceId}`;
    if (/permission/i.test(error)) {
      redirect(`${dest}?flash=denied_write`);
    }
    redirect(`${dest}?err=${encodeURIComponent(error.slice(0, 180))}`);
  }
  redirect(result.id ? `/purchase/returns/${result.id}` : '/purchase/returns');
}

/** Combine multiple sales orders into one sales invoice. */
export async function convertMultipleOrdersToInvoice(formData: FormData): Promise<void> {
  const orderIds = formData.getAll('orderIds').map(String).filter(Boolean);
  if (orderIds.length === 0) throw new Error('Select at least one sales order.');

  const user = await requireTenantContext();
  await withTenantContext(user.tenantId, async () => {
    const orders = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.id, orderIds),
          eq(businessDocuments.documentType, 'sales_order'),
          isNull(businessDocuments.voidedAt),
        ),
      );
    if (orders.length === 0) throw new Error('No sales orders found.');
    const partyId = orders[0].partyId;
    if (orders.some((o) => o.partyId !== partyId)) {
      throw new Error('All sales orders must belong to the same customer.');
    }
    if (orders.some((o) => o.status === 'fully_invoiced')) {
      throw new Error('One or more selected orders are already fully invoiced.');
    }

    const [party] = await db()
      .select({
        name: parties.name,
        tin: parties.tin,
        phone: parties.phone,
        phoneMobile: parties.phoneMobile,
        address: parties.address,
        addressLine1: parties.addressLine1,
      })
      .from(parties)
      .where(eq(parties.id, partyId))
      .limit(1);

    const lines = [];
    for (const order of orders) {
      const orderLines = await db()
        .select()
        .from(businessDocumentLines)
        .where(
          and(eq(businessDocumentLines.documentId, order.id), isNull(businessDocumentLines.voidedAt)),
        );
      for (const l of orderLines) {
        lines.push({
          productId: l.productId,
          description: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          unitCost: Number(l.unitCost),
          discountAmount: Number(l.discountAmount),
          departmentId: l.departmentId,
        });
      }
    }
    if (lines.length === 0) throw new Error('Selected orders have no lines.');

    const result = await createCommercialDocument({
      documentType: 'sales_invoice',
      partyName: party?.name ?? 'Customer',
      issueDate: sriLankaToday(),
      sourceOrderIds: orders.map((o) => o.id),
      sourceDocumentId: orders[0].id,
      brandId: orders[0].brandId,
      locationId: orders[0].locationId,
      departmentId: await departmentStillInUse(user.tenantId, orders[0].departmentId),
      saleChannel: orders[0].saleChannel === 'export' ? 'export' : 'local',
      invoiceKind: orders[0].invoiceKind === 'tax_invoice' ? 'tax_invoice' : 'commercial',
      purchaserTin: party?.tin ?? undefined,
      purchaserPhone: party?.phoneMobile ?? party?.phone ?? undefined,
      purchaserAddress: party?.addressLine1 ?? party?.address ?? undefined,
      idempotencyKey: String(formData.get('idempotencyKey') ?? ''),
      lines,
    });
    if (!result.ok) throw new Error(result.error ?? 'Invoice create failed.');
  });

  const { redirect } = await import('next/navigation');
  redirect('/sales/invoices?flash=created');
}

export async function getInvoicePrintData(invoiceId: string) {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, invoiceId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;
    await assertCanReadCommercialDocument(doc);

    const [party] = await db()
      .select()
      .from(parties)
      .where(eq(parties.id, doc.partyId))
      .limit(1);

    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)));

    const { companyProfiles, taxProfiles } = await import('@bookone/db');
    const [company] = await db()
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.tenantId, user.tenantId))
      .limit(1);
    const [tax] = await db()
      .select()
      .from(taxProfiles)
      .where(eq(taxProfiles.tenantId, user.tenantId))
      .limit(1);

    return {
      doc,
      party,
      lines,
      company,
      tax,
    };
  });
}

export async function listActiveDiscounts() {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    return db()
      .select({
        id: salesDiscounts.id,
        name: salesDiscounts.name,
        code: salesDiscounts.code,
        discountType: salesDiscounts.discountType,
        value: salesDiscounts.value,
      })
      .from(salesDiscounts)
      .where(
        and(
          eq(salesDiscounts.tenantId, user.tenantId),
          eq(salesDiscounts.isActive, '1'),
          isNull(salesDiscounts.voidedAt),
        ),
      );
  });
}

export interface CommercialDocDetail {
  id: string;
  documentType: string;
  documentNumber: string;
  partyId: string | null;
  partyName: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  paidAmount: number;
  balanceDue: number;
  currency: string;
  /** What was entered in the document's own currency; null for LKR. */
  fx: DocumentFx | null;
  notes: string | null;
  paymentMode: string | null;
  supplierInvoiceNumber: string | null;
  deliveryDate: string | null;
  saleChannel: string;
  invoiceKind: string;
  taxInvoiceNumber: string | null;
  originalNumber: string | null;
  exportCountry: string | null;
  exportRef: string | null;
  transactionId: string | null;
  sourceDocumentId: string | null;
  sourceDocumentNumber: string | null;
  sourceDocumentType: string | null;
  brandId: string | null;
  locationId: string | null;
  departmentId: string | null;
  lines: {
    id: string;
    productId: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    discountAmount: number;
    discountPercent: number;
    lineTotal: number;
    sku: string | null;
    productClass: string | null;
    departmentId: string | null;
    /** Billed now and earned over these months. */
    fxUnitPrice: number | null;
    fxDiscount: number | null;
    earn: { on: true; first: string; months: string; method: 'by_month' | 'by_day' } | null;
  }[];
}

export async function getCommercialDocument(id: string): Promise<CommercialDocDetail | null> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, id),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;
    await assertCanReadCommercialDocument(doc);

    const [party] = await db()
      .select({ name: parties.name })
      .from(parties)
      .where(eq(parties.id, doc.partyId))
      .limit(1);

    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(
        and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)),
      );
    const productIds = [
      ...new Set(lines.map((l) => l.productId).filter((id): id is string => Boolean(id))),
    ];
    const productRows =
      productIds.length > 0
        ? await db()
            .select({
              id: inventoryProducts.id,
              sku: inventoryProducts.sku,
              productType: inventoryProducts.productType,
            })
            .from(inventoryProducts)
            .where(
              and(eq(inventoryProducts.tenantId, user.tenantId), inArray(inventoryProducts.id, productIds)),
            )
        : [];
    const productsById = new Map(productRows.map((p) => [p.id, p]));

    let sourceDocumentNumber: string | null = null;
    let sourceDocumentType: string | null = null;
    if (doc.sourceDocumentId) {
      const [source] = await db()
        .select({
          documentNumber: businessDocuments.documentNumber,
          documentType: businessDocuments.documentType,
        })
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, doc.sourceDocumentId),
          ),
        )
        .limit(1);
      sourceDocumentNumber = source?.documentNumber ?? null;
      sourceDocumentType = source?.documentType ?? null;
    }

    return {
      id: doc.id,
      documentType: doc.documentType,
      documentNumber: doc.documentNumber,
      partyId: doc.partyId ?? null,
      partyName: party?.name ?? 'Unknown',
      issueDate: doc.issueDate,
      dueDate: doc.dueDate,
      status: doc.status,
      subtotal: Number(doc.subtotal),
      discountTotal: Number(doc.discountTotal),
      taxTotal: Number(doc.taxTotal),
      total: Number(doc.total),
      paidAmount: Number(doc.paidAmount ?? 0),
      balanceDue: Number(doc.balanceDue),
      currency: doc.currency,
      fx: documentFx(doc),
      notes: doc.notes,
      paymentMode: doc.paymentMode,
      supplierInvoiceNumber: doc.supplierInvoiceNumber ?? null,
      deliveryDate: doc.deliveryDate ?? null,
      saleChannel: doc.saleChannel ?? 'local',
      invoiceKind: doc.invoiceKind ?? 'commercial',
      taxInvoiceNumber: doc.taxInvoiceNumber ?? null,
      originalNumber: doc.originalNumber ?? null,
      exportCountry: doc.exportCountry ?? null,
      exportRef: doc.exportRef ?? null,
      transactionId: doc.transactionId ?? null,
      sourceDocumentId: doc.sourceDocumentId ?? null,
      sourceDocumentNumber,
      sourceDocumentType,
      brandId: doc.brandId ?? null,
      locationId: doc.locationId ?? null,
      departmentId: await departmentStillInUse(user.tenantId, doc.departmentId),
      lines: lines.map((l) => {
        const product = l.productId ? productsById.get(l.productId) : undefined;
        return {
          id: l.id,
          productId: l.productId,
          description: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discountAmount: Number(l.discountAmount),
          discountPercent: Number(l.discountPercent ?? 0),
          lineTotal: Number(l.lineTotal),
          sku: l.lineRef || product?.sku || null,
          productClass: product?.productType ?? null,
          departmentId: l.departmentId,
          fxUnitPrice: l.fxUnitPrice != null ? Number(l.fxUnitPrice) : null,
          fxDiscount: l.fxDiscount != null ? Number(l.fxDiscount) : null,
          earn: l.earnFirstMonth && l.earnMonths ? { on: true as const, first: l.earnFirstMonth, months: String(l.earnMonths), method: l.earnMethod === 'by_day' ? ('by_day' as const) : ('by_month' as const) } : null,
        };
      }),
    };
  });
}

const AP_BILL_TYPES = ['purchase', 'import_purchase', 'vendor_bill'] as const;
/** Open customer items: invoices, cheques the bank returned and customer debit notes (cheque management). */
const AR_INVOICE_TYPES = ['sales_invoice', 'customer_invoice', 'pos_sale', 'returned_cheque', 'customer_debit_note'] as const;

export type OpenApBill = {
  id: string;
  documentType: string;
  documentNumber: string;
  partyName: string;
  issueDate: string;
  dueDate: string | null;
  total: number;
  balanceDue: number;
  status: string;
  /** What it still owes in its own currency. */
  fx?: FxOpen;
};

/** Open invoices or bills with what a foreign one still owes in its own currency. */
async function withForeignBalances<T extends OpenApBill>(tenantId: string, rows: T[]): Promise<T[]> {
  const open = await openForeignMany(tenantId, rows.map((r) => r.id));
  if (!open.length) return rows;
  const rates = await lastRates(tenantId);
  return rows.map((r) => {
    const o = open.find((x) => x.id === r.id);
    return o ? { ...r, fx: { currency: o.currency, open: o.open.foreign / 100, rate: o.rate, last: rates[o.currency]?.rate ?? null } } : r;
  });
}

/** `partyId` is the customer after merging duplicates; only the open invoice list fills it. */
export type OpenArInvoice = OpenApBill & { partyId?: string | null };

/** Open AP bills for Pay vendors (balance due > 0). */
export async function listOpenApBills(): Promise<OpenApBill[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentType: businessDocuments.documentType,
        documentNumber: businessDocuments.documentNumber,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        dueDate: businessDocuments.dueDate,
        total: businessDocuments.total,
        balanceDue: businessDocuments.balanceDue,
        status: businessDocuments.status,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.documentType, [...AP_BILL_TYPES]),
          isNull(businessDocuments.voidedAt),
          sql`CAST(${businessDocuments.balanceDue} AS numeric) > 0.005`,
          postedObligationSql(),
        ),
      )
      .orderBy(desc(businessDocuments.issueDate));

    return withForeignBalances(user.tenantId, rows.map((r) => ({
      id: r.id,
      documentType: r.documentType,
      documentNumber: r.documentNumber,
      partyName: r.partyName ?? 'Unknown',
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      total: Number(r.total),
      balanceDue: Number(r.balanceDue),
      status: r.status,
    })));
  });
}

export type ApAgingBucket = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90_plus';

export type ApAgingRow = OpenApBill & {
  agingDate: string;
  daysPastDue: number;
  bucket: ApAgingBucket;
};

export type ApAgingSummary = {
  rows: ApAgingRow[];
  totals: Record<ApAgingBucket, number>;
  grandTotal: number;
};

export type ArAgingRow = OpenArInvoice & {
  agingDate: string;
  daysPastDue: number;
  bucket: ApAgingBucket;
};

export type ArAgingSummary = {
  rows: ArAgingRow[];
  totals: Record<ApAgingBucket, number>;
  grandTotal: number;
};

function agingBucket(daysPastDue: number): ApAgingBucket {
  if (daysPastDue <= 0) return 'current';
  if (daysPastDue <= 30) return 'd1_30';
  if (daysPastDue <= 60) return 'd31_60';
  if (daysPastDue <= 90) return 'd61_90';
  return 'd90_plus';
}

function buildAgingSummary(items: OpenApBill[], asOf: string): ApAgingSummary {
  const asOfMs = new Date(`${asOf}T12:00:00`).getTime();
  const rows: ApAgingRow[] = items.map((b) => {
    const agingDate = b.dueDate || b.issueDate;
    const daysPastDue = Math.floor(
      (asOfMs - new Date(`${agingDate}T12:00:00`).getTime()) / (1000 * 60 * 60 * 24),
    );
    return {
      ...b,
      agingDate,
      daysPastDue,
      bucket: agingBucket(daysPastDue),
    };
  });
  rows.sort((a, b) => b.daysPastDue - a.daysPastDue || a.partyName.localeCompare(b.partyName));
  const totals: Record<ApAgingBucket, number> = {
    current: 0,
    d1_30: 0,
    d31_60: 0,
    d61_90: 0,
    d90_plus: 0,
  };
  for (const r of rows) totals[r.bucket] += r.balanceDue;
  const grandTotal = Object.values(totals).reduce((s, n) => s + n, 0);
  return { rows, totals, grandTotal: Math.round(grandTotal * 100) / 100 };
}

/** Open AR invoices for Receive payment (balance due > 0). */
export async function listOpenArInvoices(): Promise<OpenArInvoice[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentType: businessDocuments.documentType,
        documentNumber: businessDocuments.documentNumber,
        partyId: sql<string | null>`COALESCE(${parties.mergedIntoId}, ${parties.id})`,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        dueDate: businessDocuments.dueDate,
        total: businessDocuments.total,
        balanceDue: businessDocuments.balanceDue,
        status: businessDocuments.status,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.documentType, [...AR_INVOICE_TYPES]),
          isNull(businessDocuments.voidedAt),
          sql`CAST(${businessDocuments.balanceDue} AS numeric) > 0.005`,
          postedObligationSql(),
        ),
      )
      .orderBy(desc(businessDocuments.issueDate));

    return withForeignBalances(user.tenantId, rows.map((r) => ({
      id: r.id,
      documentType: r.documentType,
      documentNumber: r.documentNumber,
      partyId: r.partyId,
      partyName: r.partyName ?? 'Unknown',
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      total: Number(r.total),
      balanceDue: Number(r.balanceDue),
      status: r.status,
    })));
  });
}

async function laterSettlementsByDocumentTx(
  tenantId: string,
  asOf: string,
): Promise<Map<string, number>> {
  const rows = await db()
    .select({
      invoiceTransactionId: settlementAllocations.invoiceTransactionId,
      // An undone payment counts back on the day it was undone, not on the day of the payment.
      allocatedAmount: sql<string>`CASE WHEN ${settlementAllocations.reversesAllocationId} IS NULL THEN ${settlementAllocations.allocatedAmount} ELSE -${settlementAllocations.allocatedAmount} END`,
    })
    .from(settlementAllocations)
    .innerJoin(transactions, eq(transactions.id, settlementAllocations.paymentTransactionId))
    .where(
      and(
        eq(settlementAllocations.tenantId, tenantId),
        isNull(settlementAllocations.voidedAt),
        isNull(transactions.voidedAt),
        sql`CASE WHEN ${settlementAllocations.reversesAllocationId} IS NULL THEN ${transactions.date}
                 ELSE (SELECT r.date FROM transactions r WHERE r.id = ${transactions.reversedByTransactionId}) END > ${asOf}`,
      ),
    );
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(
      row.invoiceTransactionId,
      (map.get(row.invoiceTransactionId) ?? 0) + Number(row.allocatedAmount),
    );
  }
  return map;
}

async function listPostedObligationsAsOf(
  types: readonly string[],
  asOf: string,
): Promise<OpenApBill[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentType: businessDocuments.documentType,
        documentNumber: businessDocuments.documentNumber,
        partyName: parties.name,
        issueDate: businessDocuments.issueDate,
        dueDate: businessDocuments.dueDate,
        total: businessDocuments.total,
        balanceDue: businessDocuments.balanceDue,
        status: businessDocuments.status,
        transactionId: businessDocuments.transactionId,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.documentType, [...types]),
          isNull(businessDocuments.voidedAt),
          sql`${businessDocuments.issueDate} <= ${asOf}`,
          postedObligationSql(),
        ),
      )
      .orderBy(desc(businessDocuments.issueDate));

    const later = await laterSettlementsByDocumentTx(user.tenantId, asOf);
    return rows
      .map((r) => {
        const laterAmt = r.transactionId ? (later.get(r.transactionId) ?? 0) : 0;
        return {
          id: r.id,
          documentType: r.documentType,
          documentNumber: r.documentNumber,
          partyName: r.partyName ?? 'Unknown',
          issueDate: r.issueDate,
          dueDate: r.dueDate,
          total: Number(r.total),
          balanceDue: asOfOpenBalance(Number(r.balanceDue), laterAmt),
          status: r.status,
        };
      })
      .filter((r) => r.balanceDue > 0.005);
  });
}

/** AP aging by due date (or issue date if no due). Later payments/credits do not reduce the cutoff. */
export async function getApAgingSummary(asOfDate?: string): Promise<ApAgingSummary> {
  const asOf = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate)
    ? asOfDate
    : sriLankaToday();
  const bills = await listPostedObligationsAsOf(AP_BILL_TYPES, asOf);
  return buildAgingSummary(bills, asOf);
}

/** AR aging by due date (or issue date if no due). Later payments/credits do not reduce the cutoff. */
export async function getArAgingSummary(asOfDate?: string): Promise<ArAgingSummary> {
  const asOf = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate)
    ? asOfDate
    : sriLankaToday();
  const invoices = await listPostedObligationsAsOf(AR_INVOICE_TYPES, asOf);
  return buildAgingSummary(invoices, asOf);
}

/** Lightweight print data for PO / purchase bill / cash / return */
export async function getPurchasePrintData(id: string) {
  const detail = await getCommercialDocument(id);
  if (!detail) return null;
  const user = await requireTenantContext();
  const company = await withTenantContext(user.tenantId, async () => {
    const { companyProfiles } = await import('@bookone/db');
    const [c] = await db()
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.tenantId, user.tenantId))
      .limit(1);
    return c ?? null;
  }).catch(() => null);
  return { doc: detail, company };
}

/**
 * Approve a pending purchase bill: posts GL + stock, status → open.
 * Used when Purchase settings require bill approval.
 */
export async function approvePurchaseDocument(
  id: string,
  operationKey: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      return oncePerForm({ tenantId: user.tenantId, operationKey, kind: 'bill_approval', request: { id } }, async () => {
      const [doc] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, id),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      await assertPurchaseWrite(doc.documentType);
      await assertDimensionScope({ locationId: doc.locationId, brandId: doc.brandId });
      if (doc.status !== 'pending_approval') {
        throw new Error('Only pending approval bills can be approved.');
      }
      if (doc.transactionId) throw new Error('Document already posted.');
      if (!isPurchaseBillType(doc.documentType)) {
        throw new Error('Only purchase bills support approval.');
      }


      const [party] = await db()
        .select()
        .from(parties)
        .where(and(eq(parties.id, doc.partyId), eq(parties.tenantId, user.tenantId)))
        .limit(1);
      if (!party) throw new Error('Vendor not found.');

      const lines = await db()
        .select()
        .from(businessDocumentLines)
        .where(
          and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)),
        );
      if (lines.length === 0) throw new Error('Document has no lines.');
      await requireOwnedProductIds(
        user.tenantId,
        lines.map((line) => line.productId),
      );

      const inUse = await departmentsInUse(user.tenantId, lines.map((line) => line.departmentId));
      const enriched = [];
      for (const line of lines) {
        let productType = 'service';
        let inventoryAccountCode = '5100';
        if (line.productId) {
          const [product] = await db()
            .select()
            .from(inventoryProducts)
            .where(
              and(
                eq(inventoryProducts.tenantId, user.tenantId),
                eq(inventoryProducts.id, line.productId),
                isNull(inventoryProducts.voidedAt),
              ),
            )
            .limit(1);
          if (!product) {
            throw new Error(PRODUCT_NOT_IN_COMPANY);
          }
          inventoryAccountCode = product.inventoryAccountCode || '5100';
          productType = product.productType === 'stocked' ? 'physical' : product.productType;
        }
        const [account] = line.accountId ? await db().select({ code: accounts.code }).from(accounts).where(eq(accounts.id, line.accountId)).limit(1) : [];
        enriched.push({
          id: line.id,
          productId: line.productId,
          description: line.description,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unitPrice),
          unitCost: 0,
          discountAmount: Number(line.discountAmount),
          productType,
          lineTotal: Number(line.lineTotal),
          accountCode: account?.code,
          inventoryAccountCode,
          departmentId: line.departmentId && inUse.has(line.departmentId) ? line.departmentId : undefined,
        });
      }

      const supplyExVat = Number(doc.subtotal);
      const freightAmount = Number(doc.freightAmount ?? 0);
      const dutyAmount = Number(doc.dutyAmount ?? 0);
      const otherCharges = Number(doc.otherCharges ?? 0);
      const landedExtra = Math.round((freightAmount + dutyAmount + otherCharges) * 100) / 100;
      const purchaseCosts = purchaseLineCosts(
        enriched.map((l) => ({ lineTotal: l.lineTotal, quantity: l.quantity, isInventory: isPhysicalProduct(l.productType) })),
        supplyExVat,
        landedExtra,
      );
      for (const [i, cost] of purchaseCosts.entries()) enriched[i]!.unitCost = cost.unitCost;
      const vatRate = Number(doc.vatRate ?? 0);
      const total = Number(doc.total);
      const expenseCode = enriched[0]?.accountCode || '6800';
      const forceInventory =
        doc.documentType === 'import_purchase' ||
        enriched.some((l) => isPhysicalProduct(l.productType));

      const lineBuckets = enriched.map((l) => ({
        amount: Math.max(0, l.lineTotal),
        isInventory: isPhysicalProduct(l.productType),
        expenseAccountCode: l.accountCode || '6800',
        departmentId: l.departmentId,
      }));
      const bucketSum = lineBuckets.reduce((s, b) => s + b.amount, 0) || 1;
      const scaledBuckets = lineBuckets.map((b) => ({
        ...b,
        amount: Math.round(((b.amount / bucketSum) * supplyExVat) * 100) / 100,
      }));

      const invCfg = await getInventorySettings().catch(() => ({
        negativeStockPolicy: 'allow' as const,
        costingMethod: 'last' as const,
      }));
      const settledGoods = await settleReceivedGoods({
        tenantId: user.tenantId,
        sourceDocumentId: doc.sourceDocumentId,
        billId: doc.id,
        billType: doc.documentType,
        fifo: invCfg.costingMethod === 'fifo',
        lines: enriched.map((l, i) => ({
          productId: isPhysicalProduct(l.productType) ? l.productId : null,
          quantity: l.quantity,
          value: purchaseCosts[i]!.value,
          unitCost: l.unitCost,
        })),
      });
      const grniClearAmount = settledGoods.clear;
      if (grniClearAmount > 0) {
        await ensureSystemAccount(
          user.tenantId,
          '2150',
          'Goods Received Not Invoiced',
          'liability',
          'credit',
        );
      }

      let postingLines = onInventoryAccounts(buildVendorBillPosting({
        total: supplyExVat,
        expenseAccountCode: expenseCode,
        memo: doc.documentNumber,
        isInventoryPurchase: forceInventory,
        vatRatePercent: vatRate,
        // The VAT the draft was saved with, which includes VAT on a delivery charge.
        vatAmount: vatRate > 0 ? Math.max(0, Math.round((total - supplyExVat - landedExtra) * 100) / 100) : undefined,
        landedExtra,
        lineBuckets: scaledBuckets,
        grniClearAmount,
        priceToCogs: settledGoods.toCogs,
      }), goodsShares(enriched, enriched.map((l, i) => (isPhysicalProduct(l.productType) ? purchaseCosts[i]!.value - settledGoods.settled[i]! : scaledBuckets[i]!.amount))));
      // The VAT use chosen when the bill was entered is applied when it posts (input VAT apportionment, migration 083).
      const vatPlan = await planApportionment({
        tenantId: user.tenantId,
        use: doc.inputVatUse === 'exempt' || doc.inputVatUse === 'common' ? doc.inputVatUse : 'taxable',
        documentType: doc.documentType,
        vatAmount: Math.round(postingLines.filter((l) => l.accountCode === '2300').reduce((t, l) => t + l.amount, 0) * 100) / 100,
        stdNet: supplyExVat,
        issueDate: doc.issueDate,
        hasStock: forceInventory,
      });
      if (vatPlan) {
        postingLines = applyInputVatApportionment(postingLines, {
          vatAccountCode: '2300',
          claimableCents: vatPlan.claimable,
          blockedCents: vatPlan.blocked,
          blockedAccountCode: vatPlan.blockedAccountCode,
        });
      }

      const accountMap = new Map<string, { id: string; code: string; name: string }>();
      for (const pl of postingLines) {
        if (!accountMap.has(pl.accountCode)) {
          accountMap.set(pl.accountCode, await resolveAccount(user.tenantId, pl.accountCode));
        }
      }
      const paymentAccount = await resolveAccount(user.tenantId, '2100');

      const posted = await postOperation({
        tenantId: user.tenantId,
        userId: user.id,
        operationKey: childKey(operationKey, 'entry'),
        kind: 'purchase_bill',
        source: { kind: 'business_document', id: doc.id },
        date: doc.issueDate,
        partyId: party.id,
        transaction: {
          accountingType: doc.documentType === 'import_purchase' ? 'import_purchase' : 'invoice_bill',
          direction: 'money_out',
          party: party.name,
          description: `${doc.documentNumber}: ${enriched[0]?.description ?? 'Purchase'}`.slice(0, 1000),
          amount: total.toFixed(2),
          paymentMethod: 'Credit',
          paymentAccountId: paymentAccount.id,
          categoryCode: '6800',
          categoryConfidence: '1.00',
          categorySource: 'document',
          invoiceRef: doc.documentNumber,
          isAlreadySettled: false,
          notes: doc.notes ?? undefined,
          brandId: doc.brandId ?? undefined,
          locationId: doc.locationId ?? undefined,
          departmentId: (await departmentStillInUse(user.tenantId, doc.departmentId)) ?? undefined,
        },
        memo: `${doc.documentNumber} ${party.name} (approved)`,
        lines: postingLines.map((pl) => ({
          accountId: accountMap.get(pl.accountCode)!.id,
          side: pl.side,
          amount: pl.amount.toFixed(2),
          memo: pl.memo,
          departmentId: pl.departmentId,
        })),
        audit: {
          action: 'APPROVE',
          tableName: 'business_documents',
          recordId: doc.id,
          newValues: { status: 'open' },
          notes: 'Approved pending purchase bill — GL posted.',
        },
      });
      if (vatPlan) {
        await recordApportionment({ tenantId: user.tenantId, userId: user.id, documentId: doc.id, transactionId: posted.transactionId, issueDate: doc.issueDate, plan: vatPlan });
      }

      for (const [index, line] of enriched.entries()) {
        if (!line.productId || !isPhysicalProduct(line.productType)) continue;
        const stockQty = Math.max(0, Math.round((line.quantity - settledGoods.matched[index]!) * 10000) / 10000);
        if (stockQty !== 0) {
          let qtyBefore = 0;
          let costBefore = 0;
          if (stockQty > 0 && invCfg.costingMethod === 'average' && line.unitCost > 0) {
            qtyBefore = await productQtyOnHand(user.tenantId, line.productId);
            const [p] = await db()
              .select({ unitCost: inventoryProducts.unitCost })
              .from(inventoryProducts)
              .where(eq(inventoryProducts.id, line.productId))
              .limit(1);
            costBefore = Number(p?.unitCost ?? 0);
          }
          await adjustStock({
            tenantId: user.tenantId,
            userId: user.id,
            productId: line.productId,
            quantityDelta: stockQty,
            unitCost: line.unitCost,
            movementType: 'purchase',
            date: doc.issueDate,
            referenceType: 'business_document',
            referenceId: doc.id,
            sourceLineId: line.id,
            transactionId: posted.transactionId,
            memo: doc.documentNumber,
            locationId: doc.locationId ?? null,
          });
          if (stockQty > 0) {
            await receiveCostLayer({
              tenantId: user.tenantId,
              productId: line.productId,
              locationId: doc.locationId ?? null,
              qty: stockQty,
              unitCost: line.unitCost,
              date: doc.issueDate,
              sourceType: doc.documentType,
              sourceId: doc.id,
            });
          }
          if (invCfg.costingMethod === 'fifo') {
            await syncFifoMasterCost(user.tenantId, line.productId);
          }
          if (line.unitCost > 0 && stockQty > 0 && invCfg.costingMethod !== 'fifo') {
            const newCost =
              invCfg.costingMethod === 'average'
                ? weightedAverageUnitCost(qtyBefore, costBefore, stockQty, line.unitCost)
                : line.unitCost;
            await db()
              .update(inventoryProducts)
              .set({ unitCost: newCost.toFixed(2), updatedAt: new Date() })
              .where(
                and(
                  eq(inventoryProducts.tenantId, user.tenantId),
                  eq(inventoryProducts.id, line.productId),
                ),
              );
          }
        } else if (line.unitCost > 0 && invCfg.costingMethod === 'last') {
          await db()
            .update(inventoryProducts)
            .set({ unitCost: line.unitCost.toFixed(2), updatedAt: new Date() })
            .where(
              and(
                eq(inventoryProducts.tenantId, user.tenantId),
                eq(inventoryProducts.id, line.productId),
              ),
            );
        }
      }

      await db()
        .update(businessDocuments)
        .set({
          status: 'open',
          transactionId: posted.transactionId,
          postedAt: new Date(),
          balanceDue: total.toFixed(2),
          paidAmount: '0',
          updatedAt: new Date(),
        })
        .where(eq(businessDocuments.id, doc.id));

      return { ok: true };
      });
    });

    revalidatePath('/purchase/purchases');
    revalidatePath('/purchase/import');
    revalidatePath('/purchase/payments');
    revalidatePath('/journal');
    revalidatePath('/transactions');
    revalidatePath(`/purchase/purchases/${id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Approve failed.') };
  }
}

export async function approvePurchaseDocumentAction(formData: FormData): Promise<void> {
  const id = String(formData.get('documentId') ?? '');
  const res = await approvePurchaseDocument(id, String(formData.get('idempotencyKey') ?? ''));
  const { redirect } = await import('next/navigation');
  const dest = `/purchase/purchases/${id}`;
  if (!res.ok) {
    const error = res.error ?? 'Approve failed';
    if (/permission/i.test(error)) redirect(`${dest}?flash=denied_write`);
    redirect(`${dest}?err=${encodeURIComponent(error.slice(0, 180))}`);
  }
  redirect(dest);
}

/** Reject pending bill (no GL yet) — soft void. */
export async function rejectPurchaseDocument(
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      return db().transaction(async () => {
      const [doc] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, id),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      await assertPurchaseWrite(doc.documentType);
      await assertDimensionScope({ locationId: doc.locationId, brandId: doc.brandId });
      if (doc.status !== 'pending_approval') {
        throw new Error('Only pending approval bills can be rejected.');
      }
      if (doc.transactionId) {
        throw new Error('Cannot reject a posted bill.');
      }
      await db()
        .update(businessDocuments)
        .set({
          status: 'rejected',
          voidedAt: new Date(),
          balanceDue: '0',
          updatedAt: new Date(),
        })
        .where(eq(businessDocuments.id, doc.id));
      await db().insert(auditLog).values({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'REJECT',
        tableName: 'business_documents',
        recordId: doc.id,
        newValues: { status: 'rejected' },
        notes: 'Rejected pending purchase bill.',
      });
      });
    });
    revalidatePath('/purchase/purchases');
    revalidatePath('/purchase/import');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Reject failed.') };
  }
}

export async function rejectPurchaseDocumentAction(formData: FormData): Promise<void> {
  const id = String(formData.get('documentId') ?? '');
  const res = await rejectPurchaseDocument(id);
  const { redirect } = await import('next/navigation');
  const dest = '/purchase/purchases';
  if (!res.ok) {
    const error = res.error ?? 'Reject failed';
    if (/permission/i.test(error)) redirect(`${dest}?flash=denied_write`);
    redirect(`${dest}?err=${encodeURIComponent(error.slice(0, 180))}`);
  }
  redirect(dest);
}

export type SupplierPerformanceRow = {
  partyId: string;
  partyName: string;
  billCount: number;
  purchaseTotal: number;
  openAp: number;
  returnCount: number;
  returnTotal: number;
  paidOnTime: number;
  paidLate: number;
  onTimePct: number | null;
};

/** Supplier performance lite — spend, returns, on-time pay rate. */
export async function getSupplierPerformance(): Promise<SupplierPerformanceRow[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const billTypes = ['purchase', 'import_purchase', 'vendor_bill', 'cash_purchase'];
    const bills = await db()
      .select({
        id: businessDocuments.id,
        partyId: businessDocuments.partyId,
        partyName: parties.name,
        documentType: businessDocuments.documentType,
        total: businessDocuments.total,
        balanceDue: businessDocuments.balanceDue,
        paidAmount: businessDocuments.paidAmount,
        status: businessDocuments.status,
        dueDate: businessDocuments.dueDate,
        issueDate: businessDocuments.issueDate,
        updatedAt: businessDocuments.updatedAt,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          inArray(businessDocuments.documentType, billTypes),
          isNull(businessDocuments.voidedAt),
          sql`${businessDocuments.status} NOT IN ('rejected', 'void')`,
        ),
      );

    const returns = await db()
      .select({
        partyId: businessDocuments.partyId,
        total: businessDocuments.total,
      })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.documentType, 'purchase_return'),
          isNull(businessDocuments.voidedAt),
        ),
      );

    type Acc = {
      partyId: string;
      partyName: string;
      billCount: number;
      purchaseTotal: number;
      openAp: number;
      returnCount: number;
      returnTotal: number;
      paidOnTime: number;
      paidLate: number;
    };
    const map = new Map<string, Acc>();

    function acc(partyId: string, name: string): Acc {
      let a = map.get(partyId);
      if (!a) {
        a = {
          partyId,
          partyName: name,
          billCount: 0,
          purchaseTotal: 0,
          openAp: 0,
          returnCount: 0,
          returnTotal: 0,
          paidOnTime: 0,
          paidLate: 0,
        };
        map.set(partyId, a);
      }
      return a;
    }

    for (const b of bills) {
      if (!b.partyId) continue;
      if (b.status === 'pending_approval') continue;
      const a = acc(b.partyId, b.partyName ?? 'Unknown');
      const total = Number(b.total);
      a.billCount += 1;
      a.purchaseTotal += total;
      a.openAp += Number(b.balanceDue);
      if (Number(b.paidAmount) > 0.005 && Number(b.balanceDue) < 0.005) {
        // Fully paid — approximate on-time using updatedAt vs dueDate
        const due = b.dueDate || b.issueDate;
        const paidDay = b.updatedAt
          ? sriLankaToday(b.updatedAt)
          : b.issueDate;
        if (due && paidDay <= due) a.paidOnTime += 1;
        else a.paidLate += 1;
      }
    }

    for (const r of returns) {
      if (!r.partyId) continue;
      const a = acc(r.partyId, map.get(r.partyId)?.partyName ?? 'Unknown');
      a.returnCount += 1;
      a.returnTotal += Number(r.total);
    }

    return Array.from(map.values())
      .map((a) => {
        const paid = a.paidOnTime + a.paidLate;
        return {
          ...a,
          purchaseTotal: Math.round(a.purchaseTotal * 100) / 100,
          openAp: Math.round(a.openAp * 100) / 100,
          returnTotal: Math.round(a.returnTotal * 100) / 100,
          onTimePct: paid > 0 ? Math.round((a.paidOnTime / paid) * 1000) / 10 : null,
        };
      })
      .sort((x, y) => y.purchaseTotal - x.purchaseTotal);
  });
}

const NON_GL_TYPES = new Set(['quotation', 'sales_order', 'purchase_order', 'goods_receipt']);

/** Soft-delete (void). Blocked if posted to GL (has transaction). */
export async function deleteCommercialDocument(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      const [doc] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, id),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      const { assertPermission } = await import('@/lib/access');
      const perm = permissionForDocumentType(doc.documentType);
      if (!perm) throw new Error('You do not have permission to do that.');
      await assertPermission(perm, 'write');
      if (doc.transactionId) {
        throw new Error('Cannot delete a posted document. Void it from accounting controls later.');
      }
      if (doc.status === 'converted' || doc.status === 'fully_invoiced') {
        throw new Error('Cannot delete a converted / fully invoiced document. Archive instead.');
      }

      await db()
        .update(businessDocuments)
        .set({ voidedAt: new Date(), status: 'void', updatedAt: new Date() })
        .where(eq(businessDocuments.id, id));

      await db().insert(auditLog).values({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'DELETE',
        tableName: 'business_documents',
        recordId: id,
        notes: `Deleted ${doc.documentType} ${doc.documentNumber}`,
      });
    });
    revalidatePath('/sales/quotations');
    revalidatePath('/sales/orders');
    revalidatePath('/sales/invoices');
    revalidatePath('/purchase/orders');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Delete failed.') };
  }
}

/** Archive = hide from active workflow (status archived). */
export async function archiveCommercialDocument(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      const [doc] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, id),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      const { assertPermission } = await import('@/lib/access');
      const perm = permissionForDocumentType(doc.documentType);
      if (!perm) throw new Error('You do not have permission to do that.');
      await assertPermission(perm, 'write');
      if (doc.status === 'converted' || doc.status === 'fully_invoiced') {
        throw new Error('Already converted — leave as historical record.');
      }

      await db()
        .update(businessDocuments)
        .set({ status: 'archived', updatedAt: new Date() })
        .where(eq(businessDocuments.id, id));

      await db().insert(auditLog).values({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'UPDATE',
        tableName: 'business_documents',
        recordId: id,
        notes: `Archived ${doc.documentNumber}`,
      });
    });
    revalidatePath('/sales/quotations');
    revalidatePath('/sales/orders');
    revalidatePath('/sales/invoices');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Archive failed.') };
  }
}

export async function restoreCommercialDocument(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const user = await requireTenantContext();
    await withTenantContext(user.tenantId, async () => {
      const [doc] = await db()
        .select()
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.id, id),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      if (!doc) throw new Error('Document not found.');
      const { assertPermission } = await import('@/lib/access');
      const perm = permissionForDocumentType(doc.documentType);
      if (!perm) throw new Error('You do not have permission to do that.');
      await assertPermission(perm, 'write');
      if (doc.status !== 'archived') throw new Error('Only archived documents can be restored.');

      const nextStatus = NON_GL_TYPES.has(doc.documentType)
        ? doc.documentType === 'quotation'
          ? 'draft'
          : 'confirmed'
        : 'open';

      await db()
        .update(businessDocuments)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(businessDocuments.id, id));
    });
    revalidatePath('/sales/quotations');
    revalidatePath('/sales/orders');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Restore failed.') };
  }
}

/** Update header fields on non-posted commercial docs (quotes / orders). */
export async function updateCommercialDocumentHeaderFromForm(formData: FormData): Promise<void> {
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? '').trim();
  const issueDate = String(formData.get('issueDate') ?? '').trim();
  const dueDate = String(formData.get('dueDate') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim();
  if (!id) throw new Error('Document id required.');

  const user = await requireTenantContext();
  await withTenantContext(user.tenantId, async () => {
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, id),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) throw new Error('Document not found.');
    const { assertPermission } = await import('@/lib/access');
    const perm = permissionForDocumentType(doc.documentType);
    if (!perm) throw new Error('You do not have permission to do that.');
    await assertPermission(perm, 'write');
    if (doc.status === 'converted' || doc.status === 'fully_invoiced') {
      throw new Error('Converted documents cannot be edited.');
    }
    const posted = Boolean(doc.transactionId);
    const kindRaw = String(formData.get('invoiceKind') ?? '').trim();
    const channelRaw = String(formData.get('saleChannel') ?? '').trim();
    const vatCfg = await loadSalesVatConfig(user.tenantId, channelRaw || doc.saleChannel || 'local');
    const taxProfile = resolveSalesTaxProfile({
      vatRegistered: vatCfg.vatRegistered,
      requestedKind: kindRaw || doc.invoiceKind,
      requestedChannel: channelRaw || doc.saleChannel,
    });
    if (kindRaw === 'tax_invoice' && !vatCfg.vatRegistered) {
      throw new Error(
        isPurchaseCommercialDocument(doc.documentType)
          ? INELIGIBLE_INPUT_VAT_MESSAGE
          : INELIGIBLE_TAX_INVOICE_MESSAGE,
      );
    }
    await db()
      .update(businessDocuments)
      .set({
        status: posted ? doc.status : status || doc.status,
        issueDate: posted ? doc.issueDate : /^\d{4}-\d{2}-\d{2}$/.test(issueDate) ? issueDate : doc.issueDate,
        dueDate: dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : dueDate === '' ? null : doc.dueDate,
        notes: notes || null,
        invoiceKind: posted ? doc.invoiceKind : taxProfile.invoiceKind,
        saleChannel: posted ? doc.saleChannel : taxProfile.saleChannel,
        updatedAt: new Date(),
      })
      .where(eq(businessDocuments.id, id));
  });

  revalidatePath('/sales/quotations');
  revalidatePath('/sales/orders');
  revalidatePath('/sales/invoices');
  const { redirect } = await import('next/navigation');
  const type = String(formData.get('documentType') ?? 'quotation');
  if (type === 'sales_order') redirect('/sales/orders?flash=saved');
  if (type === 'sales_invoice') redirect('/sales/invoices?flash=saved');
  redirect('/sales/quotations?flash=saved');
}

