'use server';

import { revalidatePath } from 'next/cache';
import { writePartnerAudit } from '@/lib/partners';
import { noteWarning, saveLimit, saveWarningEmails, sendTestEmail } from '@/lib/server-status';
import { operatorViewer } from '@/lib/support-viewer';

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** Control Room → Server (super admins only). What is changed is written to the Control Room's audit history. */
async function run(fn: (operator: string) => Promise<{ message: string; audit?: { action: string; summary: string } }>): Promise<Result> {
  try {
    const op = await operatorViewer();
    const { message, audit } = await fn(op.name);
    if (audit) await writePartnerAudit({ actorUserId: op.bookOneUserId, ...audit });
    revalidatePath('/control-room/server');
    return { ok: true, message };
  } catch (error) {
    return { ok: false, error: error instanceof Error && !('severity' in error) ? error.message : 'It could not be saved. Try again.' };
  }
}

const field = (fd: FormData, name: string) => String(fd.get(name) ?? '').trim();
const number = (fd: FormData, name: string) => (/^\d{1,6}(\.\d{1,2})?$/.test(field(fd, name)) ? Number(field(fd, name)) : Number.NaN);

export async function saveServerLimitAction(fd: FormData): Promise<Result> {
  return run(async (by) => {
    const summary = await saveLimit(field(fd, 'id'), { watch: number(fd, 'watch'), act: number(fd, 'act'), lasts: number(fd, 'lasts') }, by);
    return { message: 'Saved. It counts from the next minute.', audit: { action: 'server.limit.saved', summary } };
  });
}

export async function resetServerLimitAction(fd: FormData): Promise<Result> {
  return run(async (by) => ({ message: 'The usual limits are back.', audit: { action: 'server.limit.reset', summary: await saveLimit(field(fd, 'id'), null, by) } }));
}

export async function saveServerEmailsAction(fd: FormData): Promise<Result> {
  return run(async () => {
    const list = await saveWarningEmails(field(fd, 'emails'));
    return { message: 'Saved.', audit: { action: 'server.emails.saved', summary: list.length ? `Server warnings go to ${list.length} addresses` : 'Server warnings go to the BookOne operator' } };
  });
}

export async function testServerEmailAction(): Promise<Result> {
  return run(async () => {
    const to = await sendTestEmail();
    if (!process.env.RESEND_API_KEY?.trim()) throw new Error('No email was sent: this server has no mail provider (RESEND_API_KEY is empty).');
    return { message: `A test email is on its way to ${to.join(', ')}.` };
  });
}

export async function noteWarningAction(fd: FormData): Promise<Result> {
  return run(async (by) => {
    await noteWarning(field(fd, 'id'), field(fd, 'note'), by);
    return { message: 'Saved.' };
  });
}
