'use server';

import { sriLankaToday } from '@/lib/sri-lanka-day';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { assertPermission } from '@/lib/access';
import { acknowledgeEmergency, askEmergency, decideEmergency, endEmergency, openAsBookOne } from '@/lib/emergency-access';
import { acceptNewTerms, currentTerms, hubPartner, writePartnerAudit } from '@/lib/partners';
import {
  answerLink,
  applyForSupport,
  chooseSupportPartner,
  inviteCompany,
  keepSupportPartner,
  leaveLink,
  saveSupportProfile,
  supportErrorText,
  withdrawLink,
} from '@/lib/support-links';
import {
  escalateTicket,
  handBackTicket,
  raiseTicket,
  rateTicket,
  removeHoliday,
  reopenTicket,
  replyTicket,
  requestTicketAccess,
  resolveTicket,
  saveHoliday,
  saveSupportSettings,
  type Upload,
} from '@/lib/support-tickets';
import { companyViewer, operatorViewer, partnerViewer, viewerFor } from '@/lib/support-viewer';

/**
 * Support writes (docs/PARTNER_PROGRAMME_DESIGN.md sections 8.6 and 10; migration 107, guard G27 part 2). Each action
 * finds out which side the signed-in person is on; the libraries limit it to what that side may see, and the database
 * keeps the rules.
 */
type Result = { ok: true; message?: string; id?: string; redirect?: string } | { ok: false; error: string };

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();

async function run(fn: () => Promise<Omit<Extract<Result, { ok: true }>, 'ok'>>): Promise<Result> {
  try {
    const out = await fn();
    for (const p of ['/help', '/company/support-partner', '/control-room/support']) revalidatePath(p, 'layout');
    revalidatePath('/hub', 'layout');
    return { ok: true, ...out };
  } catch (error) {
    return { ok: false, error: supportErrorText(error) };
  }
}

async function uploads(fd: FormData): Promise<Upload[]> {
  const files = fd.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 5) throw new Error('Add at most 5 files at a time.');
  // Refused by size before it is read into memory.
  for (const f of files) if (f.size > 12 * 1024 * 1024) throw new Error(`${f.name}: the file must be smaller than 12 MB.`);
  return Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) })));
}

// ---------- Tickets ----------

export async function raiseTicketAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await viewerFor(field(fd, 'side'));
    const id = await raiseTicket(v, {
      tenantId: field(fd, 'tenantId'),
      category: field(fd, 'category'),
      priority: field(fd, 'priority'),
      subject: field(fd, 'subject'),
      description: field(fd, 'description'),
      recordingUrl: field(fd, 'recordingUrl'),
      page: field(fd, 'page'),
      browser: (await headers()).get('user-agent') ?? '',
      appVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? '',
      files: await uploads(fd),
    });
    return { id, message: 'Ticket sent. You get an email when it is answered.' };
  });
}

export async function ticketAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await viewerFor(field(fd, 'side'));
    const id = field(fd, 'ticketId');
    const body = field(fd, 'body');
    switch (field(fd, 'op')) {
      case 'reply': {
        const wait = field(fd, 'waitFor');
        await replyTicket(id, v, { body, internal: field(fd, 'internal') === 'yes', waitFor: wait === 'customer' || wait === 'partner' ? wait : null, files: await uploads(fd) });
        return { message: 'Sent.' };
      }
      case 'resolve':
        await resolveTicket(id, v, body);
        return { message: v.kind === 'company' ? 'Closed. Thank you.' : 'Resolved. The company is told.' };
      case 'reopen':
        await reopenTicket(id, v, body);
        return { message: 'Open again.' };
      case 'escalate':
        await escalateTicket(id, v, body);
        return { message: 'BookOne has it now.' };
      case 'handback':
        await handBackTicket(id, v, body);
        return { message: 'Back with the partner.' };
      case 'rate':
        await rateTicket(id, v, Number(field(fd, 'score')), body);
        return { message: 'Thank you for rating.' };
      case 'access': {
        const days = Number(field(fd, 'days'));
        if (!Number.isInteger(days) || days < 1) throw new Error('Choose how long.');
        await requestTicketAccess(id, v, { roleId: field(fd, 'roleId'), days, note: body });
        return { message: 'Asked. The company’s owners and admins decide.' };
      }
      default:
        throw new Error('Choose what to do.');
    }
  });
}

// ---------- The company's support partner ----------

/** An owner or admin of the company, or of the partnership (the Hub's). */
async function linkSide(fd: FormData): Promise<{ by: string; tenantId?: string; partnerId?: string }> {
  if (field(fd, 'side') === 'partner') {
    const v = await partnerViewer();
    if (!['owner', 'admin'].includes(v.hubRole)) throw new Error('Only the partnership’s owners and admins decide which companies it supports.');
    return { by: v.userId, partnerId: v.partnerId };
  }
  const v = await companyViewer();
  await assertPermission('team.people.write', 'write');
  return { by: v.userId, tenantId: v.tenantId };
}

export async function chooseSupportPartnerAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const s = await linkSide(fd);
    if (!s.tenantId) throw new Error('A company chooses its support partner.');
    await chooseSupportPartner({ tenantId: s.tenantId, userId: s.by, partnerId: field(fd, 'partnerId'), note: field(fd, 'note') });
    return { message: 'Asked. The partner accepts or declines.' };
  });
}

export async function inviteCompanyAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const s = await linkSide(fd);
    if (!s.partnerId) throw new Error('A support partner invites companies.');
    await inviteCompany({ partnerId: s.partnerId, userId: s.by, email: field(fd, 'email'), note: field(fd, 'note') });
    return { message: 'If that person owns or runs a BookOne company, it has your invitation now.' };
  });
}

export async function answerLinkAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const status = await answerLink({ ...(await linkSide(fd)), linkId: field(fd, 'linkId'), accept: field(fd, 'accept') === 'yes' });
    return {
      message:
        status === 'active' ? 'Accepted. Tickets go to the support partner from now on.' : status === 'scheduled' ? 'Accepted. It starts at the next billing period.' : 'Declined.',
    };
  });
}

export async function withdrawLinkAction(fd: FormData): Promise<Result> {
  return run(async () => {
    await withdrawLink({ ...(await linkSide(fd)), linkId: field(fd, 'linkId') });
    return { message: 'Withdrawn.' };
  });
}

export async function leaveLinkAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const day = await leaveLink({ ...(await linkSide(fd)), linkId: field(fd, 'linkId'), reason: field(fd, 'reason') });
    const today = sriLankaToday();
    return { message: day > today ? `It ends on ${day}, with the billing period.` : 'Ended.' };
  });
}

export async function keepSupportPartnerAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const s = await linkSide(fd);
    if (!s.tenantId) throw new Error('A company decides this.');
    await keepSupportPartner(s.tenantId, s.by);
    return { message: 'Your support partner stays.' };
  });
}

// ---------- The partner's support role (Partner Hub → Profile → Support) ----------

export async function applyForSupportAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const s = await linkSide(fd);
    if (!s.partnerId) throw new Error('Open this in the Partner Hub.');
    const terms = await currentTerms('support');
    if (!terms || field(fd, 'termsId') !== terms.id) throw new Error('Read and accept the support terms first.');
    await saveSupportProfile(s.partnerId, s.by, profileOf(fd));
    const p = await hubPartner(s.partnerId, s.by);
    if (!p?.acceptances.some((a) => a.termsId === terms.id)) {
      const h = await headers();
      await acceptNewTerms(s.partnerId, s.by, terms.id, { ip: (h.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || null, userAgent: h.get('user-agent') });
    }
    await applyForSupport(s.partnerId);
    return { message: 'Sent. BookOne reviews it.' };
  });
}

export async function saveSupportProfileAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const s = await linkSide(fd);
    if (!s.partnerId) throw new Error('Open this in the Partner Hub.');
    await saveSupportProfile(s.partnerId, s.by, profileOf(fd));
    return { message: 'Saved. Companies see it when they choose a support partner.' };
  });
}

const profileOf = (fd: FormData) => ({
  summary: field(fd, 'summary'),
  languages: fd.getAll('languages').map(String),
  industries: field(fd, 'industries').split(',').map((x) => x.trim().slice(0, 60)).filter(Boolean),
  listed: field(fd, 'listed') !== 'no',
});

// ---------- Control Room → Support ----------

type Operator = Awaited<ReturnType<typeof operatorViewer>>;

async function operatorRun(action: string, fn: (op: Operator) => Promise<{ summary: string; message: string; redirect?: string }>): Promise<Result> {
  return run(async () => {
    const op = await operatorViewer();
    const out = await fn(op);
    await writePartnerAudit({ actorUserId: op.bookOneUserId, action: `support.${action}`, summary: out.summary });
    return { message: out.message, redirect: out.redirect };
  });
}

export async function saveSupportSettingsAction(fd: FormData): Promise<Result> {
  return operatorRun('settings', async (op) => {
    const hours = (name: string) => Math.round(Number(field(fd, name)) * 60);
    const targets = Object.fromEntries(['urgent', 'high', 'normal', 'low'].map((p) => [p, { first: hours(`${p}First`), fix: hours(`${p}Fix`) }]));
    if (Object.values(targets).some((t) => !(t.first > 0) || !(t.fix > 0))) throw new Error('Enter each time in working hours.');
    const days = (name: string) => {
      const n = Number(field(fd, name));
      if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error('Enter days from 1 to 60.');
      return n;
    };
    await saveSupportSettings(
      {
        dayStart: field(fd, 'dayStart'),
        dayEnd: field(fd, 'dayEnd'),
        workdays: fd.getAll('workdays').map(Number).sort(),
        targets,
        closeDays: days('closeDays'),
        reopenDays: days('reopenDays'),
        proposalDays: days('proposalDays'),
      },
      op.userId,
    );
    return { summary: `Support hours ${field(fd, 'dayStart')} to ${field(fd, 'dayEnd')}; times ${JSON.stringify(targets)}`, message: 'Saved. New tickets use these hours and times.' };
  });
}

export async function saveHolidayAction(fd: FormData): Promise<Result> {
  return operatorRun('holiday', async (op) => {
    await saveHoliday(field(fd, 'day'), field(fd, 'name'), op.userId);
    return { summary: `Holiday ${field(fd, 'day')}: ${field(fd, 'name')}`, message: 'Holiday saved.' };
  });
}

export async function removeHolidayAction(fd: FormData): Promise<Result> {
  return operatorRun('holiday_remove', async () => {
    await removeHoliday(field(fd, 'day'));
    return { summary: `Holiday removed: ${field(fd, 'day')}`, message: 'Holiday removed.' };
  });
}

export async function askEmergencyAction(fd: FormData): Promise<Result> {
  return operatorRun('emergency_ask', async (op) => {
    const hours = Number(field(fd, 'hours'));
    await askEmergency({
      tenantId: field(fd, 'tenantId'),
      by: op.userId,
      reason: field(fd, 'reason'),
      callerName: field(fd, 'callerName'),
      callerPhone: field(fd, 'callerPhone'),
      verifiedHow: field(fd, 'verifiedHow'),
      hours,
    });
    return { summary: `Asked for emergency access for ${hours} hours: ${field(fd, 'reason')}`, message: 'Asked. A second operator approves it.' };
  });
}

export async function decideEmergencyAction(fd: FormData): Promise<Result> {
  const decision = field(fd, 'decision');
  if (decision !== 'approve' && decision !== 'decline' && decision !== 'cancel') return { ok: false, error: 'Choose a decision.' };
  return operatorRun(`emergency_${decision}`, async (op) => {
    await decideEmergency(field(fd, 'requestId'), op.userId, decision, field(fd, 'note'));
    return {
      summary: `Emergency access ${field(fd, 'requestId')}: ${decision}`,
      message: decision === 'approve' ? 'Approved. The company’s owners and admins are told now.' : decision === 'decline' ? 'Declined.' : 'Cancelled.',
    };
  });
}

/** Opens the books of a live grant: an emergency request, or access the company approved from a ticket. */
export async function openAsBookOneAction(fd: FormData): Promise<Result> {
  return operatorRun('open_books', async (op) => {
    await openAsBookOne(field(fd, 'grantId'), op.bookOneUserId);
    return { summary: `Opened a customer's books under grant ${field(fd, 'grantId')}`, message: 'Opening the books…', redirect: '/' };
  });
}

export async function endEmergencyAction(fd: FormData): Promise<Result> {
  return operatorRun('emergency_end', async (op) => {
    await endEmergency(field(fd, 'requestId'), op.userId);
    return { summary: `Ended emergency access ${field(fd, 'requestId')}`, message: 'Ended.' };
  });
}

/** An owner or admin has seen that BookOne opened the books in an emergency. */
export async function acknowledgeEmergencyAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const v = await companyViewer();
    await acknowledgeEmergency(v.tenantId, v.userId, field(fd, 'requestId'));
    return { message: 'Noted. It stays in Company → Access.' };
  });
}
