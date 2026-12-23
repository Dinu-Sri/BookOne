import 'server-only';

import { Resend } from 'resend';
import { EMAIL_COMPANY } from './email-template';

interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** false: no reply address, for a message a shop sends to its own customer. */
  replyToBookOne?: boolean;
}

function getResend(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  return new Resend(apiKey);
}

/** Throws when the mail provider refuses the message, so a queued one is tried again. */
export async function sendAuthEmail(message: EmailMessage): Promise<void> {
  const resend = getResend();
  const from = process.env.EMAIL_FROM ?? 'BookOne <noreply@bookone.clossyan.com>';

  if (!resend) {
    // Staging/dev: no outbound email. Callers must not require delivery.
    console.warn(
      `[email] RESEND_API_KEY empty — skipped email to ${message.to}: ${message.subject}`,
    );
    return;
  }

  // The provider reports a refusal in the answer; it does not throw.
  const { error } = await resend.emails.send({
    from,
    ...(message.replyToBookOne === false ? {} : { replyTo: EMAIL_COMPANY.supportEmail }),
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
  });
  if (error) throw new Error(`The email was refused: ${error.message}`);
}
