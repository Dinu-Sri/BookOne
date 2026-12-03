import 'server-only';

import { and, auditLog, companyProfiles, db, eq, isNull, salesSettings, sql } from '@bookone/db';
import { getMyAccess } from '@/lib/access';
import { isOwnedReceiptKey } from '@/lib/storage-key';
import { attachmentRequired } from '@/lib/third-party-rules';

/** Inside the company's context. */
export async function loadThirdPartyRules(tenantId: string) {
  const [settings] = await db().select().from(salesSettings).where(eq(salesSettings.tenantId, tenantId)).limit(1);
  const [profile] = await db()
    .select({ sector: companyProfiles.businessSector })
    .from(companyProfiles)
    .where(and(eq(companyProfiles.tenantId, tenantId), isNull(companyProfiles.voidedAt)))
    .limit(1);
  const setting = settings?.requireThirdPartyAttachment ?? null;
  const sector = profile?.sector ?? null;
  return { allowed: settings?.allowThirdPartyPayments !== '0', setting, sector, attachmentRequired: attachmentRequired(setting, sector), vatRegistered: settings?.vatRegistered === '1' };
}

/** An uploaded file of this company, as the id that the allocation keeps. The key itself goes on the transaction. */
export function attachmentIdOf(tenantId: string, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const id = isOwnedReceiptKey(tenantId, key) ? key.split('/').pop()!.match(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] : undefined;
  if (!id) throw new Error('The proof was not uploaded. Attach the file again.');
  return id;
}

export const isOwnerOrAdmin = async () => ['owner', 'admin'].includes(((await getMyAccess())?.jobSlug ?? '').toLowerCase());

/**
 * Call inside the same transaction, before saving a new setting or business sector. Switching the proof requirement off needs an
 * owner or admin and is logged; switching it on dates it, so that older payments are not reported as missing one (CG-A12).
 */
export async function changeAttachmentRule(input: { tenantId: string; userId: string; next: { setting: string | null; sector: string | null }; confirmed: boolean }): Promise<void> {
  const before = await loadThirdPartyRules(input.tenantId);
  const after = attachmentRequired(input.next.setting, input.next.sector);
  if (before.attachmentRequired === after) return;
  if (!after) {
    if (!(await isOwnerOrAdmin())) throw new AttachmentRuleError('Only an owner or an admin can stop asking for a proof when someone else pays.');
    if (!input.confirmed) throw new AttachmentRuleError('Confirm that payments by others may be saved without a proof.');
  } else {
    await db()
      .insert(salesSettings)
      .values({ tenantId: input.tenantId, thirdPartyAttachmentSince: new Date() })
      .onConflictDoUpdate({ target: salesSettings.tenantId, set: { thirdPartyAttachmentSince: new Date() } });
  }
  await db().insert(auditLog).values({
    tenantId: input.tenantId,
    userId: input.userId,
    action: after ? 'THIRD_PARTY_ATTACHMENT_ON' : 'THIRD_PARTY_ATTACHMENT_OFF',
    tableName: 'sales_settings',
    recordId: input.tenantId,
    oldValues: { setting: before.setting, sector: before.sector },
    newValues: input.next,
    notes: after ? 'A proof is now required when someone else pays.' : 'A proof is no longer required when someone else pays.',
  });
}

export class AttachmentRuleError extends Error {}

export type Payer = { partyId: string; name: string; thirdParty: boolean; reason: string | null; reference: string | null; note: string | null; left: number };

/** Who paid an invoice and has not had back, in cents. Returns, advances applied as documents and undone payments do not count as payers. */
export async function payersOfInvoice(tenantId: string, invoiceId: string): Promise<Payer[]> {
  const rows = (await db().execute(sql`
    WITH live AS (
      SELECT sa.*, COALESCE(pp.merged_into_id, pp.id) AS payer
        FROM settlement_allocations sa
        JOIN business_documents bd ON bd.tenant_id = sa.tenant_id AND bd.transaction_id = sa.invoice_transaction_id
        JOIN parties pp ON pp.id = COALESCE(sa.payer_party_id, sa.debtor_party_id, bd.party_id)
       WHERE sa.tenant_id = ${tenantId}::uuid AND sa.voided_at IS NULL AND sa.reverses_allocation_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM settlement_allocations x WHERE x.reverses_allocation_id = sa.id)
         AND NOT EXISTS (SELECT 1 FROM business_documents o WHERE o.tenant_id = sa.tenant_id AND o.transaction_id = sa.payment_transaction_id)
         AND (bd.id = ${invoiceId}::uuid OR (bd.source_document_id = ${invoiceId}::uuid AND bd.document_type = 'sales_return'))
    ), src AS (SELECT transaction_id FROM business_documents WHERE id = ${invoiceId}::uuid)
    SELECT p.id, p.name,
           bool_or(l.third_party = '1' AND l.invoice_transaction_id = src.transaction_id) AS third,
           (array_agg(l.third_party_reason ORDER BY l.created_at DESC) FILTER (WHERE l.third_party = '1'))[1] AS reason,
           (array_agg(l.third_party_reference ORDER BY l.created_at DESC) FILTER (WHERE l.third_party = '1'))[1] AS reference,
           (array_agg(l.third_party_note ORDER BY l.created_at DESC) FILTER (WHERE l.third_party = '1'))[1] AS note,
           (SUM(CASE WHEN l.invoice_transaction_id = src.transaction_id THEN l.allocated_amount ELSE -l.allocated_amount END) * 100)::bigint::text AS left_cents
      FROM live l CROSS JOIN src JOIN parties p ON p.id = l.payer
     GROUP BY p.id, p.name
    HAVING bool_or(l.invoice_transaction_id = src.transaction_id)
     ORDER BY p.name`)) as unknown as { id: string; name: string; third: boolean; reason: string | null; reference: string | null; note: string | null; left_cents: string }[];
  return rows.map((r) => ({ partyId: r.id, name: r.name, thirdParty: r.third, reason: r.reason, reference: r.reference, note: r.note, left: Math.max(0, Number(r.left_cents)) }));
}
