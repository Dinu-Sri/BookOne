import { closing } from '../layout.mjs';
import { island } from '../island.mjs';
import { whtTool } from './parts.mjs';

const cheque = [
  ['5 January', 'The customer hands it over', 'The cheque is dated 28 January. It goes into the register. Nothing is posted, and the customer still owes you.', '212,000'],
  ['28 January', 'The date arrives', 'Now it can go to the bank. Try earlier and BookOne says no.', '212,000'],
  ['29 January', 'You deposit it', 'BookOne makes the receipt and settles the invoice.', '0'],
  ['2 February', 'If the bank returns it', 'The amount is owed again, as a new item under the customer. The history stays.', '212,000'],
];

export default {
  path: '/sri-lanka/',
  title: 'Made for Sri Lanka',
  seo: 'ERP made in Sri Lanka: VAT, WHT and cheques | BookOne',
  description: 'An ERP built in Sri Lanka, for Sri Lanka: VAT invoices, withholding tax, post-dated cheques, local bank statements and SLFRS for SMEs accounts.',
  body: `
<section class="page-top gold"><div class="wrap lanka-top"><div><p class="ayubowan" lang="si">ආයුබෝවන්</p><h1>Made here, for the way business is done here</h1><p>Most business software learns Sri Lanka last. BookOne started here: with the cheque book, the VAT invoice and the shop on the main road.</p></div>${island}</div></section>
<section class="pad"><div class="wrap"><div class="head"><h2>The life of a post-dated cheque</h2><p>A cheque in the drawer is not money in the bank. BookOne knows the difference.</p></div>
<div class="cheque" data-cheque>
  <div class="slip"><span class="slip-bank">Sample cheque</span><span class="slip-date">28 January</span><span class="slip-pay">Pay <b>Your Company (Pvt) Ltd</b></span><span class="slip-sum">LKR 212,000.00</span><span class="slip-stamp" data-stamp>In the register</span></div>
  <ol>${cheque.map(([d, t, x, owes], i) => `<li><button type="button" aria-pressed="${i === 0}"><span>${d}</span><b>${t}</b></button><p>${x}</p><p class="owes">Customer owes <b>LKR ${owes}</b></p></li>`).join('')}</ol>
</div></div></section>
<section class="pad sand"><div class="wrap split"><div><h2>Withholding tax, before it is too late</h2><p class="lead">The limit is for the month, not the payment. So the third small payment can be the one that brings tax on all of them.</p><p>BookOne adds up the month for each supplier, keeps back the right amount, prints the certificate and lists what must reach the IRD by the 15th.</p></div>${whtTool}</div></section>
<section class="pad"><div class="wrap"><div class="head"><h2>The details your accountant will look for</h2></div>
<dl class="grid">
<div><dt>VAT tax invoice</dt><dd>Both parties’ TIN and address, place of supply, value before VAT, the VAT and the amount in words. A print design cannot leave them out.</dd></div>
<div><dt>Annual accounts</dt><dd>Four statements and notes in the format of SLFRS for SMEs, ready for your accountant. <a href="/standards/">See every standard we follow</a>.</dd></div>
<div><dt>Shared costs</dt><dd>When you make taxed and exempt sales, input VAT on shared costs is split for the month and adjusted at year end.</dd></div>
<div><dt>Bank statements</dt><dd>Starting layouts for Commercial Bank, Sampath, HNB, BOC, People’s Bank, NTB, Seylan, DFCC and more. Show it yours once and it remembers.</dd></div>
<div><dt>Your kind of business</dt><dd>Sole proprietors can keep it simple. Private companies get a full chart of accounts, and you can grow from one to the other.</dd></div>
<div><dt>Tested on businesses like yours</dt><dd>Twelve made-up companies, from a tailor to a hardware shop, test BookOne’s postings with entries worked out to Sri Lankan standards.</dd></div>
</dl><p class="small">BookOne prepares figures and documents. It is not tax advice, and your accountant files your returns. Bank names belong to their owners; BookOne is not connected with them.</p></div></section>
${closing()}`,
};
