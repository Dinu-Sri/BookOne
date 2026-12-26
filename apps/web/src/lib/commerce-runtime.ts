import { tenantAccessState, withTenantContext } from '@bookone/db';
import {
  CommerceError,
  CommerceService,
  PostgresCommerceStore,
  invoiceNotes,
  parseToken,
  rateLimit,
  type CommerceActor,
  type OperatorActor,
  type PostedDocument,
  type PostingPort,
} from '@bookone/commerce';
import { requireTenantContext, type SessionUser } from '@bookone/auth';
import { jobCanWrite } from '@/lib/access';
import { getTenantInfo } from '@/app/actions/workspace';
import { moneyRefundParts, shareAmount, taxableNetOf } from '@bookone/accounting';
import { commerceTaxDecision, type CommerceTaxDecision } from '@/lib/commerce-tax';

function pepper(): string {
  return process.env.AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET ?? 'test-secret-for-ci-only';
}

async function postingPort(): Promise<PostingPort> {
  const { createCommercialDocumentWithUser } = await import('@/app/actions/commercial-docs');
  return {
    handlesStoreTax: true,
    async postSalesInvoice(input) {
      const user = actorUser(input.actor);
      const decision = await taxDecisionFor(input);
      if (decision.kind === 'review') {
        throw new CommerceError({ code: 'VALIDATION', message: decision.reason, httpStatus: 422 });
      }
      const result = await createCommercialDocumentWithUser(
        user,
        {
          documentType: 'sales_invoice',
          partyName: input.order.customer.name,
          issueDate: input.issueDate,
          // WP5: ship-to, delivery, coupons and the customer note print on the invoice.
          notes: invoiceNotes(input.order),
          locationId: input.locationId,
          // The channel's brand (migration 089). Its location is that brand's (G25), so CG-C02 holds.
          brandId: input.actor.brandId ?? null,
          saleChannel: 'local',
          invoiceKind: decision.kind === 'commercial' ? 'commercial' : 'tax_invoice',
          headerDiscount: input.headerDiscount ?? 0,
          freightAmount: input.freightAmount ?? 0,
          paymentAccountCode: input.paymentAccountCode,
          intent: 'post',
          idempotencyKey: input.idempotencyKey.slice(0, 80),
          lines: input.lines.map((line) => ({
            productId: line.productId,
            description: line.description,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            discountAmount: line.discountAmount ?? 0,
            sku: line.sku || undefined,
            departmentId: line.departmentId,
            // A line without a product (a website's taxable delivery fee) names its income account.
            ...(line.productId ? {} : { accountCode: line.accountCode }),
          })),
        },
        // Commerce never sells below zero, whatever the company policy (QA-1126-16).
        { alreadyAuthorized: true, forceBlockNegative: true, mixedVat: decision.kind === 'mixed' },
      );
      if (!result.ok || !result.id) {
        throw new CommerceError({
          code: 'VALIDATION',
          message: result.error ?? 'BookOne could not post this sales invoice.',
          httpStatus: 422,
        });
      }
      return {
        documentId: result.id,
        documentNumber: await lookupDocumentNumber(result.id, result.id),
        settled: Boolean(input.paymentAccountCode),
      } satisfies PostedDocument;
    },
    async postSalesReturn(input) {
      const user = actorUser(input.actor);
      // QA-1126-18: a linked return must name the original invoice's customer.
      const source = await sourceInvoiceParty(input.actor.tenantId, input.sourceDocumentId);
      if (!source) {
        throw new CommerceError({ code: 'VALIDATION', message: 'The original invoice was not found.', httpStatus: 422 });
      }
      const { gatewayRefundAccount } = await import('@/lib/settlements');
      const refundFrom = await withTenantContext(input.actor.tenantId, () => gatewayRefundAccount(input.actor.tenantId, input.sourceDocumentId));
      // Money without goods is an amount, not a quantity of the invoice: it goes to sales returns at exactly what the customer gets.
      const money = input.restock ? null : moneyRefundParts({ amount: input.amount, ...source });
      // It comes off each department of the sale by its share.
      const parts = money ? shareAmount(money.net, source.departments.map((d) => d.amount)) : [];
      const result = await createCommercialDocumentWithUser(
        user,
        {
          documentType: 'sales_return',
          // The gateway pays the customer back and keeps it from the next payout. Without a payout channel the credit stays with the customer.
          ...(refundFrom ? { paymentAccountCode: refundFrom } : {}),
          partyName: source.partyName,
          partyId: source.partyId,
          issueDate: input.issueDate,
          // Back to the shop and brand of the sale: without them a company with several shops could not take the refund.
          locationId: source.locationId,
          brandId: source.brandId,
          sourceDocumentId: input.sourceDocumentId,
          notes: input.restock ? 'Commerce restock refund' : 'Commerce money-only refund',
          intent: 'post',
          idempotencyKey: input.idempotencyKey.slice(0, 80),
          lines: money
            ? source.departments
                .map((d, i) => ({ description: input.lines[0]?.description ?? 'Money-only refund', quantity: 1, unitPrice: parts[i]!, accountCode: '4100', departmentId: d.id }))
                .filter((line) => line.unitPrice > 0)
            : input.lines.map((line) => ({
                productId: line.productId,
                description: line.description,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
              })),
        },
        { alreadyAuthorized: true, ...(money ? { refundVat: money.vat } : {}) },
      );
      if (!result.ok || !result.id) {
        throw new CommerceError({
          code: 'VALIDATION',
          message: result.error ?? 'BookOne could not post this refund.',
          httpStatus: 422,
        });
      }
      return {
        documentId: result.id,
        documentNumber: await lookupDocumentNumber(result.id, result.id),
      };
    },
    async upsertCustomerParty(input) {
      const { and, db, eq, isNull, parties, sql } = await import('@bookone/db');
      const tenantId = input.actor.tenantId;
      // Match an existing customer first (POS customers): id, email, phone.
      const match = await withTenantContext(tenantId, async () => {
        if (input.partyId) {
          const [row] = await db()
            .select({ id: parties.id })
            .from(parties)
            .where(and(eq(parties.tenantId, tenantId), eq(parties.id, input.partyId), isNull(parties.voidedAt)))
            .limit(1);
          if (row) return row.id;
        }
        if (input.email) {
          const [row] = await db()
            .select({ id: parties.id })
            .from(parties)
            .where(and(eq(parties.tenantId, tenantId), sql`lower(${parties.email}) = ${input.email.toLowerCase()}`, isNull(parties.voidedAt)))
            .limit(1);
          if (row) return row.id;
        }
        const digits = (input.phone ?? '').replace(/\D/g, '').slice(-9);
        if (digits.length >= 9) {
          const [row] = await db()
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.tenantId, tenantId),
                sql`(right(regexp_replace(coalesce(${parties.phone}, ''), '[^0-9]', '', 'g'), 9) = ${digits} or right(regexp_replace(coalesce(${parties.phoneMobile}, ''), '[^0-9]', '', 'g'), 9) = ${digits})`,
                isNull(parties.voidedAt),
              ),
            )
            .limit(1);
          if (row) return row.id;
        }
        return null;
      });
      if (match) return { partyId: match, matchedExisting: true };
      const { ensureParty } = await import('@/app/actions/parties');
      const party = await ensureParty(
        {
          name: input.name,
          kind: 'customer',
          email: input.email ?? undefined,
          phone: input.phone ?? undefined,
          address: input.address ?? undefined,
        },
        actorUser(input.actor),
      );
      return { partyId: party.id, matchedExisting: false };
    },
    async partyInvoices(tenantId, partyId) {
      const { and, businessDocuments, db, desc, eq, inArray, isNull, sql } = await import('@bookone/db');
      return withTenantContext(tenantId, async () => {
        const rows = await db()
          .select({
            documentId: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            issueDate: businessDocuments.issueDate,
            total: businessDocuments.total,
            documentType: businessDocuments.documentType,
            status: businessDocuments.status,
          })
          .from(businessDocuments)
          .where(
            and(
              eq(businessDocuments.tenantId, tenantId),
              eq(businessDocuments.partyId, partyId),
              inArray(businessDocuments.documentType, ['sales_invoice', 'pos_sale']),
              isNull(businessDocuments.voidedAt),
              sql`${businessDocuments.status} <> 'draft'`,
            ),
          )
          .orderBy(desc(businessDocuments.issueDate))
          .limit(200);
        return rows.map((r) => ({
          documentId: r.documentId,
          documentNumber: r.documentNumber,
          issueDate: r.issueDate,
          total: Number(r.total).toFixed(2),
          channel: r.documentType === 'pos_sale' ? 'pos' : 'store',
          status: r.status,
        }));
      });
    },
    async invoiceLink(tenantId, documentId) {
      const { and, businessDocuments, db, eq, isNull } = await import('@bookone/db');
      const { publicOrigin } = await import('@/lib/public-origin');
      const doc = await withTenantContext(tenantId, async () => {
        const [row] = await db()
          .select({
            id: businessDocuments.id,
            documentNumber: businessDocuments.documentNumber,
            issueDate: businessDocuments.issueDate,
            total: businessDocuments.total,
            publicToken: businessDocuments.publicToken,
          })
          .from(businessDocuments)
          .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, documentId), isNull(businessDocuments.voidedAt)))
          .limit(1);
        if (!row) return null;
        let token = row.publicToken;
        if (!token) {
          token = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
          await db().update(businessDocuments).set({ publicToken: token, updatedAt: new Date() }).where(eq(businessDocuments.id, row.id));
        }
        return { ...row, token };
      });
      if (!doc) return null;
      const origin = (await publicOrigin().catch(() => process.env.AUTH_URL ?? '')).replace(/\/$/, '');
      return {
        documentNumber: doc.documentNumber,
        issuedAt: doc.issueDate,
        total: Number(doc.total).toFixed(2),
        url: `${origin}/i/${doc.token}`,
      };
    },
  };
}

async function sourceInvoiceParty(
  tenantId: string,
  documentId: string,
): Promise<{ partyId: string; partyName: string; locationId: string | null; brandId: string | null; saleTotal: number; saleTax: number; returnedTotal: number; returnedTax: number; departments: { id: string | null; amount: number }[] } | null> {
  const { and, businessDocumentLines, businessDocuments, db, eq, isNull, parties, sql } = await import('@bookone/db');
  return withTenantContext(tenantId, async () => {
    const [row] = await db()
      .select({ partyId: parties.id, partyName: parties.name, locationId: businessDocuments.locationId, brandId: businessDocuments.brandId, total: businessDocuments.total, tax: businessDocuments.taxTotal })
      .from(businessDocuments)
      .innerJoin(parties, eq(parties.id, businessDocuments.partyId))
      .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.id, documentId)))
      .limit(1);
    if (!row) return null;
    const [back] = await db()
      .select({ total: sql<string>`coalesce(sum(${businessDocuments.total}), 0)`, tax: sql<string>`coalesce(sum(${businessDocuments.taxTotal}), 0)` })
      .from(businessDocuments)
      .where(and(eq(businessDocuments.tenantId, tenantId), eq(businessDocuments.sourceDocumentId, documentId), eq(businessDocuments.documentType, 'sales_return'), isNull(businessDocuments.voidedAt)));
    const { total, tax, ...party } = row;
    const sold = await db()
      .select({ id: businessDocumentLines.departmentId, amount: sql<string>`sum(${businessDocumentLines.lineTotal})` })
      .from(businessDocumentLines)
      .where(and(eq(businessDocumentLines.tenantId, tenantId), eq(businessDocumentLines.documentId, documentId), isNull(businessDocumentLines.voidedAt)))
      .groupBy(businessDocumentLines.departmentId);
    return { ...party, saleTotal: Number(total), saleTax: Number(tax), returnedTotal: Number(back?.total ?? 0), returnedTax: Number(back?.tax ?? 0), departments: sold.length ? sold.map((d) => ({ id: d.id, amount: Number(d.amount) })) : [{ id: null, amount: 1 }] };
  });
}

async function taxDecisionFor(input: Parameters<PostingPort['postSalesInvoice']>[0]): Promise<CommerceTaxDecision> {
  const { and, db, eq, inArray, inventoryProducts, salesSettings } = await import('@bookone/db');
  const productIds = [...new Set(input.lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
  const { settings, exempt } = await withTenantContext(input.actor.tenantId, async () => {
    const [row] = await db()
      .select({ vatRegistered: salesSettings.vatRegistered, vatRatePercent: salesSettings.vatRatePercent })
      .from(salesSettings)
      .where(eq(salesSettings.tenantId, input.actor.tenantId))
      .limit(1);
    const products = productIds.length
      ? await db().select({ id: inventoryProducts.id, taxStatus: inventoryProducts.taxStatus }).from(inventoryProducts).where(and(eq(inventoryProducts.tenantId, input.actor.tenantId), inArray(inventoryProducts.id, productIds)))
      : [];
    return { settings: row ?? null, exempt: new Set(products.filter((p) => p.taxStatus === 'exempt').map((p) => p.id)) };
  });
  const lines = input.lines.map((l) => ({ lineTotal: l.quantity * l.unitPrice - (l.discountAmount ?? 0), taxStatus: l.productId && exempt.has(l.productId) ? 'exempt' : 'standard' }));
  const storeTax =
    Number(input.order.taxAmount ?? 0) +
    (input.order.lines ?? []).reduce((sum, line) => sum + Number(line.taxAmount ?? 0), 0);
  return commerceTaxDecision({
    vatRegistered: settings?.vatRegistered === '1',
    ratePercent: Number(settings?.vatRatePercent ?? 18),
    taxableNet: taxableNetOf(lines, input.headerDiscount ?? 0),
    hasTaxed: lines.some((l) => l.taxStatus !== 'exempt'),
    hasExempt: lines.some((l) => l.taxStatus === 'exempt'),
    storeTax,
    lineCount: input.lines.length,
  });
}

async function lookupDocumentNumber(id: string, fallback: string): Promise<string> {
  try {
    const { businessDocuments, db, eq } = await import('@bookone/db');
    const [row] = await db()
      .select({ documentNumber: businessDocuments.documentNumber })
      .from(businessDocuments)
      .where(eq(businessDocuments.id, id))
      .limit(1);
    return row?.documentNumber || fallback;
  } catch {
    return fallback;
  }
}

function actorUser(actor: CommerceActor): SessionUser {
  return {
    id: actor.userId,
    email: 'commerce@bookone.local',
    name: 'Commerce',
    tenantId: actor.tenantId,
    homeTenantId: actor.tenantId,
    role: 'owner',
    platformRole: 'user',
    jobSlug: 'owner',
    jobId: null,
  };
}

export async function makeCommerceService(): Promise<CommerceService> {
  return new CommerceService(new PostgresCommerceStore(), pepper(), await postingPort());
}

export async function operatorFromSession(): Promise<OperatorActor> {
  const user = await requireTenantContext();
  const tenant = await getTenantInfo();
  return {
    tenantId: user.tenantId,
    userId: user.id,
    canWrite: jobCanWrite(tenant, 'Commerce API'),
  };
}

export async function withCommerceService<T>(tenantId: string, fn: (service: CommerceService) => Promise<T>): Promise<T> {
  return withTenantContext(tenantId, async () => fn(await makeCommerceService()));
}

export const COMMERCE_TOKEN_INVALID_MESSAGE = 'The commerce token is invalid, revoked or expired.';

export async function authenticateCommerceRequest(authorization: string | null): Promise<CommerceActor> {
  const raw = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : authorization?.trim();
  const parsed = raw ? parseToken(raw) : null;
  if (!raw) {
    throw new CommerceError({ code: 'UNAUTHENTICATED', message: 'A commerce bearer token is required.', httpStatus: 401 });
  }
  if (!parsed) {
    // A token was sent but is malformed: say so (QA-1126-13).
    throw new CommerceError({ code: 'UNAUTHENTICATED', message: COMMERCE_TOKEN_INVALID_MESSAGE, httpStatus: 401 });
  }
  const store = new PostgresCommerceStore();
  const credential = await store.getCredentialByPrefix(parsed.prefix);
  if (!credential) {
    throw new CommerceError({ code: 'UNAUTHENTICATED', message: COMMERCE_TOKEN_INVALID_MESSAGE, httpStatus: 401 });
  }
  // The access gate (PARTNER_PROGRAMME_DESIGN.md 6.10): a read-only or suspended company's API is closed.
  const state = await tenantAccessState(credential.tenantId);
  if (state !== 'full') {
    throw new CommerceError({
      code: 'ACCOUNT_BLOCKED',
      message: `This BookOne company is ${state === 'suspended' ? 'suspended' : 'read-only'}, so its Commerce API is closed until it is active again.`,
      httpStatus: 403,
      details: { state },
    });
  }
  return withTenantContext(credential.tenantId, async () => {
    const service = await makeCommerceService();
    const actor = await service.authenticate(authorization);
    const limited = rateLimit(`${actor.tenantId}:${actor.credentialId}`);
    if (!limited.ok) {
      throw new CommerceError({
        code: 'RATE_LIMITED',
        message: 'Too many commerce requests. Retry after the window.',
        httpStatus: 429,
        retryAfter: limited.retryAfter,
      });
    }
    return { ...actor, rateLimitRemaining: limited.remaining };
  });
}
