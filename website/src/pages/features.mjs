import { closing } from '../layout.mjs';
import { modules, screen } from '../modules.mjs';

const across = [
  ['Ask your books', 'Type a question such as “Who owes me the most?” The answer comes from your own reports and shows the figures used.'],
  ['The right job for each person', 'Decide what each person can see, change and approve. A cashier sees the till, not the bank.'],
  ['Two-factor sign-in', 'A code from the phone as well as the password.'],
  ['More than 40 checks', 'BookOne compares your books with your documents and names the document when something does not add up.'],
  ['Several companies and brands', 'Move between companies with one sign-in. Each brand keeps its own name, bank details and website.'],
  ['Help from the screen you are on', 'Raise a ticket and it carries the screen with it. Your support partner answers first, then BookOne.'],
  ['Works with outside AI assistants', 'Let an assistant you already use draft supplier bills. Approval stays with a person in BookOne.'],
  ['Connects to your own website', 'A WooCommerce connector and a documented interface for custom shops.'],
];

export default {
  path: '/features/',
  title: 'Features',
  seo: 'ERP features: sales, stock, POS, accounts, tax | BookOne',
  description: 'What BookOne does: sales, purchases, stock, shop counter, online shop, accounts and tax, with AI that suggests and people who approve.',
  body: `
<section class="page-top"><div class="wrap"><h1>What BookOne does for your business</h1><p>All of it is in the one licence. Turn on what you use and leave the rest.</p>
<nav class="jump" aria-label="On this page">${modules.map((m) => `<a href="#${m.id}">${m.name}</a>`).join('')}<a href="#everywhere">Everywhere</a><a href="#not-yet">Not yet</a></nav></div></section>
${modules.map((m) => `<section class="feature" id="${m.id}"><div class="wrap panel"><div><h2>${m.name}</h2><p class="lead">${m.line}</p><ul class="points">${m.points.map((x) => `<li>${x}</li>`).join('')}</ul></div>${screen(m)}</div></section>`).join('\n')}
<section class="pad violet" id="everywhere"><div class="wrap"><div class="head"><h2>Across the whole system</h2></div>
<dl class="grid">${across.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl></div></section>
<section class="pad" id="not-yet"><div class="wrap split"><div><h2>What is not there yet</h2><p class="lead">Better to hear it now than after you move.</p></div>
<div><ul class="points plain"><li>Payroll and HR</li><li>Manufacturing and job costing</li><li>Restaurant tables and hotel rooms</li><li>Books in more than one currency</li><li>Filing returns for you: BookOne gives the figures, your accountant files them</li></ul><p>If your business depends on one of these, <a href="/contact/">tell us</a>. It helps us choose what to build next.</p></div></div></section>
${closing()}`,
};
