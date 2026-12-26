'use server';

import { randomUUID } from 'node:crypto';
import { creditPrintTitle, displayedLineNetSubtotal, isCreditPrintDocument } from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import {
  and,
  brands,
  businessDocumentLines,
  businessDocuments,
  companyProfiles,
  db,
  eq,
  isNull,
  parties,
  taxProfiles,
  platformDb,
  withTenantContext,
} from '@bookone/db';
import { resolveActiveStyleSnapshot } from '@/app/actions/document-styles';
import { documentFx, foreignLine, foreignSubtotal } from '@/lib/document-currency';
import { publicOrigin } from '@/lib/public-origin';
import {
  kindFromDocument,
  parseStyleSnapshot,
  type DocumentStyleKind,
  type DocumentStyleSnapshot,
} from '@/lib/document-style';
import type { PrintData, PrintDesign, PrintKind } from '@bookone/print-design';

export type DocumentPrintModel = {
  kind: DocumentStyleKind;
  title: string;
  credit: boolean;
  sourceNumber: string | null;
  /** Number of the paper invoice this sale was first written on. */
  originalNumber?: string | null;
  style: DocumentStyleSnapshot;
  company: {
    name: string;
    address: string;
    phone: string;
    email: string;
    tin: string;
    registrationNumber: string;
    website: string;
  };
  party: {
    name: string;
    address: string;
    phone: string;
    tin: string;
    label: string;
  };
  meta: {
    dateLabel: string;
    date: string;
    numberLabel: string;
    number: string;
    dueDate: string | null;
    deliveryDate: string | null;
    placeOfSupply: string | null;
    paymentMode: string | null;
    channel: string | null;
  };
  lines: {
    id: string;
    sku: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    amount: number;
  }[];
  totals: {
    subtotal: number;
    discount: number;
    vat: number;
    vatRate: number;
    total: number;
    words: string | null;
  };
  /** Set when the document is not in LKR: the amounts above are in `currency`, these are the LKR in the books. */
  book?: { currency: string; rate: string; vat: number; total: number } | null;
  notes: string | null;
  /** Set when an approved print design prints this document (otherwise the standard print is used). */
  design?: { versionId: string; name: string; version: number; layout: PrintDesign; data: PrintData } | null;
};

/** Which print item a business document prints as. */
function printKindFor(documentType: string, styleKind: DocumentStyleKind, credit: boolean): PrintKind {
  if (credit) return 'credit_note';
  if (documentType === 'sales_order') return 'sales_order';
  if (documentType === 'pos_sale') return 'pos_bill';
  if (styleKind === 'quotation') return 'quotation';
  if (styleKind === 'tax_invoice') return 'tax_invoice';
  if (styleKind === 'receipt') return 'receipt';
  return 'invoice';
}

type SnapshotWithDesigns = DocumentStyleSnapshot & { printDesigns?: Partial<Record<PrintKind, string>> };

/**
 * Pick the print design for a document: the version it printed with before (kept forever, so
 * reprints look the same), else the version in use now (remembered on the document).
 * Documents that printed with a custom document style before designs existed keep that style.
 */
async function attachDesign(
  tenantId: string,
  doc: { id: string; printStyleSnapshot: string | null },
  model: DocumentPrintModel,
  pkind: PrintKind,
  opts: { storedCustomStyle: boolean; tradingName: string },
): Promise<DocumentPrintModel> {
  const { designForDocument, assetUrls } = await import('@/lib/print-designs');
  // A document that printed earlier with a custom document style keeps that look.
  let snap: SnapshotWithDesigns | null = null;
  try {
    snap = doc.printStyleSnapshot ? (JSON.parse(doc.printStyleSnapshot) as SnapshotWithDesigns) : null;
  } catch {
    snap = null;
  }
  const chosen = await designForDocument(
    tenantId,
    { id: doc.id, printStyleSnapshot: snap ? JSON.stringify(snap) : JSON.stringify(model.style) },
    pkind,
    { keepStandard: opts.storedCustomStyle },
  );
  if (!chosen) return { ...model, design: null };
  const { designUsesQr, printDataFromModel } = await import('@/lib/print-data');
  let qrImage: string | null = null;
  if (designUsesQr(chosen.design) && model.style.publicUrl) {
    qrImage = model.style.qrDataUrl ?? null;
    if (!qrImage) {
      const { toQrDataUrl } = await import('@/lib/qr-dataurl');
      qrImage = await toQrDataUrl(model.style.publicUrl);
    }
  }
  const assets = await assetUrls(tenantId);
  const data = printDataFromModel(model, pkind, { tradingName: opts.tradingName, assets, qrImage });
  return { ...model, design: { versionId: chosen.id, name: chosen.name, version: chosen.version, layout: chosen.design, data } };
}

function titleFor(kind: DocumentStyleKind) {
  if (kind === 'quotation') return 'QUOTATION';
  if (kind === 'tax_invoice') return 'TAX INVOICE';
  if (kind === 'receipt') return 'RECEIPT';
  return 'INVOICE';
}

export async function getDocumentPrintModel(
  documentId: string,
  opts?: { tenantId?: string; printAs?: PrintKind },
): Promise<DocumentPrintModel | null> {
  const tenantId = opts?.tenantId ?? (await requireTenantContext()).tenantId;
  return withTenantContext(tenantId, async () => {
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, tenantId),
          eq(businessDocuments.id, documentId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;

    // A till bill or shop order with exempt goods has VAT but no tax invoice number: it prints as an invoice.
    const kind = kindFromDocument(doc.documentType, ['pos_sale', 'sales_invoice'].includes(doc.documentType) && doc.status !== 'draft' && !doc.taxInvoiceNumber ? 'commercial' : doc.invoiceKind);
    const creditTitle = creditPrintTitle(doc.documentType);
    const credit = isCreditPrintDocument(doc.documentType);
    let sourceNumber: string | null = null;
    if (doc.sourceDocumentId) {
      const [src] = await db()
        .select({ documentNumber: businessDocuments.documentNumber })
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, tenantId),
            eq(businessDocuments.id, doc.sourceDocumentId),
            isNull(businessDocuments.voidedAt),
          ),
        )
        .limit(1);
      sourceNumber = src?.documentNumber ?? null;
    }
    const [party] = await db().select().from(parties).where(eq(parties.id, doc.partyId)).limit(1);
    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)));
    const [company] = await db()
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.tenantId, tenantId))
      .limit(1);
    const [tax] = await db().select().from(taxProfiles).where(eq(taxProfiles.tenantId, tenantId)).limit(1);

    const live = await resolveActiveStyleSnapshot(tenantId, kind, doc.brandId ?? null);
    const stored = doc.printStyleSnapshot ? parseStyleSnapshot(doc.printStyleSnapshot, kind) : null;
    const storedIsDefault = !stored || stored.name === 'BookOne default';
    let style = storedIsDefault ? live : stored;
    const { resolveProductImageUrl } = await import('@/lib/product-image');
    style = {
      ...style,
      logoUrl: (await resolveProductImageUrl(style.logoImageKey ?? null, tenantId)) || style.logoUrl,
    };
    if (storedIsDefault && live.name !== 'BookOne default') {
      try {
        await db()
          .update(businessDocuments)
          .set({ printStyleSnapshot: JSON.stringify(style), updatedAt: new Date() })
          .where(eq(businessDocuments.id, doc.id));
      } catch {
        /* column may not exist until 035 */
      }
    }

    let token: string | null = doc.publicToken ?? null;
    if (!token) {
      const created = randomUUID().replace(/-/g, '').slice(0, 16);
      try {
        await db().update(businessDocuments).set({ publicToken: created, updatedAt: new Date() }).where(eq(businessDocuments.id, doc.id));
        token = created;
      } catch {
        token = null;
      }
    }
    const origin = await publicOrigin();
    const publicUrl = token && origin ? `${origin}/i/${token}` : null;
    if (publicUrl) style.publicUrl = publicUrl;
    if (style.showQr && publicUrl) {
      const { toQrDataUrl } = await import('@/lib/qr-dataurl');
      style.qrDataUrl = await toQrDataUrl(publicUrl);
      style.publicUrl = publicUrl;
    }

    const companyName = company?.legalName || company?.tradingName || 'Company';
    const companyAddress = [company?.addressLine1, company?.addressLine2, company?.city, company?.postalCode]
      .filter(Boolean)
      .join(', ');

    let website = company?.website ?? '';
    if (doc.brandId) {
      const [brand] = await db()
        .select({
          website: brands.website,
          bankDetails: brands.bankDetails,
        })
        .from(brands)
        .where(and(eq(brands.id, doc.brandId), eq(brands.tenantId, tenantId), isNull(brands.voidedAt)))
        .limit(1);
      if (brand?.website) website = brand.website;
      if (brand?.bankDetails?.trim()) {
        style = { ...style, showBank: true, bankDetails: brand.bankDetails };
      }
    }

    const fx = documentFx(doc);
    const base: DocumentPrintModel = {
      kind,
      title: creditTitle ?? titleFor(kind),
      credit,
      sourceNumber,
      originalNumber: doc.originalNumber,
      style,
      company: {
        name: companyName,
        address: companyAddress,
        phone: company?.phone ?? '',
        email: company?.email ?? '',
        tin: tax?.tin ?? '',
        registrationNumber: company?.registrationNumber ?? '',
        website,
      },
      party: {
        name: party?.legalName || party?.displayName || party?.name || '',
        address: doc.purchaserAddress || party?.addressLine1 || party?.address || '',
        phone: doc.purchaserPhone || party?.phoneMobile || party?.phone || '',
        tin: doc.purchaserTin || party?.tin || '',
        label: credit
          ? doc.documentType === 'purchase_return'
            ? 'Vendor'
            : 'Customer'
          : kind === 'quotation' || kind === 'invoice' || kind === 'tax_invoice'
            ? 'Customer'
            : 'Party',
      },
      meta: {
        dateLabel: credit ? 'Credit date' : kind === 'quotation' ? 'Quote date' : 'Date of invoice',
        date: doc.issueDate,
        numberLabel: credit
          ? 'Credit no.'
          : kind === 'tax_invoice'
            ? 'Tax invoice no.'
            : kind === 'quotation'
              ? 'Quote no.'
              : 'Invoice no.',
        number: (kind === 'tax_invoice' ? doc.taxInvoiceNumber : null) || doc.documentNumber,
        dueDate: doc.dueDate,
        deliveryDate: doc.deliveryDate,
        placeOfSupply: doc.placeOfSupply,
        paymentMode: doc.paymentMode,
        channel: doc.saleChannel,
      },
      lines: lines.map((l) => {
        const quantity = Number(l.quantity);
        const inLkr = { unitPrice: Number(l.unitPrice), discount: Number(l.discountAmount ?? 0), amount: Number(l.lineTotal) };
        const shown = fx ? foreignLine(fx.rate, { quantity, unitPrice: inLkr.unitPrice, discountAmount: inLkr.discount, fxUnitPrice: l.fxUnitPrice != null ? Number(l.fxUnitPrice) : null, fxDiscount: l.fxDiscount != null ? Number(l.fxDiscount) : null }) : inLkr;
        return { id: l.id, sku: l.lineRef, description: l.description, quantity, ...shown };
      }),
      book: fx ? { currency: doc.currency, rate: fx.rate, vat: Number(doc.taxTotal), total: Number(doc.total) } : null,
      totals: {
        subtotal: fx ? foreignSubtotal(fx) : displayedLineNetSubtotal(Number(doc.subtotal), Number(doc.discountTotal ?? 0)),
        discount: fx ? fx.discount : Number(doc.discountTotal ?? 0),
        vat: fx ? fx.tax : Number(doc.taxTotal),
        vatRate: Number(doc.vatRate),
        total: fx ? fx.total : Number(doc.total),
        words: doc.amountInWords,
      },
      notes: doc.additionalInfo || doc.notes,
    };
    const pkind = opts?.printAs ?? printKindFor(doc.documentType, kind, credit);
    return attachDesign(tenantId, doc, base, pkind, {
      storedCustomStyle: !storedIsDefault,
      tradingName: company?.tradingName ?? '',
    });
  });
}

export async function getPublicPrintModel(token: string): Promise<DocumentPrintModel | null> {
  const clean = token.trim();
  if (!clean) return null;
  // The link's token is the key: the company is not known before this lookup.
  const [hit] = await platformDb()
    .select({ id: businessDocuments.id, tenantId: businessDocuments.tenantId })
    .from(businessDocuments)
    .where(and(eq(businessDocuments.publicToken, clean), isNull(businessDocuments.voidedAt)))
    .limit(1);
  if (!hit) return null;
  return getDocumentPrintModel(hit.id, { tenantId: hit.tenantId });
}

/** Payment receipts are not stored documents: use the receipt design in use now, if any. */
async function receiptWithDesign(tenantId: string, model: DocumentPrintModel, tradingName: string): Promise<DocumentPrintModel> {
  const { inUseVersion, assetUrls } = await import('@/lib/print-designs');
  const chosen = await inUseVersion(tenantId, 'receipt');
  if (!chosen) return { ...model, design: null };
  const { printDataFromModel } = await import('@/lib/print-data');
  const data = printDataFromModel(model, 'receipt', { tradingName, assets: await assetUrls(tenantId) });
  return { ...model, design: { versionId: chosen.id, name: chosen.name, version: chosen.version, layout: chosen.design, data } };
}

export async function getReceiptPrintModel(opts: {
  date: string;
  account: string;
  customer: string;
  rows: { number: string; customer: string; amount: number }[];
  total: number;
  notes?: string | null;
}): Promise<DocumentPrintModel> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const style = await resolveActiveStyleSnapshot(user.tenantId, 'receipt', null);
    const [company] = await db()
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.tenantId, user.tenantId))
      .limit(1);
    const [tax] = await db().select().from(taxProfiles).where(eq(taxProfiles.tenantId, user.tenantId)).limit(1);
    const companyAddress = [company?.addressLine1, company?.addressLine2, company?.city, company?.postalCode]
      .filter(Boolean)
      .join(', ');
    const receipt: DocumentPrintModel = {
      kind: 'receipt',
      title: 'PAYMENT RECEIPT',
      credit: false,
      sourceNumber: null,
      style,
      company: {
        name: company?.legalName || company?.tradingName || 'Company',
        address: companyAddress,
        phone: company?.phone ?? '',
        email: company?.email ?? '',
        tin: tax?.tin ?? '',
        registrationNumber: company?.registrationNumber ?? '',
        website: company?.website ?? '',
      },
      party: {
        name: opts.customer,
        address: '',
        phone: '',
        tin: '',
        label: 'Received from',
      },
      meta: {
        dateLabel: 'Payment date',
        date: opts.date,
        numberLabel: 'Deposited to',
        number: opts.account || '—',
        dueDate: null,
        deliveryDate: null,
        placeOfSupply: null,
        paymentMode: null,
        channel: null,
      },
      lines: opts.rows.map((r, i) => ({
        id: String(i),
        sku: r.number,
        description: r.customer,
        quantity: 1,
        unitPrice: r.amount,
        discount: 0,
        amount: r.amount,
      })),
      totals: {
        subtotal: opts.total,
        discount: 0,
        vat: 0,
        vatRate: 0,
        total: opts.total,
        words: null,
      },
      notes: opts.notes ?? null,
    };
    return receiptWithDesign(user.tenantId, receipt, company?.tradingName ?? '');
  });
}
