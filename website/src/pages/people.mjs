import { closing } from '../layout.mjs';
import { experts } from './parts.mjs';

const line = [
  ['Read your reports and answer a question', 'yes', 'yes'],
  ['Suggest a match on the bank statement', 'yes', 'yes'],
  ['Draft a supplier bill from a document', 'yes', 'yes'],
  ['Confirm a match or approve a bill', 'no', 'yes'],
  ['Change a posted entry', 'no', 'no'],
  ['Post an entry that does not balance', 'no', 'no'],
];
const word = { yes: 'Yes', no: 'No' };

export default {
  path: '/ai-and-people/',
  title: 'AI and people',
  seo: 'AI accounting with people in charge | BookOne',
  description: 'In BookOne AI suggests, the accounting rules check and a person decides. Your accountant and partners work beside you, with access you control.',
  body: `
<section class="page-top"><div class="wrap"><h1>Powerful AI. People in charge.</h1><p>AI can read a hundred bank lines before your tea is poured. It cannot know that Mr Perera always pays late but always pays. BookOne is built for both kinds of knowing.</p></div></section>
<section class="pad"><div class="wrap split"><div><h2>Who can do what</h2><p class="lead">The line is drawn in the system itself, not in a policy document.</p><p>The two “no” answers for people are on purpose. A mistake is put right with a new entry that everyone can see, as an auditor would expect.</p></div>
<table class="rules"><thead><tr><th>In your books</th><th>AI</th><th>A person</th></tr></thead><tbody>${line.map(([t, a, b]) => `<tr><td>${t}</td><td class="${a}">${word[a]}</td><td class="${b}">${word[b]}</td></tr>`).join('')}</tbody></table></div></section>
<section class="pad violet"><div class="wrap"><div class="head"><h2>What the AI does today</h2></div>
<dl class="grid three"><div><dt>Answers from your books</dt><dd>It looks only at reports the person asking is allowed to see, and shows the figures behind the answer.</dd></div>
<div><dt>Helps with bank reconciliation</dt><dd>It goes through the lines the ordinary rules could not match and suggests what each one is, with its reason.</dd></div>
<div><dt>Stays inside a limit</dt><dd>AI runs on credits, so there is no surprise bill. When they run out it stops, and the rest of BookOne carries on.</dd></div></dl>
<p class="more">You can switch AI off for the whole company.</p></div></section>
<section class="pad"><div class="wrap split"><div><h2>Let an expert in, on your terms</h2><p class="lead">Your accountant should not need your password, or a copy of your files.</p></div>
<ol class="steps"><li><b>Choose the person or firm.</b> Find a support partner, or invite the accountant you already trust.</li><li><b>Choose the job and the time.</b> Look only, or make entries. Seven days, or up to a year.</li><li><b>See what they did.</b> Every page and every change is in a log nobody can edit.</li><li><b>End it when you like.</b> They are out on their next click.</li></ol></div></section>
<section class="pad sand" id="marketplace"><div class="wrap"><div class="head"><p class="tag">Coming</p><h2>A marketplace of people who know their work</h2><p>Need a VAT return checked, a trademark filed or a shipment cleared? You will be able to find a provider we have checked, agree the job in BookOne and pay them directly.</p></div>
<ul class="trades wide">${experts.map(([n, d]) => `<li><b>${n}</b><span>${d}</span></li>`).join('')}</ul>
<p class="more">It is designed and not yet open. <a href="/contact/">Tell us what you would use first</a>.</p></div></section>
<section class="pad" id="partners"><div class="wrap split"><div><h2>Bring your experience to BookOne</h2><p class="lead">Accountants, IT firms and advisers have spent years learning how businesses here work. We would like that to count for something.</p></div>
<dl class="grid one"><div><dt>Refer</dt><dd>Introduce a business and earn a commission for as long as it stays.</dd></div><div><dt>Support</dt><dd>Pass our certification, look after clients in BookOne and share in what they pay.</dd></div><div><dt>Resell</dt><dd>Sell BookOne as part of your own service and bill your clients yourself.</dd></div><div><p><a class="btn line" href="/contact/">Talk to us about partnering</a></p></div></dl></div></section>
${closing()}`,
};
