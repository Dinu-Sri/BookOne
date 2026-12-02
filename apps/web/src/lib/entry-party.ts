import 'server-only';

import { accounts, and, db, eq, inArray, isNull, parties, sql } from '@bookone/db';
import type { SessionUser } from '@bookone/auth';
import { PARTY_CONTROL_ROLES, ValidationError } from '@bookone/ledger-core';
import { ensureParty } from '@/app/actions/parties';
import { COREGUARD_USER_MESSAGES } from '@/lib/coreguard-error-map';

/**
 * The customer, supplier or staff member of an entry that only has a typed name, when one of its accounts must name one
 * (guard G10). An unknown customer or supplier is added, as invoices and bills do. An unknown staff member is not.
 */
export async function partyForEntry(
  tenantId: string, name: string, accountIds: string[],
  /** Incorporation: copies the person into the new company, where nobody can have added them yet. */
  into?: { actor: SessionUser },
): Promise<string | undefined> {
  const roles = (
    await db()
      .selectDistinct({ role: accounts.controlRole })
      .from(accounts)
      .where(and(eq(accounts.tenantId, tenantId), inArray(accounts.id, accountIds), inArray(accounts.controlRole, PARTY_CONTROL_ROLES)))
  ).map((r) => r.role);
  if (!roles.length) return undefined;
  const typed = name.trim();
  if (!typed) throw new ValidationError(COREGUARD_USER_MESSAGES.G10!);
  if (roles.every((r) => r === 'staff_advance')) {
    const [person] = await db()
      .select({ id: parties.id })
      .from(parties)
      .where(and(eq(parties.tenantId, tenantId), isNull(parties.voidedAt), sql`lower(${typed}) IN (lower(${parties.name}), lower(${parties.displayName}))`))
      .limit(1);
    if (person) return person.id;
    if (!into) throw new ValidationError(COREGUARD_USER_MESSAGES.G10!);
    const [copied] = await db().insert(parties).values({ tenantId, name: typed, kind: 'staff', partyType: 'individual' }).returning({ id: parties.id });
    return copied!.id;
  }
  const isCustomer = roles.some((r) => r === 'ar' || r === 'customer_advance');
  const isVendor = roles.some((r) => r === 'ap' || r === 'supplier_advance');
  return (await ensureParty({ name: typed, isCustomer, isVendor }, into?.actor)).id;
}
