/**
 * The one design for every email BookOne sends. Tables and inline styles on purpose: Outlook and Gmail ignore most else.
 * Everything a caller passes is plain text and is escaped here, so a customer's name or a ticket cannot add a link.
 */

/** Who sends the message. Shown in the footer of every BookOne email. */
export const EMAIL_COMPANY = {
  product: 'BookOne',
  legalName: 'Clossyan Technologies (Pvt) Ltd',
  address: '78/A2, Pattiyagama, Madampe, Sri Lanka',
  /** Company registration number; left out of the footer while empty. */
  registration: 'Company Registration No. PV 00272084',
  website: 'https://bookone.lk',
  terms: 'https://bookone.lk/terms/',
  privacy: 'https://bookone.lk/privacy/',
  help: 'https://docs.bookone.lk',
  supportEmail: 'info@clossyan.com',
  logo: 'https://bookone.lk/email/logo.png',
} as const;

export type EmailBlock =
  | { type: 'text'; text: string }
  | { type: 'facts'; rows: Array<[label: string, value: string]> }
  | { type: 'button'; label: string; url: string }
  | { type: 'note'; text: string }
  | { type: 'steps'; items: Array<{ title: string; text: string }> };

export type EmailContent = {
  /** The line an inbox shows after the subject. */
  preview: string;
  heading: string;
  blocks: EmailBlock[];
  /** Why this person got the message. */
  reason: string;
  /** Set for a message a shop sends to its own customer: the shop's name takes the place of BookOne's logo. */
  shopName?: string;
};

const INK = '#0b1f38';
const MUTED = '#51627a';
const BLUE = '#0f5fae';
const LINE = '#dfe6ee';
const FONT = "'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif";

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lines = (value: string) => escapeHtml(value).replace(/\r?\n/g, '<br>');

/** Only web addresses can be a button. */
function webAddress(url: string): string {
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(url)) throw new Error('An email button needs a web address.');
  return url;
}

function blockHtml(block: EmailBlock): string {
  switch (block.type) {
    case 'text':
      return `<p style="margin:0 0 18px;font-size:16px;line-height:25px;color:${INK}">${lines(block.text)}</p>`;
    case 'note':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="padding:14px 16px;background:#f3f7fb;border-radius:8px;font-size:14px;line-height:22px;color:${MUTED}">${lines(block.text)}</td></tr></table>`;
    case 'facts':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border-top:1px solid ${LINE}">${block.rows
        .map(
          ([label, value]) =>
            `<tr><td valign="top" width="38%" style="padding:11px 12px 11px 0;border-bottom:1px solid ${LINE};font-size:14px;line-height:21px;color:${MUTED}">${lines(label)}</td><td valign="top" style="padding:11px 0;border-bottom:1px solid ${LINE};font-size:15px;line-height:21px;color:${INK};font-weight:600;word-break:break-word">${lines(value)}</td></tr>`,
        )
        .join('')}</table>`;
    case 'steps':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px">${block.items
        .map(
          (item, i) =>
            `<tr><td valign="top" width="42" style="padding:0 0 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="28" height="28" align="center" valign="middle" bgcolor="#e6f0fa" style="border-radius:14px;font-size:14px;font-weight:700;color:${BLUE}">${i + 1}</td></tr></table></td><td valign="top" style="padding:3px 0 16px;font-size:15px;line-height:23px;color:${MUTED}"><strong style="color:${INK}">${lines(item.title)}</strong><br>${lines(item.text)}</td></tr>`,
        )
        .join('')}</table>`;
    case 'button': {
      const url = escapeHtml(webAddress(block.url));
      return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td bgcolor="${BLUE}" style="border-radius:8px"><a href="${url}" target="_blank" style="display:inline-block;padding:14px 28px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${lines(block.label)}</a></td></tr></table>
<p style="margin:0 0 20px;font-size:13px;line-height:20px;color:${MUTED}">If the button does not work, copy this address into your browser:<br><a href="${url}" target="_blank" style="color:${BLUE};word-break:break-all">${url}</a></p>`;
    }
  }
}

function blockText(block: EmailBlock): string {
  switch (block.type) {
    case 'text':
    case 'note':
      return block.text;
    case 'facts':
      return block.rows.map(([label, value]) => `${label}: ${value}`).join('\n');
    case 'steps':
      return block.items.map((item, i) => `${i + 1}. ${item.title}: ${item.text}`).join('\n');
    case 'button':
      return `${block.label}:\n${webAddress(block.url)}`;
  }
}

/** The email as HTML and as plain text, with the same words and the same legal details in both. */
export function renderEmail(content: EmailContent): { html: string; text: string } {
  const c = EMAIL_COMPANY;
  const company = [c.legalName, c.registration, c.address].filter(Boolean).join(', ');
  const link = (url: string, label: string) => `<a href="${url}" target="_blank" style="color:${BLUE};text-decoration:underline">${label}</a>`;
  const head = content.shopName
    ? `<span style="font-size:22px;line-height:30px;font-weight:700;color:${INK}">${escapeHtml(content.shopName)}</span>`
    : `<a href="${c.website}" target="_blank" style="text-decoration:none;font-size:22px;font-weight:700;color:${BLUE}"><img src="${c.logo}" width="150" height="31" alt="${c.product}" style="display:block;border:0"></a>`;
  const legalHtml = content.shopName
    ? `Sent for ${escapeHtml(content.shopName)} by ${c.product}, the system that runs this shop. For anything about your order, contact ${escapeHtml(content.shopName)}.<br>${link(c.privacy, 'Privacy')}`
    : `${escapeHtml(content.reason)}<br><br>${c.product} is a product of ${escapeHtml(company)}.<br>${link(c.website, 'bookone.lk')} &nbsp;&middot;&nbsp; ${link(c.help, 'Help')} &nbsp;&middot;&nbsp; ${link(c.terms, 'Terms')} &nbsp;&middot;&nbsp; ${link(c.privacy, 'Privacy')} &nbsp;&middot;&nbsp; ${link(`mailto:${c.supportEmail}`, c.supportEmail)}`;
  const legalText = content.shopName
    ? `Sent for ${content.shopName} by ${c.product}, the system that runs this shop. For anything about your order, contact ${content.shopName}.\nPrivacy: ${c.privacy}`
    : `${content.reason}\n\n${c.product} is a product of ${company}.\nWebsite: ${c.website}\nHelp: ${c.help}\nTerms: ${c.terms}\nPrivacy: ${c.privacy}\nContact: ${c.supportEmail}`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(content.heading)}</title>
<style>@media (max-width:480px){.pad{padding-left:22px!important;padding-right:22px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#eef3f8;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef3f8">${escapeHtml(content.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef3f8"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${FONT}">
<tr><td height="5" bgcolor="${BLUE}" style="height:5px;line-height:5px;font-size:0;border-radius:12px 12px 0 0">&nbsp;</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="padding:28px 40px 0">${head}</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="padding:26px 40px 18px;border-radius:0 0 12px 12px">
<h1 style="margin:0 0 16px;font-size:25px;line-height:33px;font-weight:700;color:${INK}">${escapeHtml(content.heading)}</h1>
${content.blocks.map(blockHtml).join('\n')}
</td></tr>
<tr><td class="pad" style="padding:22px 40px 8px;font-size:12px;line-height:19px;color:${MUTED}">${legalHtml}</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
  const text = [content.heading, ...content.blocks.map(blockText), `--\n${legalText}`].join('\n\n');
  return { html, text };
}
