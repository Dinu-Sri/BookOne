'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { isPhysicalProduct, supplierRebatePosting } from '@bookone/accounting';
import { requireTenantContext } from '@bookone/auth';
import {
  accounts,
  and,
  businessDocumentLines,
  businessDocuments,
  db,
  eq,
  inventoryCostLayers,
  inArray,
  inventoryProducts,
  isNull,
  gte,
  lte,
  parties,
  sql,
  withTenantContext,
} from '@bookone/db';
import { allocate, childKey, postOperation } from '@bookone/ledger-core';
import { formatDocumentNumber, numberingWindow } from '@/lib/document-number';
import { assertModuleWrite } from '@/lib/module-access';
import { firstFreeNumber, lockNumberSeries } from '@/lib/numbering-lock';
import { userMessageForError } from '@/lib/coreguard-errors';
import { syncFifoMasterCost } from '@/lib/inventory-costing';
import { ledgerLines, resolveAccountByCode } from '@/lib/ledger-lines';
import { oncePerForm } from '@/lib/operation';
import { INVENTORY_SETTINGS_DEFAULTS, loadInventorySettings } from '@/lib/tenant-settings';

const BILL_TYPES = ['purchase', 'vendor_bill', 'import_purchase'];

/** Next number of the purchase return series (PR, monthly), under the same lock as commercial-docs.ts uses for it. */
async function nextCreditNoteNumber(tenantId: string, date: string): Promise<string> {
  const window = numberingWindow('monthly', date);
  await lockNumberSeries(`${tenantId}:purchase_return:${window.from ?? 'all'}`);
  const conditions = [eq(businessDocuments.tenantId, tenantId), inArray(businessDocuments.documentType, ['purchase_return'])];
  if (window.from && window.to) conditions.push(gte(businessDocuments.issueDate, window.from), lte(businessDocuments.issueDate, window.to));
  const [{ total }] = await db().select({ total: sql<number>`count(*)` }).from(businessDocuments).where(and(...conditions));
  return firstFreeNumber(
    Number(total ?? 0) + 1,
    (sequence) => formatDocumentNumber({ prefix: 'PR', postfix: '', pad: 4, reset: 'monthly', date, sequence }),
    async (candidate) =>
      Boolean(
        (
          await db()
            .select({ id: businessDocuments.id })
            .from(businessDocuments)
            .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.documentType, 'purchase_return'), eq(businessDocuments.documentNumber, candidate)))
            .limit(1)
        )[0],
      ),
  );
}

/**
 * A supplier's credit note for a rebate on a bill (golden GC-011 E06). The rebate on goods of the bill still in stock lowers
 * their lot cost (FIFO); the rest is for goods already sold and lowers cost of sales. The bill is settled by the credit note.
 */
export async function recordSupplierRebate(input: {
  billId: string;
  /** Rebate in percent of the goods on the bill, e.g. 5 */
  percent: number;
  date: string;
  supplierCreditNote?: string;
  operationKey: string;
}): Promise<{ ok: boolean; error?: string; amount?: number }> {
  try {
    await assertModuleWrite('purchase');
    const user = await requireTenantContext();
    const rateBp = Math.round(Number(input.percent) * 100);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { ok: false, error: 'Enter the date of the credit note.' };
    const invCfg = await loadInventorySettings(user.tenantId).catch(() => ({ ...INVENTORY_SETTINGS_DEFAULTS }));
    const fifo = invCfg.costingMethod === 'fifo';

    const { amount } = await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: input.operationKey, kind: 'supplier_rebate', request: { ...input, operationKey: undefined } }, async () => {
        // Lock the bill: two rebates at once could take it below nothing.
        await db().execute(sql`SELECT id FROM business_documents WHERE id = ${input.billId}::uuid AND tenant_id = ${user.tenantId}::uuid FOR UPDATE`);
        const [bill] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            documentType: businessDocuments.documentType,
            partyId: businessDocuments.partyId,
            partyName: parties.name,
            transactionId: businessDocuments.transactionId,
            subtotal: businessDocuments.subtotal,
            discountTotal: businessDocuments.discountTotal,
            taxTotal: businessDocuments.taxTotal,
            balanceDue: businessDocuments.balanceDue,
            voidedAt: businessDocuments.voidedAt,
          })
          .from(businessDocuments)
          .leftJoin(parties, eq(parties.id, businessDocuments.partyId))
          .where(and(eq(businessDocuments.id, input.billId), eq(businessDocuments.tenantId, user.tenantId)))
          .limit(1);
        if (!bill || bill.voidedAt || !BILL_TYPES.includes(bill.documentType)) throw new Error('Choose a supplier bill.');
        if (!bill.transactionId) throw new Error('This bill is not posted yet.');

        const rows = await db()
          .select({
            productId: businessDocumentLines.productId,
            quantity: businessDocumentLines.quantity,
            unitPrice: businessDocumentLines.unitPrice,
            lineTotal: businessDocumentLines.lineTotal,
            accountCode: accounts.code,
            productType: inventoryProducts.productType,
            inventoryAccountCode: inventoryProducts.inventoryAccountCode,
            cogsAccountCode: inventoryProducts.cogsAccountCode,
          })
          .from(businessDocumentLines)
          .leftJoin(inventoryProducts, eq(inventoryProducts.id, businessDocumentLines.productId))
          .leftJoin(accounts, eq(accounts.id, businessDocumentLines.accountId))
          .where(and(eq(businessDocumentLines.documentId, bill.id), isNull(businessDocumentLines.voidedAt)));
        if (!rows.length) throw new Error('This bill has no lines.');

        // A header discount lowers every line by the same share.
        const linesSum = rows.reduce((t, r) => t + Number(r.lineTotal), 0);
        const supply = Number(bill.subtotal) - Number(bill.discountTotal);
        const scale = linesSum > 0 && supply > 0 && supply < linesSum ? supply / linesSum : 1;
        const vatRate = supply > 0 ? (Number(bill.taxTotal) / supply) * 100 : 0;

        // What of this bill is still in stock, lot by lot (FIFO only: other methods value stock at the product cost).
        const lots = fifo
          ? await db()
              .select({ id: inventoryCostLayers.id, productId: inventoryCostLayers.productId, qtyRemaining: inventoryCostLayers.qtyRemaining, unitCost: inventoryCostLayers.unitCost })
              .from(inventoryCostLayers)
              .where(
                and(
                  eq(inventoryCostLayers.tenantId, user.tenantId),
                  eq(inventoryCostLayers.sourceId, bill.id),
                  isNull(inventoryCostLayers.voidedAt),
                  sql`${inventoryCostLayers.qtyRemaining}::numeric > 0`,
                ),
              )
              .for('update')
          : [];
        const left = new Map<string, number>();
        for (const lot of lots) left.set(lot.productId, (left.get(lot.productId) ?? 0) + Number(lot.qtyRemaining));

        const lines = rows.map((r) => {
          const stock = Boolean(r.productId) && isPhysicalProduct(r.productType ?? 'service');
          const onHand = stock ? Math.min(Number(r.quantity), left.get(r.productId!) ?? 0) : 0;
          if (stock) left.set(r.productId!, (left.get(r.productId!) ?? 0) - onHand);
          return {
            net: Math.round(Number(r.lineTotal) * scale * 100) / 100,
            unitPrice: Number(r.unitPrice) * scale,
            onHandQty: onHand,
            inventoryAccountCode: stock && fifo ? r.inventoryAccountCode || '5100' : undefined,
            costAccountCode: stock ? r.cogsAccountCode || '5000' : r.accountCode || '6800',
          };
        });
        const memo = `${input.supplierCreditNote || 'Credit note'} supplier rebate on ${bill.documentNumber}`;
        const built = supplierRebatePosting({ rateBp, vatRatePercent: vatRate, lines, memo });
        if (built.gross > Number(bill.balanceDue) + 0.005) {
          throw new Error(`The bill has only ${Number(bill.balanceDue).toFixed(2)} left to pay. Record a rebate on what was paid as a supplier refund.`);
        }

        const documentId = randomUUID();
        const documentNumber = await nextCreditNoteNumber(user.tenantId, input.date);
        const payable = await resolveAccountByCode(user.tenantId, '2100');
        if (!payable) throw new Error('Account 2100 is missing from the chart of accounts.');
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(input.operationKey, 'entry'),
          kind: 'purchase_return',
          source: { kind: 'business_document', id: documentId },
          date: input.date,
          partyId: bill.partyId ?? undefined,
          transaction: {
            accountingType: 'purchase_return',
            direction: 'money_in',
            party: bill.partyName ?? 'Supplier',
            description: memo,
            paymentMethod: 'Credit',
            paymentAccountId: payable.id,
            invoiceRef: input.supplierCreditNote || bill.documentNumber,
            amount: built.gross.toFixed(2),
          },
          memo,
          lines: await ledgerLines(user.tenantId, built.lines),
          audit: { tableName: 'transactions', notes: memo, newValues: { billId: bill.id, rateBp, ...built } },
        });
        // The supplier's credit note: a purchase return without goods, used up at once against the bill.
        await db().insert(businessDocuments).values({
          id: documentId,
          tenantId: user.tenantId,
          userId: user.id,
          partyId: bill.partyId!,
          documentType: 'purchase_return',
          documentNumber,
          issueDate: input.date,
          status: 'paid',
          invoiceKind: built.vat > 0 ? 'tax_invoice' : 'commercial',
          vatRate: (Math.round(vatRate * 100) / 100).toFixed(2),
          subtotal: built.net.toFixed(2),
          taxTotal: built.vat.toFixed(2),
          total: built.gross.toFixed(2),
          paidAmount: built.gross.toFixed(2),
          balanceDue: '0',
          supplierInvoiceNumber: input.supplierCreditNote || null,
          sourceDocumentId: bill.id,
          transactionId: posted.transactionId,
          notes: memo,
          postedAt: new Date(),
        });
        await allocate({
          tenantId: user.tenantId,
          operationKey: childKey(input.operationKey, 'allocation'),
          paymentTransactionId: posted.transactionId,
          invoiceTransactionId: bill.transactionId,
          amount: built.gross.toFixed(2),
        });

        // The lots still in stock now cost less by the rebate per unit of their line.
        const unitByProduct = new Map<string, number>();
        rows.forEach((r, i) => {
          if (r.productId && lines[i]!.inventoryAccountCode && !unitByProduct.has(r.productId)) unitByProduct.set(r.productId, built.unitRebates[i]!);
        });
        for (const lot of lots) {
          const unit = unitByProduct.get(lot.productId);
          if (!unit) continue;
          const next = Math.max(0, Math.round((Number(lot.unitCost) - unit) * 100) / 100);
          await db().update(inventoryCostLayers).set({ unitCost: next.toFixed(2), updatedAt: new Date() }).where(eq(inventoryCostLayers.id, lot.id));
        }
        for (const productId of unitByProduct.keys()) await syncFifoMasterCost(user.tenantId, productId);
        return { ok: true, amount: built.gross };
      }),
    );

    revalidatePath('/purchase/purchases');
    revalidatePath(`/purchase/purchases/${input.billId}`);
    revalidatePath('/journal');
    return { ok: true, amount };
  } catch (error) {
    return { ok: false, error: userMessageForError(error, 'Could not record the rebate.') };
  }
}
