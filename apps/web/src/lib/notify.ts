import 'server-only';
import { platformSql } from '@bookone/db';
import { noticeEmail, sendAuthEmail } from '@bookone/auth';

/**
 * Notifications (docs/PARTNER_PROGRAMME_DESIGN.md 17, migration 102): messages are queued in `notification_outbox` and
 * sent by the web process every minute with retries, so a slow or failing mail provider never blocks a screen. Without a
 * mail provider (RESEND_API_KEY empty: staging and development) a message is marked skipped. In-app notifications for a
 * person are rows in `user_notifications`. Platform tables: no company owns them.
 */
const sqlp = () => platformSql();

const MAX_ATTEMPTS = 6;
const BATCH = 20;
const INTERVAL_MS = 60_000;

const missing = (error: unknown) => error instanceof Error && /notification_outbox|user_notifications/.test(error.message) && /does not exist/.test(error.message);

export type QueuedEmail = {
  to: string;
  template: string;
  subject: string;
  body: string;
  /** The same event is queued once. */
  dedupeKey?: string;
  userId?: string | null;
};

/** Queues an email; returns false when the same event was queued before. Never throws for a missing table. */
export async function queueEmail(message: QueuedEmail): Promise<boolean> {
  try {
    const rows = await sqlp()`
      INSERT INTO notification_outbox (dedupe_key, recipient_email, recipient_user_id, template, subject, body_text)
      VALUES (${message.dedupeKey ?? null}, ${message.to.trim().toLowerCase()}, ${message.userId ?? null}, ${message.template},
              ${message.subject.slice(0, 300)}, ${message.body})
      ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
      RETURNING id`;
    return rows.length > 0;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

/** An in-app notification for one person (shown in the Partner Hub). */
export async function notifyInApp(input: { userId: string; partnerId?: string | null; title: string; body?: string; link?: string }): Promise<void> {
  try {
    await sqlp()`
      INSERT INTO user_notifications (user_id, partner_id, title, body, link)
      VALUES (${input.userId}, ${input.partnerId ?? null}::uuid, ${input.title.slice(0, 200)}, ${input.body?.slice(0, 1000) ?? null}, ${input.link ?? null})`;
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

export type InAppNotification = { id: string; title: string; body: string | null; link: string | null; createdAt: string; read: boolean };

export async function listInApp(userId: string, limit = 20): Promise<InAppNotification[]> {
  try {
    const rows = await sqlp()`
      SELECT id, title, body, link, created_at, read_at FROM user_notifications
       WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}`;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      body: r.body ? String(r.body) : null,
      link: r.link ? String(r.link) : null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      read: Boolean(r.read_at),
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function markInAppRead(userId: string): Promise<void> {
  try {
    await sqlp()`UPDATE user_notifications SET read_at = now() WHERE user_id = ${userId} AND read_at IS NULL`;
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

type Sender = (message: { to: string; subject: string; text: string; html?: string }) => Promise<void>;

/** Sends what is due: claims a batch (SKIP LOCKED, so two processes never send one message twice), sends, records. */
export async function runOutboxOnce(send: Sender = sendAuthEmail): Promise<{ sent: number; failed: number; skipped: number }> {
  const out = { sent: 0, failed: 0, skipped: 0 };
  let claimed;
  try {
    claimed = await sqlp()`
      UPDATE notification_outbox o SET status = 'sending', attempts = o.attempts + 1
       WHERE o.id IN (
         SELECT id FROM notification_outbox WHERE status = 'queued' AND next_attempt_at <= now()
          ORDER BY next_attempt_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.recipient_email, o.template, o.subject, o.body_text, o.attempts`;
  } catch (error) {
    if (missing(error)) return out;
    throw error;
  }
  const provider = Boolean(process.env.RESEND_API_KEY?.trim());
  for (const row of claimed) {
    const id = String(row.id);
    if (!provider) {
      await sqlp()`UPDATE notification_outbox SET status = 'skipped', last_error = 'No mail provider (RESEND_API_KEY is empty).' WHERE id = ${id}::uuid`;
      out.skipped += 1;
      continue;
    }
    try {
      await send({
        to: String(row.recipient_email),
        ...noticeEmail({ subject: String(row.subject), body: String(row.body_text), template: String(row.template), appUrl: process.env.BETTER_AUTH_URL ?? process.env.APP_URL }),
      });
      await sqlp()`UPDATE notification_outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = ${id}::uuid`;
      out.sent += 1;
    } catch (error) {
      const attempts = Number(row.attempts);
      const last = attempts >= MAX_ATTEMPTS;
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      // Backoff: 2, 4, 8, 16, 32 minutes.
      await sqlp()`
        UPDATE notification_outbox
           SET status = ${last ? 'failed' : 'queued'}, last_error = ${message},
               next_attempt_at = now() + make_interval(mins => ${2 ** Math.min(attempts, 5)})
         WHERE id = ${id}::uuid`;
      out.failed += 1;
    }
  }
  // A message left 'sending' by a stopped process goes back to the queue after 10 minutes.
  await sqlp()`
    UPDATE notification_outbox SET status = 'queued', next_attempt_at = now()
     WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes' AND attempts < ${MAX_ATTEMPTS}`;
  return out;
}

/** Started lazily with the billing job; every minute after. */
export function startNotifyBackground() {
  const g = globalThis as { __bookoneNotifyBackground?: NodeJS.Timeout };
  if (g.__bookoneNotifyBackground) return;
  if (process.env.NOTIFY_BACKGROUND === 'off') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  void runOutboxOnce().catch(() => undefined);
  g.__bookoneNotifyBackground = setInterval(() => {
    void runOutboxOnce().catch((error) => console.error('[notify]', error instanceof Error ? error.message : error));
  }, INTERVAL_MS);
  g.__bookoneNotifyBackground.unref?.();
}

export type OutboxRow = { id: string; to: string; subject: string; template: string; status: string; attempts: number; lastError: string | null; createdAt: string };

/** Control Room: the latest messages and their state. */
export async function listOutbox(limit = 200): Promise<OutboxRow[]> {
  try {
    const rows = await sqlp()`
      SELECT id, recipient_email, subject, template, status, attempts, last_error, created_at
        FROM notification_outbox ORDER BY created_at DESC LIMIT ${limit}`;
    return rows.map((r) => ({
      id: String(r.id),
      to: String(r.recipient_email),
      subject: String(r.subject),
      template: String(r.template),
      status: String(r.status),
      attempts: Number(r.attempts),
      lastError: r.last_error ? String(r.last_error) : null,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}
