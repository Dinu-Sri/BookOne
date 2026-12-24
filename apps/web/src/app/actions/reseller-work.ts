'use server';

import { revalidatePath } from 'next/cache';
import { getSeatUsage } from '@/app/actions/team';
import { publicOrigin } from '@/lib/public-origin';
import {
  addClientCompany,
  addClientWebsite,
  answerPerson,
  askForPerson,
  createClientCompany,
  endAddOn,
  letResellerManage,
  resendOwnerInvitation,
  setPackage,
  withdrawPerson,
} from '@/lib/reseller-work';
import { resellerErrorText } from '@/lib/resellers';
import { companyViewer, partnerViewer } from '@/lib/support-viewer';

/**
 * The reseller's daily work (docs/PARTNER_PROGRAMME_DESIGN.md 11.10; migration 114, guards G26 part 6 and G27). An owner or
 * admin of the reseller acts from the Partner Hub; an owner or admin of the company answers. The database checks both again.
 */
type Result = { ok: true; message?: string } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();
const list = (fd: FormData, name: string) => field(fd, name).split(',').filter(Boolean);
function idOf(fd: FormData, name: string): string {
  const id = field(fd, name);
  if (!UUID.test(id)) throw new Error('That was not found. Open the page again.');
  return id;
}

async function run(fn: () => Promise<string>): Promise<Result> {
  try {
    const message = await fn();
    for (const p of ['/company', '/hub']) revalidatePath(p, 'layout');
    return { ok: true, message };
  } catch (error) {
    return { ok: false, error: resellerErrorText(error) };
  }
}

async function reseller(): Promise<{ partnerId: string; userId: string }> {
  const v = await partnerViewer();
  if (!['owner', 'admin'].includes(v.hubRole)) throw new Error('Only the partnership’s owners and admins manage clients.');
  return { partnerId: v.partnerId, userId: v.userId };
}

async function company(): Promise<{ tenantId: string; userId: string }> {
  const v = await companyViewer();
  if (!v.manager) throw new Error('Only an owner or admin of the company decides this.');
  return { tenantId: v.tenantId, userId: v.userId };
}

export async function createClientCompanyAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await createClientCompany({ ...(await reseller()), name: field(fd, 'name'), email: field(fd, 'email'), note: field(fd, 'note'), modules: list(fd, 'modules'), origin: await publicOrigin() });
    return 'Created. The owner has your invitation by email.';
  });
}

export async function resendOwnerInvitationAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await resendOwnerInvitation({ ...(await reseller()), linkId: idOf(fd, 'linkId'), origin: await publicOrigin() });
    return 'Sent again. The link in the earlier email no longer works.';
  });
}

export async function setPackageAction(fd: FormData): Promise<Result> {
  return run(async () => ((await setPackage({ ...(await reseller()), tenantId: idOf(fd, 'tenantId'), modules: list(fd, 'modules') })) ? 'Saved. The company is told.' : 'Nothing changed.'));
}

export async function addClientCompanyAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await addClientCompany({ ...(await reseller()), tenantId: idOf(fd, 'tenantId'), name: field(fd, 'name') });
    return 'Added. Set its package under Package.';
  });
}

export async function addClientWebsiteAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await addClientWebsite({ ...(await reseller()), tenantId: idOf(fd, 'tenantId') });
    return 'Added. The company makes the website in E-commerce.';
  });
}

export async function endAddOnAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await endAddOn({ ...(await reseller()), itemId: idOf(fd, 'itemId') });
    return 'Removed.';
  });
}

export async function askForPersonAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await askForPerson({ ...(await reseller()), tenantId: idOf(fd, 'tenantId'), email: field(fd, 'email'), roleId: idOf(fd, 'roleId') });
    return 'Asked. The person is invited once the company approves.';
  });
}

export async function withdrawPersonAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await withdrawPerson({ ...(await reseller()), inviteId: idOf(fd, 'inviteId') });
    return 'Withdrawn.';
  });
}

export async function answerPersonAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const who = await company();
    const approve = field(fd, 'answer') === 'approve';
    if (approve) {
      const seats = await getSeatUsage();
      if (seats.used >= seats.cap) throw new Error(`This company can have up to ${seats.cap} people. Switch someone off first.`);
    }
    await answerPerson({ ...who, inviteId: idOf(fd, 'inviteId'), approve, origin: await publicOrigin() });
    return approve ? 'Approved. The person has the invitation by email.' : 'Declined.';
  });
}

export async function letResellerManageAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await letResellerManage({ ...(await company()), linkId: idOf(fd, 'linkId') });
    return 'Done. Your reseller can set up your package now.';
  });
}
