import { site } from '../../site.config.mjs';
import { closing, cta, lkr, tick } from '../layout.mjs';
import { modules, screen } from '../modules.mjs';
import { orbit } from '../orbit.mjs';
import { experts, whtTool } from './parts.mjs';

const p = site.price;
const asks = [
  { id: 'a', who: 'Found on your bank statement', title: 'Ceylon Electricity Board', amount: '18,450.00',
    why: 'Same amount as bill BILL-0137, paid one day apart. I suggest they are the same payment.', proof: ['Same amount', 'One day apart'], yes: 'Match them', done: 'matched' },
  { id: 'b', who: 'Read from a supplier’s PDF', title: 'Lanka Print House', amount: '42,480.00',
    why: '36,000.00 plus 18 % VAT of 6,480.00. It is not in your books yet.', proof: ['VAT adds up', 'Not a duplicate'], yes: 'Approve bill', done: 'bill added' },
  { id: 'c', who: 'On the bank statement only', title: 'Bank charge', amount: '350.00',
    why: 'Nothing in your books matches this. I suggest adding it to Bank charges.', proof: ['No bill found', 'Same charge last month'], yes: 'Add it', done: 'added' },
];

export default {
  path: '/',
  title: 'Home',
  seo: 'BookOne: AI-native ERP and accounting for Sri Lanka',
  description: 'AI-native ERP built in Sri Lanka: sales, stock, POS, online shop, accounts and tax in one set of books. AI prepares, people approve. One price in rupees.',
  body: `
<section class="hero"><div class="weave" aria-hidden="true"><div><i></i><i></i><i></i><i></i><i></i><i></i></div></div><div class="wrap"><div class="hero-grid">
  <div class="hero-text">
    <h1><span>AI prepares. </span><span>People decide. </span><span>The books stay right.</span></h1>
    <p>BookOne is the AI-native ERP built in Sri Lanka. It runs your sales, stock, shop, accounts and tax in one place. Nothing AI suggests reaches your books until a person says yes.</p>
    <p class="actions">${cta('btn gold')}<a class="btn line-light" href="/features/">See what it does</a></p>
  </div>
  <!--demo--><div class="stage"><div class="desk" data-desk>
    <div class="desk-head"><h2>Waiting for you</h2><span class="count" data-count aria-live="polite">3 suggestions</span></div>
    <ol class="asks">
      ${asks.map((a) => `<li class="ask" data-ask="${a.id}" data-title="${a.title}" data-amount="${a.amount}" data-done="${a.done}">
        <p class="from">${a.who}</p>
        <p class="what"><b>${a.title}</b><span>${a.amount}</span></p>
        <p class="why">${a.why}</p>
        <ul class="proof">${a.proof.map((x) => `<li>${x}</li>`).join('')}</ul>
        <p class="choose"><button type="button" class="yes">${a.yes}</button><button type="button" class="no">Not this</button></p>
      </li>`).join('\n')}
    </ol>
    <div class="empty" hidden><div class="bloom" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i>${tick}</div><p class="done">All done</p><p data-summary></p><button type="button" class="again">Watch it again</button></div>
    <div class="ledger"><h3>In your books</h3><ul data-ledger aria-live="polite">
      <li><span>Invoice INV-0220, Silva Hardware</span><b>54,750.00</b>${tick}</li>
      <li><span>Till 1, shift closed</span><b>148,250.00</b>${tick}</li>
      <li><span>Receipt from Perera Stores</span><b>86,400.00</b>${tick}</li>
      <li class="slot">Your next yes lands here</li>
    </ul></div>
    <div class="sample"><span data-hint>Try the buttons. Sample figures.</span><button type="button" class="calm-button" data-calm hidden>Pause motion</button></div>
    <svg class="hand" viewBox="0 0 64 34" aria-hidden="true"><path d="M3 2 L3 22 L8.5 17.5 L12 25 L16 23 L12.6 15.8 L19.5 15 Z"/><rect x="21" y="13" width="41" height="20" rx="10"/><text x="41.5" y="27.5" text-anchor="middle">You</text></svg>
  </div></div></div>
<!--/demo--><div class="facts">
  <p><b>${lkr(p.month.licence)}</b> a month for the whole business</p>
  <p><b>Everyone</b> on your team, at no extra cost</p>
  <p><b>${p.trialDays} days</b> free, with everything switched on</p>
</div></div></section>

<section class="pad"><div class="wrap">
  <div class="head"><h2>One set of books behind everything you do</h2><p>A sale at the counter, an order from the web and a cheque from a customer all land in the same accounts, the moment they happen.</p></div>
  <!--demo--><div class="tabs" data-tabs>
    <div class="tablist" role="tablist" aria-label="Parts of BookOne">${modules.map((m, i) => `<button type="button" role="tab" id="t-${m.id}" aria-controls="p-${m.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${m.name}</button>`).join('')}</div>
    ${modules.map((m) => `<div class="panel" role="tabpanel" id="p-${m.id}" aria-labelledby="t-${m.id}">
      <div><h3>${m.line}</h3><ul class="points">${m.points.map((x) => `<li>${x}</li>`).join('')}</ul></div>${screen(m)}</div>`).join('\n')}
  </div>
  <!--/demo--><p class="more"><a href="/features/">All features, and what is not there yet</a><span class="small">Screens are illustrations with sample figures.</span></p>
</div></section>

${orbit}

<section class="pad violet"><div class="wrap">
  <div class="head"><h2>AI for the work. People for the judgement.</h2><p>AI is quick, and sometimes wrong. So in BookOne it has no way around you, or around the rules of accounting.</p></div>
  <ol class="chain">
    <li class="c-ai"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c.8 5.2 3.8 8.2 9 9-5.2.8-8.2 3.8-9 9-.8-5.2-3.8-8.2-9-9 5.200-.8 8.200-3.800 9-9Z"/></svg><h3>AI prepares</h3><p>It reads statements and documents, finds the likely match, and answers questions from your own reports with the figures it used.</p><p class="says">“These two look like the same payment.”</p></li>
    <li class="c-rule"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M7 20h10M4 7h16M6 7l-3 7h6ZM18 7l-3 7h6Z"/></svg><h3>The rules check</h3><p>CoreGuard, a separate part of BookOne, refuses an entry that does not balance or a post to a locked month. It does so whoever made it.</p><p class="says">“Debits and credits differ. Nothing is posted.”</p></li>
    <li class="c-you"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.500 10 18.500 20.500 6"/></svg><h3>You decide</h3><p>Approve, change or decline. BookOne records who decided and when, so there is always a person to ask.</p><p class="says">“Yes, that is right.”</p></li>
  </ol>
  <p class="more"><a href="/ai-and-people/">How AI and people work together</a></p>
</div></section>

<section class="pad"><div class="wrap split">
  <div><h2>Made here, for the way business is done here</h2>
    <p class="lead">Post-dated cheques. VAT invoices with both TINs and the tax shown apart. Withholding tax on the freelancer who crossed the limit this month. These are not add-ons for us. They are an ordinary Tuesday.</p>
    <ul class="points"><li>Statement layouts for Sri Lankan banks, and it learns yours</li><li>Financial year from April to March</li><li>Sole proprietors and private companies, each with fitting accounts</li><li>Annual accounts laid out in the format of SLFRS for SMEs</li></ul>
    <p class="more"><a href="/sri-lanka/">See how it fits Sri Lanka</a><a href="/standards/">Standards we follow</a></p></div>
  ${whtTool}
</div></section>

<section class="pad sand"><div class="wrap">
  <div class="head"><h2>Good software. And someone to call.</h2><p>A business needs people who have seen it before. BookOne brings them into the system, on your terms.</p></div>
  <div class="two">
    <div class="now"><p class="tag">In BookOne today</p><h3>Your accountant or support partner, let in by you</h3>
      <ul class="points"><li>Choose what they may do, and for how long</li><li>Every page they open and change they make is logged</li><li>End their access at any moment</li><li>Ask for help from any screen, and rate the answer</li></ul></div>
    <div class="soon"><p class="tag">Coming</p><h3>A marketplace of checked experts</h3>
      <ul class="trades">${experts.map(([n, d]) => `<li><b>${n}</b><span>${d}</span></li>`).join('')}</ul></div>
  </div>
  <p class="more"><a href="/ai-and-people/#partners">Are you an accountant or IT firm? Join us</a></p>
</div></section>

<section class="pad"><div class="price-band wrap">
  <div><h2>Add people. Not cost.</h2><p class="lead">One licence covers one company with every part of BookOne, unlimited people, brands, locations and tills, and one brand website.</p><p class="actions">${cta('btn')}<a class="btn line" href="/prices/">Work out your price</a></p></div>
  <p class="big"><span>LKR</span> <b>${p.month.licence.toLocaleString('en-US')}</b> <span>a month, or ${lkr(p.year.licence)} a year</span></p>
</div></section>
${closing()}`,
};
