import { site } from '../../site.config.mjs';
import { closing } from '../layout.mjs';

const state = { yes: ['ok', 'In BookOne'], work: ['wait', 'In progress'], you: ['', 'Your accountant'], no: ['bad', 'Not yet'] };
const reports = [
  ['SLFRS for SMEs', 'Profit or loss, financial position, cash flows and changes in equity, laid out in its format, with last year beside this year.', 'yes'],
  ['Notes', 'The basis of preparation and the accounts behind each line are printed for you.', 'yes'],
  ['Remaining notes and approval', 'Policies, tax and other disclosures that need judgement, then review and signature.', 'you'],
  ['LKAS 2, stock', 'First in, first out for new companies, or weighted average. Last cost is marked as not compliant.', 'yes'],
  ['Audit trail', 'Posted entries cannot be edited. A correction is a new entry that everyone can see.', 'yes'],
  ['Full SLFRS and group accounts', 'For listed companies and groups that need more than SLFRS for SMEs.', 'no'],
];
const tax = [
  ['VAT tax invoice', site.taxInvoiceNumberReady
    ? 'Follows the format in gazette 2481/22, in force since 1 October 2026.'
    : 'Both TINs, names and addresses, the VAT shown apart and the total in words are printed. The invoice number is being changed to the pattern in gazette 2481/22, in force since 1 October 2026.', site.taxInvoiceNumberReady ? 'yes' : 'work'],
  ['VAT for the month', 'VAT on sales, VAT on purchases and what is left to pay, from your entries.', 'yes'],
  ['VAT on shared costs', 'Split between taxed and exempt sales each month, and adjusted at year end.', 'yes'],
  ['Withholding tax', 'Kept back when the month passes the limit, with a certificate and an IRD schedule.', 'yes'],
  ['Filing returns', 'BookOne gives the figures and lists. Your accountant files them.', 'you'],
];
const table = (head, list) => `<table class="rules std"><thead><tr><th>${head}</th><th>What BookOne does</th><th>Where it stands</th></tr></thead><tbody>${list.map(([a, b, s]) => `<tr><th scope="row">${a}</th><td>${b}</td><td><span class="state ${state[s][0]}">${state[s][1]}</span></td></tr>`).join('')}</tbody></table>`;

export default {
  path: '/standards/',
  title: 'Standards',
  seo: 'Sri Lankan accounting and tax standards in BookOne',
  description: 'How BookOne follows SLFRS for SMEs, LKAS 2, the IRD tax invoice format and withholding tax in Sri Lanka, what is in progress, and what stays with you.',
  body: `
<section class="page-top"><div class="wrap"><h1>Sri Lankan standards, and exactly where we stand</h1><p>Rules change, and keeping up is part of building BookOne. This page says what is done, what we are working on and what still needs your accountant.</p></div></section>
<section class="pad"><div class="wrap"><div class="head"><h2>Annual accounts</h2><p>Start your year-end accounts from statements already in the format your accountant expects.</p></div>${table('Standard', reports)}</div></section>
<section class="pad sand"><div class="wrap"><div class="head"><h2>Tax</h2><p>The Inland Revenue Department (IRD) sets these rules. BookOne applies them while you work.</p></div>${table('Rule', tax)}</div></section>
<section class="pad"><div class="wrap split"><div><h2>How we keep up</h2><p class="lead">A rule about money is written down and tested before the software changes.</p></div>
<ol class="steps"><li><b>A rule changes.</b> We work from the gazette or the standard itself, not from a summary.</li><li><b>The check comes first.</b> The new rule and its tests go into CoreGuard, the part of BookOne that refuses wrong entries.</li><li><b>Twelve model businesses run again.</b> Their entries were worked out separately, so a mistake shows.</li><li><b>This page changes.</b> With the date, and with anything still open.</li></ol></div></section>
<section class="pad tight"><div class="wrap"><p>Last checked on <time datetime="${site.updated}">${site.updatedText}</time>. Sources: <a href="https://www.ird.gov.lk/en/publications/sitepages/gazette.aspx">IRD gazettes 2481/22 and 2500/106</a> and <a href="https://www.slaasc.lk/files/_SLFRS%20FOR%20SMEs%20-%202015.pdf">SLFRS for SMEs, CA Sri Lanka</a>.</p><p class="small">BookOne is not approved or endorsed by the IRD or CA Sri Lanka, and this page is not tax or audit advice.</p></div></section>
${closing()}`,
};
