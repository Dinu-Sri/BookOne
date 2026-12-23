import { site } from '../../site.config.mjs';
import { closing, lkr } from '../layout.mjs';

const p = site.price;
// Short, complete answers: people read them here, and search engines and AI assistants quote them.
export const questions = [
  ['About BookOne', [
    ['What is BookOne?', 'BookOne is an AI-native ERP built in Sri Lanka for Sri Lankan businesses. It runs sales, purchases, stock, the shop counter, an online shop, accounts and tax in one set of books.'],
    ['What makes BookOne different?', 'Three things. AI prepares work, but a person approves it before it reaches the books. A separate rule checker, CoreGuard, refuses entries that do not balance. And Sri Lankan practice, such as post-dated cheques, VAT and withholding tax, is built in.'],
    ['Who is BookOne for?', 'Sole proprietors and private companies in Sri Lanka that sell goods or services: shops, distributors, online sellers, event hire and service businesses.'],
    ['What can BookOne not do yet?', 'Payroll and HR, manufacturing, restaurant tables, hotel rooms, group accounts and books in more than one currency are not there yet. BookOne does not file tax returns for you.', 'not-yet'],
    ['Can I start using BookOne today?', site.signupOpen ? `Yes. Start a ${p.trialDays}-day free trial with everything switched on.` : `BookOne is opening through early access. Write to us from the contact page. Each new company gets ${p.trialDays} days free with everything switched on.`],
  ]],
  ['Price', [
    ['How much does BookOne cost?', `${lkr(p.month.licence)} a month, or ${lkr(p.year.licence)} a year, for one company with every feature and unlimited people. An extra company is ${lkr(p.month.company)} a month and an extra brand website is ${lkr(p.month.website)} a month.`],
    ['Does BookOne charge for each user?', 'No. People, brands, locations and tills are unlimited in one licence.'],
  ]],
  ['Accounting and tax', [
    ['Does BookOne follow Sri Lanka Accounting Standards?', 'BookOne lays out the four financial statements in the format of SLFRS for SMEs, issued by CA Sri Lanka, and values stock by methods LKAS 2 allows. An accountant completes the remaining notes and reviews the accounts before they are approved.'],
    ['Does BookOne make VAT tax invoices for Sri Lanka?', site.taxInvoiceNumberReady
      ? 'Yes. Its tax invoice follows the format in gazette 2481/22, in force since 1 October 2026.'
      : 'Yes, with both TINs, names and addresses, the VAT shown apart and the total in words. The invoice number is being changed to the pattern in gazette 2481/22, in force since 1 October 2026.'],
    ['Is BookOne approved by the IRD or CA Sri Lanka?', 'No, and we do not claim it. The IRD publishes the tax invoice format and CA Sri Lanka issues the accounting standards. BookOne is built to follow them, and the Standards page shows what is done and what is in progress.'],
    ['Does BookOne handle withholding tax?', 'Yes. It adds up what each supplier was paid in the month, keeps back the tax when the limit is passed, prints the certificate and prepares the schedule for the IRD.'],
    ['Can BookOne prepare final accounts?', 'It prepares the statements, comparative figures and supporting notes for the year, ready to print or export. Your accountant adds what needs judgement, and the directors approve them.'],
  ]],
  ['AI', [
    ['What does the AI in BookOne do?', 'It answers questions from your own reports, such as profit, VAT and who owes you money. It suggests matches for bank reconciliation. Outside AI assistants you connect can draft supplier bills for approval.'],
    ['Can the AI change my books?', 'No. It suggests and drafts. A person confirms a match or approves a bill, and BookOne records who decided.'],
    ['Can I use BookOne without AI?', 'Yes. You can switch AI off for the whole company, and everything else carries on.'],
  ]],
];
const id = (s) => s.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');

export default {
  path: '/questions/',
  title: 'Questions',
  seo: 'Questions about BookOne ERP: price, tax, standards and AI',
  description: 'Straight answers about BookOne, the AI-native ERP built in Sri Lanka: what it does, what it costs, VAT and SLFRS for SMEs, and what the AI may do.',
  ld: [{ '@type': 'FAQPage', '@id': `${site.origin}/questions/#faq`, mainEntity: questions.flatMap(([, list]) => list).map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }],
  body: `
<section class="page-top"><div class="wrap"><h1>Straight answers about BookOne</h1><p>Including what it does not do yet.</p></div></section>
${questions.map(([topic, list], i) => `<section class="pad tight${i % 2 ? ' sand' : ''}" id="${id(topic)}"><div class="wrap split qa"><h2>${topic}</h2><dl class="grid one">${list.map(([q, a, key]) => `<div${key ? ` id="${key}"` : ''}><dt>${q}</dt><dd>${a}</dd></div>`).join('')}</dl></div></section>`).join('\n')}
${closing('Something we have not answered?', 'Write to us. A person who builds BookOne will reply.')}`,
};
