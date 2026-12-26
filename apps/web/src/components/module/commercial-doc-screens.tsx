'use client';

/**
 * Legacy thin list shell kept for rare callers.
 * Prefer CommercialDocumentList for full search/sort/actions UX.
 * CommercialDocNewForm uses DocumentLinesEditor (product search + free-text + save-as).
 */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatVatPercent,
  linkedReturnPreviewDisplay,
  purchasePreviewTotals,
  PURCHASE_RETURN_QTY_MESSAGE,
  type ProrateSourceLine,
} from '@bookone/accounting';
import {
  createCommercialDocumentFromForm,
  convertDocumentAction,
  type CommercialDocRow,
} from '@/app/actions/commercial-docs';
import {
  DocumentLinesEditor,
  computeLineAmounts,
  preventExcessiveHeaderDiscountSubmit,
  preventOver100DiscountSubmit,
  preventReturnQtyExceededSubmit,
  submitRetainingFields,
  type DocLineState,
} from '@/components/module/document-lines-editor';
import type { ProductPick } from '@/components/module/product-add-search';
import { PurchaseVatFields } from '@/components/purchase/purchase-vat-fields';
import { InputVatUseField, type InputVatUse } from '@/components/purchase/input-vat-use-field';
import type { InputVatFormInfo } from '@/app/actions/input-vat';
import { formatLKR, StatusBadge, todayString } from '@/components/module/list-page';
import {
  BrandLocationFields,
  type BrandOption,
  type LocationOption,
} from '@/components/module/brand-location-fields';
import type { FxFormInfo } from '@/app/actions/foreign-currency';
import { BookTotalRow, useDocumentCurrency } from '@/components/module/currency-fields';
import { PartyNameFields } from '@/components/module/party-name-fields';
import { PurchaseReturnBillPicker } from '@/components/purchase/purchase-return-bill-picker';
import { Button, Card } from '@/components/ui/bookone-ui';
import { IdempotencyField } from '@/components/ui/form-busy';
import { AmountField } from '@/components/ui/text-field';

/** Parties-style list: toolbar + table (basic — prefer CommercialDocumentList) */
export function CommercialDocList({
  newHref,
  newLabel,
  rows,
  emptyTitle,
  searchPlaceholder,
  convertTo,
  convertLabel,
  showTaxCols,
}: {
  newHref: string;
  newLabel: string;
  rows: CommercialDocRow[];
  emptyTitle: string;
  searchPlaceholder?: string;
  convertTo?: 'sales_order' | 'sales_invoice' | 'purchase_order' | 'purchase' | 'vendor_bill';
  convertLabel?: string;
  showTaxCols?: boolean;
}) {
  return (
    <div className="workspace party-workspace">
      <div className="party-toolbar">
        <div className="party-search-form">
          <input
            className="input party-search"
            placeholder={searchPlaceholder ?? 'Search…'}
            aria-label="Search"
            disabled
            title="Use CommercialDocumentList for live search"
          />
        </div>
        <Link href={newHref}>
          <Button variant="primary" type="button">
            {newLabel}
          </Button>
        </Link>
      </div>

      <Card>
        <div className="card-body" style={{ padding: 0 }}>
          {rows.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <h3>{emptyTitle}</h3>
              <p style={{ marginTop: 6 }}>Use {newLabel} to create the first record.</p>
              <div style={{ marginTop: 12 }}>
                <Link href={newHref}>
                  <Button variant="primary" type="button">
                    {newLabel}
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Number</th>
                    {showTaxCols ? <th>Kind</th> : null}
                    <th>Party</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Total</th>
                    <th>Balance</th>
                    {convertTo ? <th>Actions</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.taxInvoiceNumber || row.documentNumber}</strong>
                        {row.taxInvoiceNumber ? (
                          <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{row.documentNumber}</div>
                        ) : null}
                      </td>
                      {showTaxCols ? (
                        <td>
                          {row.invoiceKind === 'tax_invoice' ? 'TAX' : 'Commercial'}
                          <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>
                            {row.saleChannel === 'export' ? 'Export' : 'Local'}
                          </div>
                        </td>
                      ) : null}
                      <td>{row.partyName}</td>
                      <td>{row.issueDate}</td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td>{formatLKR(row.total)}</td>
                      <td>{formatLKR(row.balanceDue)}</td>
                      {convertTo ? (
                        <td>
                          {row.status !== 'converted' &&
                          row.status !== 'void' &&
                          row.status !== 'fully_invoiced' ? (
                            <form action={convertDocumentAction}>
                              <IdempotencyField />
                              <input type="hidden" name="sourceId" value={row.id} />
                              <input type="hidden" name="targetType" value={convertTo} />
                              <input type="hidden" name="saleChannel" value={row.saleChannel || 'local'} />
                              <input type="hidden" name="invoiceKind" value={row.invoiceKind || 'commercial'} />
                              <Button variant="secondary" type="submit">
                                {convertLabel ?? 'Convert'}
                              </Button>
                            </form>
                          ) : (
                            <span style={{ color: 'var(--ink-soft)', fontSize: 12 }}>—</span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function money(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Shared create form — product search, free-text, save-as-product (purchase + sales). */
export function CommercialDocNewForm({
  backHref,
  backLabel,
  documentType,
  partyLabel,
  partyPlaceholder,
  products: initialProducts,
  partyOptions,
  discounts,
  showPaymentAccount,
  paymentAccounts,
  defaultPaymentCode,
  expenseAccounts,
  showExpenseAccount,
  showPurchaseExtras,
  showLandedCost,
  showSupplierCharges,
  showPurchaseVat,
  vatRegistered,
  vatRatePercent,
  defaultInvoiceKind,
  creditWarning,
  banner,
  submitLabel = 'Save',
  sourceDocumentId,
  initialHeaderDiscount,
  initialPartyName,
  sourceTotal: sourceTotalProp,
  sourceVatRate = 0,
  alreadyReturnedTotal = 0,
  priorReturnLines = [],
  sourceQtyLines = [],
  sourceDocumentNumber,
  remainingQuantity,
  remainingValue,
  initialLines,
  defaultPaymentTerms,
  defaultExpenseAccount,
  brands,
  locations,
  inputVat,
  fx = null,
}: {
  backHref: string;
  backLabel: string;
  documentType: string;
  partyLabel: string;
  partyPlaceholder: string;
  products: ProductPick[];
  partyOptions?: {
    id: string;
    name: string;
    code: string | null;
    creditLimit?: number | null;
    openBalance?: number;
    status?: string;
  }[];
  discounts?: { id: string; name: string; discountType: string; value: string | number }[];
  showPaymentAccount?: boolean;
  paymentAccounts?: { code: string; name: string }[];
  defaultPaymentCode?: string;
  expenseAccounts?: { code: string; name: string }[];
  showExpenseAccount?: boolean;
  /** Supplier inv #, terms, delivery date */
  showPurchaseExtras?: boolean;
  /** Freight / duty / other (import) */
  showLandedCost?: boolean;
  /** Freight and other charges on a local bill; on a tax invoice they carry VAT like the goods. */
  showSupplierCharges?: boolean;
  /** Input VAT toggle when company VAT-registered */
  showPurchaseVat?: boolean;
  vatRegistered?: boolean;
  vatRatePercent?: number;
  defaultInvoiceKind?: string;
  creditWarning?: boolean;
  banner?: string;
  submitLabel?: string;
  sourceDocumentId?: string | null;
  initialHeaderDiscount?: number;
  initialPartyName?: string | null;
  sourceTotal?: number;
  sourceVatRate?: number;
  alreadyReturnedTotal?: number;
  priorReturnLines?: { productId: string | null; description: string; quantity: number }[];
  sourceQtyLines?: { productId: string | null; description: string; quantity: number }[];
  sourceDocumentNumber?: string | null;
  remainingQuantity?: number;
  remainingValue?: number;
  initialLines?: DocLineState[];
  defaultPaymentTerms?: string;
  defaultExpenseAccount?: string;
  brands?: BrandOption[];
  locations?: LocationOption[];
  /** Input VAT apportionment: when on, the bill must say what its VAT is for. */
  inputVat?: InputVatFormInfo;
  /** The currency field of a supplier bill; null while foreign currency is off. */
  fx?: FxFormInfo;
}) {
  const [lines, setLines] = useState<DocLineState[]>(initialLines ?? []);
  const { currency, field: currencyField } = useDocumentCurrency(fx, lines, setLines);
  const [inputVatUse, setInputVatUse] = useState<InputVatUse>('');
  const [catalog, setCatalog] = useState<ProductPick[]>(initialProducts);
  const [detailsCollapsed, setDetailsCollapsed] = useState(false);
  const [pinDetailsExpanded, setPinDetailsExpanded] = useState(false);
  const preferredExpense =
    defaultExpenseAccount ||
    expenseAccounts?.find((a) => a.code === '6800')?.code ||
    expenseAccounts?.[0]?.code ||
    '6800';
  const [expenseCode, setExpenseCode] = useState(preferredExpense);
  const [headerDiscount, setHeaderDiscount] = useState(
    initialHeaderDiscount && initialHeaderDiscount > 0 ? String(initialHeaderDiscount) : '0',
  );
  const [headerDiscountType, setHeaderDiscountType] = useState<'percent' | 'fixed'>(
    initialHeaderDiscount && initialHeaderDiscount > 0 ? 'fixed' : 'percent',
  );
  const [discountId, setDiscountId] = useState('');
  const [freightAmount, setFreightAmount] = useState('');
  const [otherCharges, setOtherCharges] = useState('');
  const [invoiceKind, setInvoiceKind] = useState(
    defaultInvoiceKind === 'tax_invoice' ? 'tax_invoice' : 'commercial',
  );
  const sourceStateKey = sourceDocumentId ?? '';
  useEffect(() => {
    setLines(initialLines ?? []);
    setHeaderDiscount(
      initialHeaderDiscount && initialHeaderDiscount > 0 ? String(initialHeaderDiscount) : '0',
    );
    setHeaderDiscountType(initialHeaderDiscount && initialHeaderDiscount > 0 ? 'fixed' : 'percent');
    setDiscountId('');
    setInvoiceKind(defaultInvoiceKind === 'tax_invoice' ? 'tax_invoice' : 'commercial');
    // Replace all source-backed fields when the picker navigates empty→bill or bill A→B.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceStateKey]);
  const linkedReturn = documentType === 'purchase_return' && Boolean(sourceDocumentId);
  const sourceHeaderSnapshot = linkedReturn ? Number(initialHeaderDiscount) || 0 : 0;
  const sourcePricedLines: ProrateSourceLine[] = useMemo(
    () =>
      linkedReturn
        ? (initialLines ?? [])
            .filter((l) => l.sourceQuantity != null && l.sourceQuantity !== '')
            .map((l) => ({
              productId: l.productId || null,
              description: l.description,
              quantity: Number(String(l.sourceQuantity).replace(/[^0-9.-]/g, '')) || 0,
              unitPrice: Number(String(l.unitPrice).replace(/[^0-9.-]/g, '')) || 0,
              discountAmount: Number(String(l.sourceDiscountAmount ?? '0').replace(/[^0-9.-]/g, '')) || 0,
            }))
        : [],
    [linkedReturn, initialLines],
  );

  const handleSearchActive = useCallback(
    (active: boolean) => {
      if (active) {
        if (!pinDetailsExpanded) setDetailsCollapsed(true);
      } else {
        setDetailsCollapsed(false);
        setPinDetailsExpanded(false);
      }
    },
    [pinDetailsExpanded],
  );

  const computed = useMemo(() => {
    if (linkedReturn && sourcePricedLines.length > 0 && (sourceTotalProp ?? 0) > 0) {
      const preview = linkedReturnPreviewDisplay(
        sourcePricedLines,
        sourceHeaderSnapshot,
        lines.map((l) => ({
          productId: l.productId || null,
          description: l.description,
          quantity: Number(String(l.quantity).replace(/[^0-9.-]/g, '')) || 0,
        })),
        {
          sourceTotal: sourceTotalProp ?? 0,
          priorReturnTotal: alreadyReturnedTotal,
          priorReturnLines,
        },
        sourceVatRate,
      );
      if (preview.kind === 'invalid-quantity') {
        return {
          invalidQuantity: true as const,
          enteredQty: preview.enteredQty,
          remainingQty: preview.remainingQty,
          subtotal: 0,
          discountAmt: 0,
          vatAmount: 0,
          vatRate: 0,
          postsVat: false,
          informationalVat: false,
          total: 0,
        };
      }
      return {
        invalidQuantity: false as const,
        subtotal: preview.subtotal,
        discountAmt: preview.headerDiscount,
        vatAmount: preview.vat,
        vatRate: sourceVatRate,
        postsVat: preview.vat > 0,
        informationalVat: false,
        total: preview.total,
      };
    }
    const lineAmounts = computeLineAmounts(lines);
    const subtotal = Math.round(lineAmounts.reduce((s, a) => s + a, 0) * 100) / 100;
    let discountAmt = 0;
    if (discountId && discounts) {
      const d = discounts.find((x) => x.id === discountId);
      if (d) {
        discountAmt =
          d.discountType === 'percent'
            ? Math.round(((subtotal * Number(d.value)) / 100) * 100) / 100
            : Number(d.value);
      }
    } else {
      const v = Number(String(headerDiscount).replace(/[^0-9.-]/g, '')) || 0;
      discountAmt =
        headerDiscountType === 'percent'
          ? Math.round(((subtotal * v) / 100) * 100) / 100
          : v;
    }
    discountAmt = Math.min(Math.max(0, discountAmt), subtotal);
    const net = Math.round((subtotal - discountAmt) * 100) / 100;
    const vatPreview = purchasePreviewTotals({
      documentType,
      invoiceKind,
      vatRegistered: Boolean(vatRegistered),
      ratePercent: vatRatePercent ?? 18,
      net,
      charges: showSupplierCharges
        ? (Number(String(freightAmount).replace(/[^0-9.]/g, '')) || 0) + (Number(String(otherCharges).replace(/[^0-9.]/g, '')) || 0)
        : 0,
    });
    return {
      invalidQuantity: false as const,
      subtotal,
      discountAmt,
      vatAmount: vatPreview.vatAmount,
      vatRate: vatPreview.vatRate,
      postsVat: vatPreview.postsInputVat,
      informationalVat: vatPreview.informational,
      total: vatPreview.postsInputVat ? vatPreview.payableGross : vatPreview.net,
    };
  }, [
    lines,
    headerDiscount,
    headerDiscountType,
    discountId,
    discounts,
    linkedReturn,
    sourceHeaderSnapshot,
    sourcePricedLines,
    sourceTotalProp,
    sourceVatRate,
    alreadyReturnedTotal,
    priorReturnLines,
    documentType,
    invoiceKind,
    vatRegistered,
    vatRatePercent,
    showSupplierCharges,
    freightAmount,
    otherCharges,
  ]);

  return (
    <div className="workspace party-workspace">
      <form
        className="doc-form-shell"
        onSubmit={async (e) => {
          if (preventOver100DiscountSubmit(e, lines)) return;
          if (
            preventExcessiveHeaderDiscountSubmit(e, {
              lines,
              headerDiscountType,
              headerDiscountValue: headerDiscount,
              discountId,
              savedDiscount: (() => {
                const d = discounts?.find((x) => x.id === discountId);
                return d ? { discountType: d.discountType, value: Number(d.value) } : null;
              })(),
              skipManual: linkedReturn,
            })
          ) {
            return;
          }
          if (
            linkedReturn &&
            preventReturnQtyExceededSubmit(
              e,
              sourceQtyLines,
              priorReturnLines,
              lines,
              PURCHASE_RETURN_QTY_MESSAGE,
            )
          ) {
            return;
          }
          await submitRetainingFields(e, createCommercialDocumentFromForm);
        }}
      >
        <IdempotencyField />
        <input type="hidden" name="documentType" value={documentType} />
        <input type="hidden" name="lineCount" value={String(Math.max(lines.length, 1))} />
        <input type="hidden" name="headerDiscount" value={String(computed.discountAmt)} />
        <input type="hidden" name="headerDiscountType" value={headerDiscountType} />
        <input type="hidden" name="headerDiscountValue" value={String(headerDiscount)} />
        {sourceDocumentId ? (
          <input type="hidden" name="sourceDocumentId" value={sourceDocumentId} />
        ) : null}

        <div className="party-form-top">
          <Link href={backHref} className="party-back-btn">
            <span className="party-back-arrow" aria-hidden>
              ←
            </span>
            <span>
              <strong>Back to list</strong>
              <small>{backLabel}</small>
            </span>
          </Link>
          {banner ? (
            <div style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: 'var(--ink-soft)' }}>
              {banner}
            </div>
          ) : null}
        </div>

        <div className="doc-form-scroll">
          {detailsCollapsed ? (
            <button
              type="button"
              className="doc-details-collapsed-bar"
              onClick={() => {
                setDetailsCollapsed(false);
                setPinDetailsExpanded(true);
              }}
            >
              <span>
                <strong>Document details</strong>
                <small>Click to expand</small>
              </span>
              <span className="doc-details-collapsed-hint">Expand</span>
            </button>
          ) : null}

          <div className={`doc-form-header ${detailsCollapsed ? 'is-collapsed' : ''}`}>
            {documentType === 'purchase_return' ? (
              <PurchaseReturnBillPicker
                selectedNumber={sourceDocumentNumber ?? null}
                remainingQuantity={remainingQuantity}
                remainingValue={remainingValue}
              />
            ) : null}
            <PartyNameFields
              label={partyLabel}
              placeholder={partyPlaceholder}
              partyOptions={partyOptions}
              defaultPartyName={initialPartyName ?? undefined}
              locked={linkedReturn}
              partyName={linkedReturn ? initialPartyName ?? undefined : undefined}
            />
            <div className="field">
              <label>Date *</label>
              <input className="input" name="issueDate" type="date" defaultValue={todayString()} required />
            </div>
            <div className="field">
              <label>Due date</label>
              <input className="input" name="dueDate" type="date" />
            </div>
            <BrandLocationFields brands={brands} locations={locations} />
            {currencyField}
            {showPurchaseExtras ? (
              <>
                <div className="field">
                  <label>Delivery date</label>
                  <input className="input" name="deliveryDate" type="date" />
                </div>
                <div className="field">
                  <label>Supplier invoice #</label>
                  <input
                    className="input"
                    name="supplierInvoiceNumber"
                    placeholder="Vendor bill / invoice no."
                    maxLength={80}
                  />
                </div>
                <div className="field">
                  <label>Payment terms</label>
                  <select
                    className="input"
                    name="paymentMode"
                    defaultValue={defaultPaymentTerms || 'Net 30'}
                  >
                    <option value="">—</option>
                    <option value="Due on receipt">Due on receipt</option>
                    <option value="Net 7">Net 7</option>
                    <option value="Net 15">Net 15</option>
                    <option value="Net 30">Net 30</option>
                    <option value="Net 45">Net 45</option>
                    <option value="Net 60">Net 60</option>
                  </select>
                </div>
              </>
            ) : null}
            {showPurchaseVat ? (
              <PurchaseVatFields
                vatRegistered={vatRegistered}
                vatRatePercent={vatRatePercent ?? 18}
                defaultInvoiceKind={defaultInvoiceKind}
                informational={documentType === 'purchase_order' || documentType === 'goods_receipt'}
                value={invoiceKind}
                onChange={setInvoiceKind}
              />
            ) : null}
            {showLandedCost ? (
              <>
                <div className="field">
                  <label>Freight / shipping</label>
                  <input className="input" name="freightAmount" inputMode="decimal" placeholder="0" />
                  {documentType !== 'import_purchase' ? (
                    <span className="field-help">On a tax invoice, VAT is added to freight and other charges as to the goods.</span>
                  ) : null}
                </div>
                {currency.code === 'LKR' ? (
                  <div className="field">
                    <label>Customs duty</label>
                    <input className="input" name="dutyAmount" inputMode="decimal" placeholder="0" />
                  </div>
                ) : null}
                <div className="field">
                  <label>Other charges</label>
                  <input className="input" name="otherCharges" inputMode="decimal" placeholder="0" />
                </div>
              </>
            ) : null}
            {showSupplierCharges && !showLandedCost ? (
              <>
                <AmountField
                  id="supplier-freight"
                  name="freightAmount"
                  label="Freight / delivery"
                  placeholder="0"
                  value={freightAmount}
                  onChange={(e) => setFreightAmount(e.target.value)}
                  help="On a tax invoice, VAT is added to freight and other charges as to the goods."
                />
                <AmountField
                  id="supplier-other-charges"
                  name="otherCharges"
                  label="Other charges"
                  placeholder="0"
                  value={otherCharges}
                  onChange={(e) => setOtherCharges(e.target.value)}
                />
              </>
            ) : null}
            {discounts && discounts.length > 0 ? (
              <div className="field">
                <label>Saved discount</label>
                <select
                  className="input"
                  name="discountId"
                  value={discountId}
                  onChange={(e) => setDiscountId(e.target.value)}
                >
                  <option value="">None — use values below</option>
                  {discounts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} (
                      {d.discountType === 'percent' ? `${d.value}%` : formatLKR(Number(d.value))})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="field">
              <label>Invoice discount</label>
              <div className="cluster" style={{ gap: 6 }}>
                <select
                  className="input"
                  value={headerDiscountType}
                  onChange={(e) => setHeaderDiscountType(e.target.value as 'percent' | 'fixed')}
                  disabled={Boolean(discountId)}
                  style={{ maxWidth: 90 }}
                >
                  <option value="percent">%</option>
                  <option value="fixed">{currency.code}</option>
                </select>
                <input
                  className="input"
                  inputMode="decimal"
                  value={headerDiscount}
                  onChange={(e) => setHeaderDiscount(e.target.value)}
                  placeholder="0"
                  disabled={Boolean(discountId)}
                />
              </div>
            </div>
            {showPaymentAccount && paymentAccounts ? (
              <div className="field">
                <label>{documentType === 'purchase_return' ? 'Refund from account' : 'Payment account'}</label>
                <select
                  className="input"
                  name="paymentAccountCode"
                  defaultValue={defaultPaymentCode ?? '1000'}
                >
                  {paymentAccounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                {documentType === 'purchase_return' ? (
                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ink-soft)' }}>
                    Cash purchase returns refund an active cash, bank, or card account. The original
                    purchase payment is kept.
                  </p>
                ) : null}
              </div>
            ) : null}
            {showExpenseAccount && expenseAccounts && expenseAccounts.length > 0 ? (
              <div className="field">
                <label>Expense account</label>
                <select
                  className="input"
                  value={expenseCode}
                  onChange={(e) => setExpenseCode(e.target.value)}
                >
                  {expenseAccounts.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                {expenseAccounts.find((a) => a.code === expenseCode)?.name.endsWith('(fixed asset)') ? (
                  <p className="field-help">A fixed asset: after saving, add it under Fixed assets → Add asset so it is depreciated.</p>
                ) : null}
              </div>
            ) : null}
            {/* Input VAT apportionment: a full row at the end of the header, beside the cost it adds to. */}
            {showPurchaseVat && inputVat?.enabled && computed.postsVat && ['cash_purchase', 'vendor_bill', 'purchase'].includes(documentType) ? (
              <InputVatUseField
                info={inputVat}
                value={inputVatUse}
                onChange={setInputVatUse}
                vatAmount={computed.vatAmount}
                costLabel={expenseAccounts?.find((a) => a.code === expenseCode)?.name ?? 'the cost'}
              />
            ) : null}
          </div>

          {creditWarning ? (
            <p style={{ fontSize: 12, color: 'var(--warning)', margin: 0 }}>
              Credit limit is advisory. Review open AR before posting large invoices.
            </p>
          ) : null}

          <DocumentLinesEditor
            products={catalog}
            lines={lines}
            onChange={setLines}
            sourcePricedLines={sourcePricedLines}
            currency={currency}
            onSearchActive={handleSearchActive}
            onCatalogProduct={(p) =>
              setCatalog((prev) => (prev.some((x) => x.id === p.id) ? prev : [p, ...prev]))
            }
            linePriceMode={
              /purchase|vendor_bill|goods_receipt|import_purchase|cash_purchase/.test(documentType)
                ? 'cost'
                : 'sell'
            }
            hint={
              /purchase|vendor_bill|goods_receipt|import_purchase|cash_purchase/.test(documentType)
                ? 'Lot cost is what you paid this time — not the sell price. FIFO keeps each carton.'
                : 'Search catalog · free text · Save as product (service default)'
            }
          />

          {/* Apply expense account to each line for purchase GL */}
          {showExpenseAccount
            ? lines.map((_, i) => (
                <input
                  key={`exp-${i}`}
                  type="hidden"
                  name={`line_${i}_accountCode`}
                  value={expenseCode}
                />
              ))
            : null}

          <div className="doc-form-bottom">
            <div className="field doc-notes" style={{ margin: 0 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-muted)' }}>Notes</label>
              <input className="input" name="notes" placeholder="Optional notes" />
            </div>
            <div className="doc-totals" aria-live="polite">
              {computed.invalidQuantity ? (
                <div className="doc-totals-row" style={{ color: 'var(--danger, #b91c1c)' }}>
                  <span>
                    Return quantity {computed.enteredQty} exceeds remaining {computed.remainingQty}.
                    Save is refused. This is not a source discount.
                  </span>
                </div>
              ) : (
                <>
                  <div className="doc-totals-row">
                    <span>Subtotal</span>
                    <strong>{currency.code} {money(computed.subtotal)}</strong>
                  </div>
                  <div className="doc-totals-row">
                    <span>Discount</span>
                    <strong>{currency.code} {money(computed.discountAmt)}</strong>
                  </div>
                  {computed.postsVat && computed.vatAmount > 0 ? (
                    <div className="doc-totals-row">
                      <span>Input VAT ({formatVatPercent(computed.vatRate)}%)</span>
                      <strong>{currency.code} {money(computed.vatAmount)}</strong>
                    </div>
                  ) : null}
                  {computed.informationalVat ? (
                    <>
                      <div className="doc-totals-row">
                        <span>Input VAT on bill ({formatVatPercent(computed.vatRate)}%)</span>
                        <strong>{currency.code} {money(computed.vatAmount)}</strong>
                      </div>
                      <div className="doc-totals-row">
                        <span>Bill total after convert</span>
                        <strong>{currency.code} {money(Math.round((computed.subtotal - computed.discountAmt + computed.vatAmount) * 100) / 100)}</strong>
                      </div>
                    </>
                  ) : null}
                  <div className="doc-totals-row is-total">
                    <span>{computed.postsVat ? 'Payable gross' : 'Total'}</span>
                    <strong>{currency.code} {money(computed.total)}</strong>
                  </div>
                  <BookTotalRow currency={currency} total={computed.total} />
                </>
              )}
            </div>
          </div>
        </div>

        <div className="doc-form-footer">
          <Link href={backHref}>
            <Button variant="secondary" type="button">
              Cancel
            </Button>
          </Link>
          <Button variant="primary" type="submit" disabled={lines.length === 0}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
