'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { userMessageForError } from '@/lib/coreguard-errors';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import {
  and,
  db,
  desc,
  eq,
  isNull,
  posRegisters,
  posShifts,
  withTenantContext,
} from '@bookone/db';
import { createCommercialDocument } from '@/app/actions/commercial-docs';
import { listPosRegisters, type PosRegisterRow } from '@/app/actions/pos-registers';
import { listProducts } from '@/app/actions/inventory';
import { listActiveDiscounts } from '@/app/actions/commercial-docs';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { listPartyOptions } from '@/app/actions/parties';
import { getTenantInfo } from '@/app/actions/workspace';
import { assertModuleWrite } from '@/lib/module-access';
import { getMyAccess } from '@/lib/access';
import { assertDimensionScope } from '@/lib/dimension-scope';

export interface PosProductLite {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  category: string | null;
  sellPrice: number;
  unitCost: number;
  productType: string;
  taxStatus?: string;
  imageUrl: string | null;
  qtyOnHand: number;
}

export interface PosShiftRow {
  id: string;
  registerId: string;
  status: string;
  openingFloat: number;
  openedAt: string;
}

export interface PosBootstrap {
  tenantName: string;
  cashierName: string;
  registers: PosRegisterRow[];
  openShifts: PosShiftRow[];
  products: PosProductLite[];
  categories: string[];
  discounts: { id: string; name: string; discountType: string; value: number }[];
  partyOptions: { id: string; name: string; code: string | null }[];
  vatRegistered: boolean;
  vatRatePercent: number;
  /** QA-1126-19: refunds post a sales return, which needs Sales Returns write. */
  canRefund: boolean;
}

const POS_REFUND_DENIED_MESSAGE =
  'Refunds need a manager. Your job can sell at the till but cannot post returns; ask an Owner or Manager, or have them add Sales Returns to your job.';

export async function getPosBootstrap(): Promise<PosBootstrap> {
  const user = await requireTenantContext();
  const [tenant, registers, products, discounts, partyOptions, settings, openShifts] =
    await Promise.all([
      getTenantInfo(),
      listPosRegisters(),
      listProducts({ status: 'active', sort: 'name', dir: 'asc' }),
      listActiveDiscounts(),
      listPartyOptions('customer'),
      getSalesSettings(),
      withTenantContext(user.tenantId, async () => {
        const rows = await db()
          .select()
          .from(posShifts)
          .where(
            and(
              eq(posShifts.tenantId, user.tenantId),
              eq(posShifts.status, 'open'),
            ),
          )
          .orderBy(desc(posShifts.openedAt));
        return rows.map((s) => ({
          id: s.id,
          registerId: s.registerId,
          status: s.status,
          openingFloat: Number(s.openingFloat),
          openedAt: s.openedAt.toISOString(),
        }));
      }),
    ]);

  const sellable = products.filter((p) => p.sellable !== false && p.isActive === '1');
  const categories = Array.from(
    new Set(sellable.map((p) => p.category).filter((c): c is string => Boolean(c))),
  ).sort();

  return {
    tenantName: tenant.name,
    cashierName: tenant.userEmail ?? 'Cashier',
    registers: registers.filter((r) => r.isActive),
    openShifts,
    products: sellable.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      barcode: p.barcode,
      category: p.category,
      sellPrice: p.sellPrice,
      unitCost: p.unitCost,
      productType: p.productType,
      taxStatus: p.taxStatus,
      imageUrl: p.imageUrl ?? null,
      qtyOnHand: p.qtyOnHand,
    })),
    categories,
    discounts: discounts.map((d) => ({
      id: d.id,
      name: d.name,
      discountType: d.discountType,
      value: Number(d.value),
    })),
    partyOptions: partyOptions.map((p) => ({ id: p.id, name: p.name, code: p.code })),
    vatRegistered: settings.vatRegistered,
    vatRatePercent: settings.vatRatePercent,
    canRefund: Boolean((await getMyAccess())?.allows('sales.returns.write', 'write')),
  };
}

export async function openPosShift(input: {
  registerId: string;
  openingFloat?: number;
}): Promise<{ ok: boolean; error?: string; shiftId?: string }> {
  try {
    await assertModuleWrite('pos');
    const user = await requireTenantContext();
    const float = Math.max(0, Number(input.openingFloat ?? 0) || 0);

    const shiftId = await withTenantContext(user.tenantId, async () => {
      const [reg] = await db()
        .select()
        .from(posRegisters)
        .where(
          and(
            eq(posRegisters.tenantId, user.tenantId),
            eq(posRegisters.id, input.registerId),
            isNull(posRegisters.voidedAt),
            eq(posRegisters.isActive, '1'),
          ),
        )
        .limit(1);
      if (!reg) throw new Error('Register not found or inactive.');
      await assertDimensionScope({ locationId: reg.locationId });

      const [existing] = await db()
        .select({ id: posShifts.id })
        .from(posShifts)
        .where(
          and(
            eq(posShifts.tenantId, user.tenantId),
            eq(posShifts.registerId, input.registerId),
            eq(posShifts.status, 'open'),
          ),
        )
        .limit(1);
      if (existing) return existing.id;

      const [created] = await db()
        .insert(posShifts)
        .values({
          tenantId: user.tenantId,
          registerId: input.registerId,
          openedBy: user.id,
          status: 'open',
          openingFloat: float.toFixed(2),
        })
        .returning({ id: posShifts.id });
      return created.id;
    });

    revalidatePath('/pos');
    return { ok: true, shiftId };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not open shift.') };
  }
}

const completeSaleSchema = z.object({
  operationKey: z.string(),
  registerId: z.string().uuid(),
  shiftId: z.string().uuid(),
  partyName: z.string().min(1).max(255).default('Walk-in'),
  /** The picked customer, so points go to the right one even when two share a name. */
  partyId: z.string().uuid().optional().nullable(),
  invoiceKind: z.enum(['commercial', 'tax_invoice']).default('commercial'),
  tender: z.enum(['cash', 'card', 'bank', 'mixed']),
  /** Loyalty points paying part of the bill (docs/LOYALTY_POINTS_DESIGN.md); the tender pays the rest. */
  loyaltyPoints: z.number().int().positive().optional(),
  cashAmount: z.number().min(0).optional().default(0),
  cardAmount: z.number().min(0).optional().default(0),
  bankAmount: z.number().min(0).optional().default(0),
  headerDiscount: z.number().min(0).optional().default(0),
  discountId: z.string().uuid().optional().nullable(),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid().optional().nullable(),
        description: z.string().min(1),
        quantity: z.number().positive(),
        unitPrice: z.number().min(0),
      }),
    )
    .min(1),
});

function paymentCodeForTender(tender: string, registerDefault: string): string {
  if (tender === 'card') return '1200';
  if (tender === 'bank') return '1100';
  if (tender === 'cash') return registerDefault || '1000';
  // mixed: the cash part goes here; card and bank parts are posted to their own accounts
  return registerDefault || '1000';
}

export async function completePosSale(
  input: z.input<typeof completeSaleSchema>,
): Promise<{ ok: boolean; error?: string; id?: string; documentNumber?: string }> {
  try {
    await assertModuleWrite('pos');
    const parsed = completeSaleSchema.parse(input);
    const user = await requireTenantContext();

    const register = await withTenantContext(user.tenantId, async () => {
      const [reg] = await db()
        .select()
        .from(posRegisters)
        .where(
          and(
            eq(posRegisters.tenantId, user.tenantId),
            eq(posRegisters.id, parsed.registerId),
            isNull(posRegisters.voidedAt),
          ),
        )
        .limit(1);
      if (!reg) throw new Error('Register not found.');

      const [shift] = await db()
        .select()
        .from(posShifts)
        .where(
          and(
            eq(posShifts.tenantId, user.tenantId),
            eq(posShifts.id, parsed.shiftId),
            eq(posShifts.registerId, parsed.registerId),
            eq(posShifts.status, 'open'),
          ),
        )
        .limit(1);
      if (!shift) throw new Error('No open shift for this register. Open a shift first.');
      return reg;
    });

    const payCode = paymentCodeForTender(parsed.tender, register.defaultPaymentAccountCode);
    const tenderNote = [
      parsed.tender === 'mixed'
        ? `Mixed tender cash=${parsed.cashAmount} card=${parsed.cardAmount} bank=${parsed.bankAmount}`
        : `Tender: ${parsed.tender}`,
      parsed.loyaltyPoints ? `Points: ${parsed.loyaltyPoints}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    // Brand/location auto-filled inside createCommercialDocument (POS has no brand UI).
    // Prefer register location when set.
    const result = await createCommercialDocument({
      idempotencyKey: parsed.operationKey,
      documentType: 'pos_sale',
      partyName: parsed.partyName || 'Walk-in',
      ...(parsed.partyId ? { partyId: parsed.partyId } : {}),
      issueDate: sriLankaToday(),
      paymentAccountCode: payCode,
      ...(parsed.loyaltyPoints ? { loyaltyPoints: parsed.loyaltyPoints } : {}),
      // Mixed tender: card and bank parts go to their own accounts, the rest is cash.
      ...(parsed.tender === 'mixed'
        ? {
            otherPayments: [
              { accountCode: '1200', amount: parsed.cardAmount },
              { accountCode: '1100', amount: parsed.bankAmount },
            ].filter((p) => p.amount > 0),
          }
        : {}),
      paymentMode:
        parsed.tender === 'cash'
          ? 'Cash'
          : parsed.tender === 'card'
            ? 'Card'
            : parsed.tender === 'bank'
              ? 'Bank'
              : 'Mixed',
      invoiceKind: parsed.invoiceKind,
      saleChannel: 'local',
      headerDiscount: parsed.headerDiscount ?? 0,
      discountId: parsed.discountId ?? null,
      notes: [parsed.notes, tenderNote].filter(Boolean).join(' · '),
      registerId: parsed.registerId,
      shiftId: parsed.shiftId,
      posMode: 'sale',
      locationId: register.locationId ?? null,
      lines: parsed.lines.map((l) => ({
        productId: l.productId ?? null,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: 0,
        discountAmount: 0,
      })),
    });

    if (!result.ok || !result.id) {
      return { ok: false, error: result.error ?? 'Sale failed.' };
    }

    // Fetch document number for receipt
    let documentNumber = result.id;
    await withTenantContext(user.tenantId, async () => {
      const { businessDocuments } = await import('@bookone/db');
      const [doc] = await db()
        .select({ documentNumber: businessDocuments.documentNumber })
        .from(businessDocuments)
        .where(eq(businessDocuments.id, result.id!))
        .limit(1);
      if (doc) documentNumber = doc.documentNumber;
    });

    revalidatePath('/pos');
    revalidatePath('/sales/pos');
    revalidatePath('/transactions');
    return { ok: true, id: result.id, documentNumber };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Sale failed.') };
  }
}

export interface PosTicketLine {
  id: string;
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  discountAmount: number;
  /** Remaining qty available to return */
  remainingQty: number;
}

export interface PosTicket {
  id: string;
  documentNumber: string;
  issueDate: string;
  partyName: string;
  total: number;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  vatRate: number;
  invoiceKind: string;
  paymentMode: string | null;
  status: string;
  alreadyReturnedNet: number;
  priorReturnLines: { productId: string | null; description: string; quantity: number }[];
  lines: PosTicketLine[];
}

export interface PosTicketSummary {
  id: string;
  documentNumber: string;
  issueDate: string;
  partyName: string;
  total: number;
  status: string;
}

/** Recent POS sales for return picker (newest first). */
export async function listRecentPosSales(limit = 25): Promise<PosTicketSummary[]> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const { businessDocuments, parties } = await import('@bookone/db');
    const rows = await db()
      .select({
        id: businessDocuments.id,
        documentNumber: businessDocuments.documentNumber,
        issueDate: businessDocuments.issueDate,
        partyName: parties.name,
        total: businessDocuments.total,
        status: businessDocuments.status,
      })
      .from(businessDocuments)
      .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.documentType, 'pos_sale'),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .orderBy(desc(businessDocuments.issueDate), desc(businessDocuments.createdAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      documentNumber: r.documentNumber,
      issueDate: r.issueDate,
      partyName: r.partyName ?? 'Walk-in',
      total: Number(r.total),
      status: r.status,
    }));
  });
}

/** Lookup a POS sale by document number (exact or contains) or id. */
export async function lookupPosSale(query: string): Promise<{
  ok: boolean;
  error?: string;
  ticket?: PosTicket;
}> {
  try {
    const q = query.trim();
    if (!q) return { ok: false, error: 'Enter a receipt number.' };

    const user = await requireTenantContext();
    return withTenantContext(user.tenantId, async () => {
      const { businessDocuments, businessDocumentLines, parties, sql, or } = await import('@bookone/db');

      const conditions = [
        eq(businessDocuments.tenantId, user.tenantId),
        eq(businessDocuments.documentType, 'pos_sale'),
        isNull(businessDocuments.voidedAt),
      ];

      // UUID?
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(q);
      let docs;
      if (isUuid) {
        docs = await db()
          .select()
          .from(businessDocuments)
          .where(and(...conditions, eq(businessDocuments.id, q)))
          .limit(1);
      } else {
        const like = `%${q.toUpperCase()}%`;
        docs = await db()
          .select()
          .from(businessDocuments)
          .where(
            and(
              ...conditions,
              sql`upper(${businessDocuments.documentNumber}) like ${like}`,
            ),
          )
          .orderBy(desc(businessDocuments.issueDate))
          .limit(5);
      }

      if (docs.length === 0) return { ok: false, error: `No POS sale found for “${q}”.` };
      if (docs.length > 1) {
        // Prefer exact number match
        const exact = docs.find((d) => d.documentNumber.toUpperCase() === q.toUpperCase());
        if (!exact) {
          return {
            ok: false,
            error: `Multiple matches. Use full receipt no. e.g. ${docs[0].documentNumber}`,
          };
        }
        docs = [exact];
      }

      const doc = docs[0];
      const [party] = await db().select().from(parties).where(eq(parties.id, doc.partyId)).limit(1);
      const lines = await db()
        .select()
        .from(businessDocumentLines)
        .where(
          and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)),
        );

      // Sum already returned qty per product/description from linked returns
      const priorReturns = await db()
        .select({
          id: businessDocuments.id,
          subtotal: businessDocuments.subtotal,
        })
        .from(businessDocuments)
        .where(
          and(
            eq(businessDocuments.tenantId, user.tenantId),
            eq(businessDocuments.documentType, 'sales_return'),
            isNull(businessDocuments.voidedAt),
            or(
              eq(businessDocuments.sourcePosSaleId, doc.id),
              eq(businessDocuments.sourceDocumentId, doc.id),
            ),
          ),
        );

      const returnedByKey = new Map<string, number>();
      const priorReturnLines: { productId: string | null; description: string; quantity: number }[] =
        [];
      for (const ret of priorReturns) {
        const retLines = await db()
          .select()
          .from(businessDocumentLines)
          .where(
            and(
              eq(businessDocumentLines.documentId, ret.id),
              isNull(businessDocumentLines.voidedAt),
            ),
          );
        for (const rl of retLines) {
          const key = `${rl.productId ?? ''}|${rl.description}`;
          const qty = Number(rl.quantity);
          returnedByKey.set(key, (returnedByKey.get(key) ?? 0) + qty);
          priorReturnLines.push({
            productId: rl.productId,
            description: rl.description,
            quantity: qty,
          });
        }
      }

      const ticketLines: PosTicketLine[] = lines.map((l) => {
        const key = `${l.productId ?? ''}|${l.description}`;
        const sold = Number(l.quantity);
        const already = returnedByKey.get(key) ?? 0;
        const remaining = Math.max(0, Math.round((sold - already) * 10000) / 10000);
        return {
          id: l.id,
          productId: l.productId,
          description: l.description,
          quantity: sold,
          unitPrice: Number(l.unitPrice),
          lineTotal: Number(l.lineTotal),
          discountAmount: Number(l.discountAmount) || 0,
          remainingQty: remaining,
        };
      });

      const remainingTotal = ticketLines.reduce((s, l) => s + l.remainingQty, 0);
      if (remainingTotal <= 0) {
        return { ok: false, error: 'This ticket is already fully returned.' };
      }

      return {
        ok: true,
        ticket: {
          id: doc.id,
          documentNumber: doc.documentNumber,
          issueDate: doc.issueDate,
          partyName: party?.name ?? 'Walk-in',
          total: Number(doc.total),
          subtotal: Number(doc.subtotal) || 0,
          discountTotal: Number(doc.discountTotal) || 0,
          taxTotal: Number(doc.taxTotal) || 0,
          vatRate: Number(doc.vatRate) || 0,
          invoiceKind: doc.invoiceKind ?? 'commercial',
          paymentMode: doc.paymentMode,
          status: doc.status,
          alreadyReturnedNet: priorReturns.reduce((s, row) => s + Number(row.subtotal), 0),
          priorReturnLines,
          lines: ticketLines,
        },
      };
    });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Lookup failed.') };
  }
}

const completeReturnSchema = z.object({
  operationKey: z.string(),
  registerId: z.string().uuid(),
  shiftId: z.string().uuid(),
  sourcePosSaleId: z.string().uuid().optional().nullable(),
  partyName: z.string().min(1).max(255).default('Walk-in'),
  refundTender: z.enum(['cash', 'card', 'bank']),
  reason: z.string().max(500).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid().optional().nullable(),
        description: z.string().min(1),
        quantity: z.number().positive(),
        unitPrice: z.number().min(0),
      }),
    )
    .min(1),
});

export async function completePosReturn(
  input: z.input<typeof completeReturnSchema>,
): Promise<{ ok: boolean; error?: string; id?: string; documentNumber?: string }> {
  try {
    const parsed = completeReturnSchema.parse(input);
    const user = await requireTenantContext();
    if (!(await getMyAccess())?.allows('sales.returns.write', 'write')) {
      return { ok: false, error: POS_REFUND_DENIED_MESSAGE };
    }

    if (parsed.sourcePosSaleId) {
      const lookup = await lookupPosSale(parsed.sourcePosSaleId);
      if (!lookup.ok || !lookup.ticket) {
        return { ok: false, error: lookup.error ?? 'Original sale not found.' };
      }
      for (const line of parsed.lines) {
        const key = `${line.productId ?? ''}|${line.description}`;
        const orig = lookup.ticket.lines.find(
          (l) => `${l.productId ?? ''}|${l.description}` === key,
        );
        if (!orig) {
          return { ok: false, error: `Line not on original ticket: ${line.description}` };
        }
        if (line.quantity > orig.remainingQty + 0.0001) {
          return {
            ok: false,
            error: `Return qty ${line.quantity} exceeds remaining ${orig.remainingQty} for ${line.description}`,
          };
        }
      }
    }

    const register = await withTenantContext(user.tenantId, async () => {
      const [reg] = await db()
        .select()
        .from(posRegisters)
        .where(
          and(
            eq(posRegisters.tenantId, user.tenantId),
            eq(posRegisters.id, parsed.registerId),
            isNull(posRegisters.voidedAt),
          ),
        )
        .limit(1);
      if (!reg) throw new Error('Register not found.');

      const [shift] = await db()
        .select()
        .from(posShifts)
        .where(
          and(
            eq(posShifts.tenantId, user.tenantId),
            eq(posShifts.id, parsed.shiftId),
            eq(posShifts.registerId, parsed.registerId),
            eq(posShifts.status, 'open'),
          ),
        )
        .limit(1);
      if (!shift) throw new Error('No open shift for this register.');
      return reg;
    });

    const payCode = paymentCodeForTender(parsed.refundTender, register.defaultPaymentAccountCode);
    const noteParts = [
      'POS return',
      parsed.sourcePosSaleId ? `from sale ${parsed.sourcePosSaleId.slice(0, 8)}…` : 'free return',
      parsed.reason ? `Reason: ${parsed.reason}` : null,
      `Refund: ${parsed.refundTender}`,
    ].filter(Boolean);

    const result = await createCommercialDocument({
      idempotencyKey: parsed.operationKey,
      documentType: 'sales_return',
      partyName: parsed.partyName || 'Walk-in',
      issueDate: sriLankaToday(),
      paymentAccountCode: payCode,
      paymentMode:
        parsed.refundTender === 'cash'
          ? 'Cash'
          : parsed.refundTender === 'card'
            ? 'Card'
            : 'Bank',
      invoiceKind: 'commercial',
      saleChannel: 'local',
      notes: noteParts.join(' · '),
      registerId: parsed.registerId,
      shiftId: parsed.shiftId,
      posMode: 'return',
      sourcePosSaleId: parsed.sourcePosSaleId ?? null,
      sourceDocumentId: parsed.sourcePosSaleId ?? null,
      locationId: register.locationId ?? null,
      lines: parsed.lines.map((l) => ({
        productId: l.productId ?? null,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: 0,
        discountAmount: 0,
      })),
    });

    if (!result.ok || !result.id) {
      return { ok: false, error: result.error ?? 'Return failed.' };
    }

    let documentNumber = result.id;
    await withTenantContext(user.tenantId, async () => {
      const { businessDocuments } = await import('@bookone/db');
      const [doc] = await db()
        .select({ documentNumber: businessDocuments.documentNumber })
        .from(businessDocuments)
        .where(eq(businessDocuments.id, result.id!))
        .limit(1);
      if (doc) documentNumber = doc.documentNumber;
    });

    revalidatePath('/pos');
    revalidatePath('/sales/pos');
    revalidatePath('/sales/returns');
    revalidatePath('/transactions');
    return { ok: true, id: result.id, documentNumber };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Return failed.') };
  }
}

function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function parseMixedCashFromNotes(notes: string | null | undefined): number {
  if (!notes) return 0;
  const m = notes.match(/cash\s*=\s*([0-9]+(?:\.[0-9]+)?)/i);
  return m ? Number(m[1]) || 0 : 0;
}

export interface PosZReport {
  shiftId: string;
  registerId: string;
  registerCode: string;
  registerName: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  openedByName: string | null;
  closedByName: string | null;
  openingFloat: number;
  closingCashCount: number | null;
  expectedCash: number;
  varianceCash: number | null;
  notes: string | null;
  salesCount: number;
  salesTotal: number;
  returnsCount: number;
  returnsTotal: number;
  netSales: number;
  tenderSales: { cash: number; card: number; bank: number; mixed: number; points: number };
  tenderRefunds: { cash: number; card: number; bank: number; points: number };
  cashIn: number;
  cashOut: number;
  tickets: {
    id: string;
    documentNumber: string;
    documentType: string;
    paymentMode: string | null;
    total: number;
    issueDate: string;
  }[];
}

/** Build Z-report figures for a shift (open or closed). */
export async function getShiftZReport(shiftId: string): Promise<PosZReport | null> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const { businessDocuments, users } = await import('@bookone/db');

    const [shift] = await db()
      .select()
      .from(posShifts)
      .where(and(eq(posShifts.tenantId, user.tenantId), eq(posShifts.id, shiftId)))
      .limit(1);
    if (!shift) return null;

    const [reg] = await db()
      .select()
      .from(posRegisters)
      .where(eq(posRegisters.id, shift.registerId))
      .limit(1);

    const [opener] = await db()
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, shift.openedBy))
      .limit(1);
    let closerName: string | null = null;
    if (shift.closedBy) {
      const [closer] = await db()
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, shift.closedBy))
        .limit(1);
      closerName = closer?.name || closer?.email || null;
    }

    const docs = await db()
      .select({
        id: businessDocuments.id,
        documentNumber: businessDocuments.documentNumber,
        documentType: businessDocuments.documentType,
        paymentMode: businessDocuments.paymentMode,
        total: businessDocuments.total,
        issueDate: businessDocuments.issueDate,
        notes: businessDocuments.notes,
        posMode: businessDocuments.posMode,
      })
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.shiftId, shiftId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .orderBy(desc(businessDocuments.createdAt));

    let salesCount = 0;
    let salesTotal = 0;
    let returnsCount = 0;
    let returnsTotal = 0;
    const tenderSales = { cash: 0, card: 0, bank: 0, mixed: 0, points: 0 };
    const tenderRefunds = { cash: 0, card: 0, bank: 0, points: 0 };
    let cashIn = 0;
    let cashOut = 0;
    // Loyalty points are a tender, not cash: they stay out of expected cash (docs/LOYALTY_POINTS_DESIGN.md section 6).
    const { pointsTenderByDocument } = await import('@/lib/loyalty-db');
    const pointsPaid = await pointsTenderByDocument(user.tenantId, docs.map((d) => d.id));

    for (const d of docs) {
      const points = pointsPaid.get(d.id) ?? 0;
      const total = round2(Number(d.total) - points);
      if (d.documentType === 'pos_sale') tenderSales.points = round2(tenderSales.points + points);
      else tenderRefunds.points = round2(tenderRefunds.points + points);
      const mode = (d.paymentMode || '').toLowerCase();
      if (d.documentType === 'pos_sale') {
        salesCount += 1;
        salesTotal = round2(salesTotal + total + points);
        if (mode === 'cash') {
          tenderSales.cash = round2(tenderSales.cash + total);
          cashIn = round2(cashIn + total);
        } else if (mode === 'card') {
          tenderSales.card = round2(tenderSales.card + total);
        } else if (mode === 'bank') {
          tenderSales.bank = round2(tenderSales.bank + total);
        } else if (mode === 'mixed') {
          tenderSales.mixed = round2(tenderSales.mixed + total);
          const cashPart = parseMixedCashFromNotes(d.notes);
          cashIn = round2(cashIn + cashPart);
        } else {
          // default unknown → cash for float safety
          tenderSales.cash = round2(tenderSales.cash + total);
          cashIn = round2(cashIn + total);
        }
      } else if (d.documentType === 'sales_return' || d.posMode === 'return') {
        returnsCount += 1;
        returnsTotal = round2(returnsTotal + total + points);
        if (mode === 'card') {
          tenderRefunds.card = round2(tenderRefunds.card + total);
        } else if (mode === 'bank') {
          tenderRefunds.bank = round2(tenderRefunds.bank + total);
        } else {
          tenderRefunds.cash = round2(tenderRefunds.cash + total);
          cashOut = round2(cashOut + total);
        }
      }
    }

    const openingFloat = Number(shift.openingFloat);
    const expectedCash = round2(openingFloat + cashIn - cashOut);
    const closingCashCount =
      shift.closingCashCount != null ? Number(shift.closingCashCount) : null;
    const varianceCash =
      shift.varianceCash != null
        ? Number(shift.varianceCash)
        : closingCashCount != null
          ? round2(closingCashCount - expectedCash)
          : null;

    return {
      shiftId: shift.id,
      registerId: shift.registerId,
      registerCode: reg?.code ?? '—',
      registerName: reg?.name ?? 'Register',
      status: shift.status,
      openedAt: shift.openedAt.toISOString(),
      closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
      openedByName: opener?.name || opener?.email || null,
      closedByName: closerName,
      openingFloat,
      closingCashCount,
      expectedCash,
      varianceCash,
      notes: shift.notes,
      salesCount,
      salesTotal,
      returnsCount,
      returnsTotal,
      netSales: round2(salesTotal - returnsTotal),
      tenderSales,
      tenderRefunds,
      cashIn,
      cashOut,
      tickets: docs.map((d) => ({
        id: d.id,
        documentNumber: d.documentNumber,
        documentType: d.documentType,
        paymentMode: d.paymentMode,
        total: Number(d.total),
        issueDate: d.issueDate,
      })),
    };
  });
}

export async function previewShiftZReport(shiftId: string): Promise<{
  ok: boolean;
  error?: string;
  report?: PosZReport;
}> {
  try {
    const report = await getShiftZReport(shiftId);
    if (!report) return { ok: false, error: 'Shift not found.' };
    return { ok: true, report };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not load Z-report.') };
  }
}

export async function closePosShift(input: {
  shiftId: string;
  closingCashCount: number;
  notes?: string;
}): Promise<{ ok: boolean; error?: string; report?: PosZReport }> {
  try {
    const user = await requireTenantContext();
    const count = Math.max(0, Number(input.closingCashCount) || 0);

    const preview = await getShiftZReport(input.shiftId);
    if (!preview) return { ok: false, error: 'Shift not found.' };
    if (preview.status !== 'open') return { ok: false, error: 'Shift is already closed.' };

    const expected = preview.expectedCash;
    const variance = round2(count - expected);

    await withTenantContext(user.tenantId, async () => {
      await db()
        .update(posShifts)
        .set({
          status: 'closed',
          closedBy: user.id,
          closedAt: new Date(),
          closingCashCount: count.toFixed(2),
          expectedCash: expected.toFixed(2),
          varianceCash: variance.toFixed(2),
          notes: input.notes?.trim() || preview.notes,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(posShifts.tenantId, user.tenantId),
            eq(posShifts.id, input.shiftId),
            eq(posShifts.status, 'open'),
          ),
        );
    });

    const report = await getShiftZReport(input.shiftId);
    revalidatePath('/pos');
    revalidatePath('/sales/pos');
    revalidatePath('/sales/pos/shifts');
    return { ok: true, report: report ?? undefined };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not close shift.') };
  }
}

export async function listPosShifts(limit = 40): Promise<
  {
    id: string;
    registerCode: string;
    registerName: string;
    status: string;
    openedAt: string;
    closedAt: string | null;
    openingFloat: number;
    closingCashCount: number | null;
    expectedCash: number | null;
    varianceCash: number | null;
  }[]
> {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const rows = await db()
      .select({
        id: posShifts.id,
        status: posShifts.status,
        openedAt: posShifts.openedAt,
        closedAt: posShifts.closedAt,
        openingFloat: posShifts.openingFloat,
        closingCashCount: posShifts.closingCashCount,
        expectedCash: posShifts.expectedCash,
        varianceCash: posShifts.varianceCash,
        registerCode: posRegisters.code,
        registerName: posRegisters.name,
      })
      .from(posShifts)
      .leftJoin(posRegisters, eq(posRegisters.id, posShifts.registerId))
      .where(eq(posShifts.tenantId, user.tenantId))
      .orderBy(desc(posShifts.openedAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      registerCode: r.registerCode ?? '—',
      registerName: r.registerName ?? 'Register',
      status: r.status,
      openedAt: r.openedAt.toISOString(),
      closedAt: r.closedAt ? r.closedAt.toISOString() : null,
      openingFloat: Number(r.openingFloat),
      closingCashCount: r.closingCashCount != null ? Number(r.closingCashCount) : null,
      expectedCash: r.expectedCash != null ? Number(r.expectedCash) : null,
      varianceCash: r.varianceCash != null ? Number(r.varianceCash) : null,
    }));
  });
}

export async function getPosReceiptData(saleId: string) {
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const { businessDocuments, businessDocumentLines, parties, companyProfiles } = await import(
      '@bookone/db'
    );
    const [doc] = await db()
      .select()
      .from(businessDocuments)
      .where(
        and(
          eq(businessDocuments.tenantId, user.tenantId),
          eq(businessDocuments.id, saleId),
          isNull(businessDocuments.voidedAt),
        ),
      )
      .limit(1);
    if (!doc) return null;

    const [party] = await db().select().from(parties).where(eq(parties.id, doc.partyId)).limit(1);
    const lines = await db()
      .select()
      .from(businessDocumentLines)
      .where(
        and(eq(businessDocumentLines.documentId, doc.id), isNull(businessDocumentLines.voidedAt)),
      );

    const [company] = await db()
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.tenantId, user.tenantId))
      .limit(1);

    let register: { name: string; code: string; printMode: string; receiptFooter: string | null } | null =
      null;
    if (doc.registerId) {
      const [reg] = await db()
        .select()
        .from(posRegisters)
        .where(eq(posRegisters.id, doc.registerId))
        .limit(1);
      if (reg) {
        register = {
          name: reg.name,
          code: reg.code,
          printMode: reg.printMode,
          receiptFooter: reg.receiptFooter,
        };
      }
    }

    const { companyTin } = await import('@/lib/print-designs');
    const { companyFromProfile, posTaxInvoiceDetails } = await import('@/lib/print-data');
    const taxInvoice = posTaxInvoiceDetails(doc, companyFromProfile(company ?? null, await companyTin(user.tenantId), 'Store'), party ?? null);

    return { doc, party, lines, company, register, taxInvoice };
  });
}
