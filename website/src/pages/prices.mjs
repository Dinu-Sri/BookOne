import { site } from '../../site.config.mjs';
import { closing, cta, lkr } from '../layout.mjs';

const p = site.price;
const n = (x) => x.toLocaleString('en-US');
const ask = [
  ['Is there really no charge for each person?', 'None. Add your whole team, every shop and every till. The licence is for the company.'],
  ['What happens after the free trial?', `After ${p.trialDays} days your company becomes read-only. You can still see, print and export everything. It all works again once you pay the first invoice.`],
  ['What are AI credits?', `They pay for what the AI reads and writes. One credit is LKR 1 of AI use. The trial has ${p.trialCredits}, and each month after that includes ${p.monthlyCredits}. If you want more, buy ${p.packs.slice(0, -1).map(n).join(' or ')} or ${n(p.packs.at(-1))} credits; they last 12 months. Everything except AI works without them.`],
  ['I run two companies.', `The second is ${lkr(p.month.company)} a month, half the price of the first, on the same licence.`],
  ['Can I leave?', 'Yes. Your books stay readable and you can export them.'],
];

export default {
  path: '/prices/',
  title: 'Prices',
  seo: 'ERP price in Sri Lanka: one licence, no user fee | BookOne',
  description: `One BookOne licence: ${lkr(p.month.licence)} a month or ${lkr(p.year.licence)} a year for the whole company, with unlimited people. ${p.trialDays} days free.`,
  body: `
<section class="page-top"><div class="wrap"><h1>One price for the whole business</h1><p>In rupees, with every part of BookOne included. The price stays the same when you hire.</p></div></section>
<section class="pad tight"><div class="wrap">
<form class="calc" data-calc data-prices='${JSON.stringify({ month: p.month, year: p.year })}'>
  <div class="calc-in">
    <fieldset><legend>Pay</legend><label><input type="radio" name="term" value="month" checked><span>Monthly</span></label><label><input type="radio" name="term" value="year"><span>Yearly, two months free</span></label></fieldset>
    <label for="c-people">People who will use it <output data-out="people">12</output></label><input id="c-people" type="range" min="1" max="200" value="12">
    <div class="steppers">
      <label for="c-companies">Companies<input id="c-companies" type="number" min="1" max="20" value="1"></label>
      <label for="c-sites">Brand websites<input id="c-sites" type="number" min="1" max="20" value="1"></label>
    </div>
  </div>
  <div class="calc-out" aria-live="polite">
    <p class="total"><span>LKR</span> <b data-out="total">${n(p.month.licence)}</b></p><p data-out="term">a month</p>
    <ul class="bill"><li><span>Licence, first company</span><b data-out="licence">${n(p.month.licence)}</b></li><li><span data-out="peopleText">12 people</span><b>0</b></li><li><span data-out="companyText">Extra companies</span><b data-out="company">0</b></li><li><span data-out="siteText">First website</span><b data-out="website">0</b></li></ul>
    <p>${cta('btn gold')}</p>
  </div>
</form></div></section>
<section class="pad"><div class="wrap split"><div><h2>What is in the licence</h2><p class="lead">There are no tiers to compare. This is the only plan.</p></div>
<ul class="points two-col"><li>Sales, purchases and stock</li><li>Shop counter and loyalty points</li><li>Accounts, bank reconciliation and tax</li><li>Fixed assets and event hire</li><li>One brand website</li><li>Unlimited people</li><li>Unlimited brands, locations and tills</li><li>${p.monthlyCredits} AI credits a month</li><li>Accuracy checks, backups and updates</li><li>Help by ticket</li></ul></div></section>
<section class="pad sand"><div class="wrap split"><h2>Questions about price</h2><div class="faq">${ask.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div></div></section>
${closing()}`,
};
