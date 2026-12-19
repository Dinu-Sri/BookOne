'use server';

import { cookies, headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import {
  acceptNewTerms,
  addPartnerDocument,
  addPartnerMember,
  addPayoutAccount,
  applyAsPartner,
  partnerErrorText,
  partnershipsFor,
  removePartnerMember,
  resubmitApplication,
  updatePartnerContact,
} from '@/lib/partners';
import { markInAppRead } from '@/lib/notify';
import { HUB_PARTNER_COOKIE, hubUser } from '@/lib/partner-hub-session';

/**
 * Partner Hub writes (docs/PARTNER_PROGRAMME_DESIGN.md 7, 16.2). Every action checks the signed-in person; the registry
 * module checks their Hub role in the partner, and the database checks the rules.
 */
type Result = { ok: true; id?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

async function requestMeta() {
  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || h.get('x-real-ip') || null;
  return { ip, userAgent: h.get('user-agent') };
}

async function run(fn: (user: { userId: string; email: string; twoFactor: boolean }) => Promise<string | void>, needTwoFactor = true): Promise<Result> {
  try {
    const user = await hubUser();
    if (!user) return { ok: false, error: 'Sign in again.' };
    if (needTwoFactor && !user.twoFactor) return { ok: false, error: 'Turn on two-factor sign-in first (Partner Hub → Security).' };
    const id = await fn(user);
    revalidatePath('/hub', 'layout');
    return { ok: true, id: id ?? undefined };
  } catch (error) {
    return { ok: false, error: partnerErrorText(error) };
  }
}

/** Apply: open to any signed-in person; two-factor is needed before a role goes live, not to apply. */
export async function applyPartnerAction(fd: FormData): Promise<Result> {
  return run(async (user) => {
    const kind = field(fd, 'kind') === 'business' ? 'business' : 'individual';
    const id = await applyAsPartner(
      {
        kind,
        legalName: field(fd, 'legalName'),
        tradingName: field(fd, 'tradingName'),
        idNumber: field(fd, 'idNumber'),
        tin: field(fd, 'tin'),
        vatNumber: field(fd, 'vatNumber'),
        email: field(fd, 'email'),
        phone: field(fd, 'phone'),
        address: field(fd, 'address'),
        district: field(fd, 'district'),
        acceptAgreement: field(fd, 'acceptAgreement'),
        acceptReferral: field(fd, 'acceptReferral'),
      },
      user,
      await requestMeta(),
    );
    (await cookies()).set(HUB_PARTNER_COOKIE, id, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' });
    return id;
  }, false);
}

export async function switchPartnerAction(partnerId: string): Promise<Result> {
  return run(async (user) => {
    const mine = await partnershipsFor(user.userId);
    if (!mine.some((p) => p.partnerId === partnerId)) throw new Error('You are not a member of that partner.');
    (await cookies()).set(HUB_PARTNER_COOKIE, partnerId, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' });
  }, false);
}

export async function resubmitApplicationAction(partnerId: string): Promise<Result> {
  return run((user) => resubmitApplication(partnerId, user.userId));
}

export async function savePartnerContactAction(fd: FormData): Promise<Result> {
  return run((user) =>
    updatePartnerContact(field(fd, 'partnerId'), user.userId, {
      tradingName: field(fd, 'tradingName'),
      email: field(fd, 'email'),
      phone: field(fd, 'phone'),
      address: field(fd, 'address'),
      district: field(fd, 'district'),
      tin: field(fd, 'tin'),
      vatNumber: field(fd, 'vatNumber'),
    }),
  );
}

export async function uploadPartnerDocumentAction(fd: FormData): Promise<Result> {
  return run(async (user) => {
    const file = fd.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a file.');
    return addPartnerDocument(field(fd, 'partnerId'), user.userId, {
      kind: field(fd, 'kind'),
      fileName: file.name,
      contentType: file.type,
      bytes: Buffer.from(await file.arrayBuffer()),
      expiresOn: field(fd, 'expiresOn') || null,
    });
  });
}

export async function addPayoutAccountAction(fd: FormData): Promise<Result> {
  return run((user) =>
    addPayoutAccount(field(fd, 'partnerId'), user.userId, {
      bankName: field(fd, 'bankName'),
      branch: field(fd, 'branch'),
      accountName: field(fd, 'accountName'),
      accountNo: field(fd, 'accountNo'),
      proofDocumentId: field(fd, 'proofDocumentId'),
    }),
  );
}

export async function addPartnerMemberAction(fd: FormData): Promise<Result> {
  return run((user) => addPartnerMember(field(fd, 'partnerId'), user.userId, { email: field(fd, 'email'), hubRole: field(fd, 'hubRole') }));
}

export async function removePartnerMemberAction(partnerId: string, memberId: string): Promise<Result> {
  return run((user) => removePartnerMember(partnerId, user.userId, memberId));
}

export async function acceptTermsAction(partnerId: string, termsId: string): Promise<Result> {
  return run(async (user) => acceptNewTerms(partnerId, user.userId, termsId, await requestMeta()));
}

export async function markNotificationsReadAction(): Promise<Result> {
  return run((user) => markInAppRead(user.userId), false);
}
