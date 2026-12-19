import 'server-only';
import { cookies } from 'next/headers';
import { getAuthIdentity, getSignInIdentity, twoFactorOverview } from '@bookone/auth';
import { partnershipsFor, type Partnership } from '@/lib/partners';

/** The Partner Hub's signed-in person (docs/PARTNER_PROGRAMME_DESIGN.md 16.2): any BookOne sign-in, no company needed. */
export const HUB_PARTNER_COOKIE = 'bookone_hub_partner';

export type HubUser = { userId: string; email: string; name: string; twoFactor: boolean };

export async function hubUser(): Promise<HubUser | null> {
  const id = await getSignInIdentity();
  if (!id) return null;
  // A session that still owes its second-factor code is not signed in yet.
  if (!(await getAuthIdentity())) return null;
  const overview = await twoFactorOverview(id.authUserId).catch(() => ({ enabled: false }));
  return { userId: id.authUserId, email: id.email, name: id.name, twoFactor: overview.enabled };
}

/** The person's partnerships and the one the Hub has open (cookie, else the first). */
export async function hubContext(): Promise<{ user: HubUser; partnerships: Partnership[]; current: Partnership | null } | null> {
  const user = await hubUser();
  if (!user) return null;
  const partnerships = await partnershipsFor(user.userId);
  const chosen = (await cookies()).get(HUB_PARTNER_COOKIE)?.value;
  const current = partnerships.find((p) => p.partnerId === chosen) ?? partnerships[0] ?? null;
  return { user, partnerships, current };
}
