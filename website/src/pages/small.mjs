import { site } from '../../site.config.mjs';
import { contactLine } from './parts.mjs';

const doc = (path, title, description, sections) => ({
  path, title, description, hidden: !site.legalReviewed,
  body: `<section class="page-top"><div class="wrap"><h1>${title}</h1>${site.legalReviewed ? '' : '<p class="draft">Draft. This text has not been checked by a lawyer and is not in force.</p>'}</div></section>
<section class="pad tight"><div class="wrap prose">${sections.map(([h, t]) => `<h2>${h}</h2><p>${t}</p>`).join('')}</div></section>`,
});

export const terms = doc('/terms/', 'Terms', 'The terms for using this website and trying BookOne.', [
  ['This website', 'This site describes BookOne. We try to keep it correct, but it is general information and not accounting, tax or legal advice.'],
  ['Using BookOne', 'When you create an account in BookOne you accept the terms shown there. Those terms, not this page, cover the service you use and pay for.'],
  ['Prices', 'Prices are in Sri Lankan rupees. The price on your BookOne invoice is the one that applies. If a price changes, we tell customers before it affects them.'],
  ['Tools on this site', 'The calculators show examples. Check a result with your accountant before you act on it.'],
  ['Names and content', 'The BookOne name, logo and the text on this site belong to BookOne. Other names belong to their owners.'],
  ['Law', 'The law of Sri Lanka applies.'],
  ['Contact', `Write to ${contactLine}.`],
]);

export const privacy = doc('/privacy/', 'Privacy', 'What this website collects, which is almost nothing.', [
  ['What this site collects', 'This site sets no cookies and uses no advertising or analytics trackers. The calculators work inside your browser and send nothing to us.'],
  ['Our host', 'Cloudflare delivers these pages. Like any host it handles your internet address to send you the page and to stop attacks.'],
  ['When you write to us', 'We use your message and contact details to answer you, and to keep a record of what we agreed. We do not sell them.'],
  ['When you use BookOne', 'The BookOne application has its own privacy notice, which covers the business records you keep there.'],
  ['Your rights', `You can ask what we hold about you, and ask us to correct or delete it. Write to ${contactLine}.`],
]);

export const notFound = {
  path: '/404.html', title: 'Page not found', description: 'This page does not exist.', hidden: true,
  body: '<section class="page-top"><div class="wrap"><h1>This page is not in the books</h1><p>The address may be old or mistyped.</p><p class="actions"><a class="btn gold" href="/">Go to the home page</a></p></div></section>',
};
