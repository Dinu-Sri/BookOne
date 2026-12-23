import { EMAIL_COMPANY, renderEmail, type EmailBlock } from './email-template';

/** The words of each BookOne email. Design and legal details: email-template.ts. */
export type ReadyEmail = { subject: string; html: string; text: string };

const ACCOUNT = 'You get this message because this address is used for a BookOne account. Security messages are always sent.';

/**
 * No name in the messages below that reach an address before it is confirmed: whoever fills the sign-up form chooses the
 * name, and could use it to put their own words in an email from us.
 */
export function verifyEmail(url: string): ReadyEmail {
  return {
    subject: 'Confirm your email for BookOne',
    ...renderEmail({
      preview: 'One step left: confirm this address to open your BookOne account.',
      heading: 'Confirm your email address',
      blocks: [
        { type: 'text', text: 'Thank you for choosing BookOne. Confirm that this address is yours and your account is ready.' },
        { type: 'button', label: 'Confirm my email', url },
        { type: 'note', text: 'The link works for 1 hour. If it has ended, sign in and we will send a new one. If you did not create a BookOne account, ignore this message and nothing will happen.' },
      ],
      reason: 'You get this message because someone entered this address when creating a BookOne account.',
    }),
  };
}

export function resetPasswordEmail(url: string): ReadyEmail {
  return {
    subject: 'Reset your BookOne password',
    ...renderEmail({
      preview: 'Choose a new password. The link works for 1 hour.',
      heading: 'Choose a new password',
      blocks: [
        { type: 'text', text: 'We received a request to reset the password of your BookOne account.' },
        { type: 'button', label: 'Choose a new password', url },
        { type: 'note', text: 'The link works for 1 hour. If you did not ask for this, ignore this message and your password stays the same. BookOne never asks for your password by email or phone.' },
      ],
      reason: ACCOUNT,
    }),
  };
}

export function passwordChangedEmail(): ReadyEmail {
  return {
    subject: 'Your BookOne password was changed',
    ...renderEmail({
      preview: 'If this was not you, contact us at once.',
      heading: 'Your password was changed',
      blocks: [
        { type: 'text', text: 'The password of your BookOne account was changed just now, and every device was signed out.' },
        { type: 'text', text: 'If this was you, there is nothing to do.' },
        { type: 'note', text: `If this was not you, reset your password again from the sign-in page and write to ${EMAIL_COMPANY.supportEmail} at once.` },
      ],
      reason: ACCOUNT,
    }),
  };
}

export function welcomeEmail(appUrl: string): ReadyEmail {
  return {
    subject: 'Welcome to BookOne',
    ...renderEmail({
      preview: 'Your account is ready. Here is how to begin.',
      heading: 'Welcome to BookOne',
      blocks: [
        { type: 'text', text: 'Your account is ready. These three steps are a good way to begin:' },
        {
          type: 'steps',
          items: [
            { title: 'Set up your company', text: 'Add its name, address and tax details. They appear on your invoices.' },
            { title: 'Add what you sell and who you trade with', text: 'Enter your products, customers and suppliers.' },
            { title: 'Protect your account', text: 'Turn on two-factor sign-in, so a password alone is not enough to open your books.' },
          ],
        },
        { type: 'button', label: 'Open BookOne', url: appUrl },
        { type: 'text', text: `Questions? The help pages are at ${EMAIL_COMPANY.help.replace('https://', '')}, or write to ${EMAIL_COMPANY.supportEmail}.` },
      ],
      reason: ACCOUNT,
    }),
  };
}

export function expertInviteEmail(input: { link: string; password: string; validLabel: string }): ReadyEmail {
  return {
    subject: 'BookOne: expert review invitation',
    ...renderEmail({
      preview: 'You are invited to review the BookOne golden companies.',
      heading: 'You are invited as an accounting expert',
      blocks: [
        { type: 'text', text: 'BookOne asks you to review its golden companies: worked examples that show how the system books each event.' },
        { type: 'facts', rows: [['Temporary password', input.password], ['Works', `Once, for ${input.validLabel}`]] },
        { type: 'button', label: 'Open the review', url: input.link },
        { type: 'text', text: 'After signing in you set your own password and add your qualifications. Then you approve or do not approve each event, citing the Sri Lankan standard that supports your decision.' },
      ],
      reason: 'You get this message because BookOne invited this address to the expert review.',
    }),
  };
}

/** Old rows of notification_outbox end with this; the design now carries it. */
const OLD_SIGN_OFF = /\n\n— BookOne\nYou get this message because of your BookOne account\. Security messages are always sent\.\s*$/;

/** A queued message: its subject is the heading, a blank line starts a paragraph, and the button leads to the right place. */
export function noticeEmail(input: { subject: string; body: string; template: string; appUrl?: string }): ReadyEmail {
  const paragraphs = input.body.replace(OLD_SIGN_OFF, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const blocks: EmailBlock[] = paragraphs.map((text) => ({ type: 'text', text }));
  const hub = /^(partner_|referral_|reseller_)/.test(input.template);
  const base = input.appUrl?.replace(/\/+$/, '');
  if (base) blocks.push({ type: 'button', label: hub ? 'Open the Partner Hub' : 'Open BookOne', url: hub ? `${base}/hub` : base });
  return {
    subject: input.subject,
    ...renderEmail({ preview: (paragraphs[0] ?? input.subject).slice(0, 140), heading: input.subject, blocks, reason: ACCOUNT }),
  };
}

export function shopOrderEmail(input: {
  shopName: string;
  orderNumber: string;
  total: string;
  currency: string;
  payment: string;
  bankDetails?: string | null;
  trackUrl?: string | null;
}): ReadyEmail {
  const blocks: EmailBlock[] = [
    { type: 'text', text: `We have your order. ${input.shopName} will confirm it soon.` },
    { type: 'facts', rows: [['Order number', input.orderNumber], ['Total', `${input.currency} ${input.total}`], ['Payment', input.payment]] },
  ];
  if (input.bankDetails) blocks.push({ type: 'note', text: `Please pay by bank transfer to:\n${input.bankDetails}\n\nQuote ${input.orderNumber} as the reference.` });
  if (input.trackUrl && /^https?:\/\/[^\s"'<>]+$/i.test(input.trackUrl)) {
    blocks.push({ type: 'button', label: 'Track my order', url: input.trackUrl });
    blocks.push({ type: 'text', text: 'You need your order number and phone number to track it.' });
  }
  return {
    subject: `${input.shopName}: order ${input.orderNumber}`,
    ...renderEmail({ preview: `Order ${input.orderNumber}, ${input.currency} ${input.total}`, heading: 'Thank you for your order', blocks, reason: '', shopName: input.shopName }),
  };
}
