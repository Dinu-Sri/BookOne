import { site } from '../../site.config.mjs';
import { contactLine } from './parts.mjs';

const topics = ['Early access for my business', 'A question about BookOne', 'Becoming a partner', 'Moving from another system'];

export default {
  path: '/contact/',
  title: 'Contact',
  description: 'Talk to the people who build BookOne: early access, questions, partnering, or moving from another system.',
  body: `
<section class="page-top"><div class="wrap"><h1>Talk to the people who build it</h1><p>Tell us a little about your business. A person reads every message.</p></div></section>
<section class="pad tight"><div class="wrap split">
<form class="tool letter" data-letter data-to="${site.email}">
  <label for="l-topic">What is it about?</label><select id="l-topic">${topics.map((t) => `<option>${t}</option>`).join('')}</select>
  <label for="l-name">Your name</label><input id="l-name" autocomplete="name">
  <label for="l-business">Your business</label><input id="l-business" autocomplete="organization">
  <label for="l-text">What would you like to tell us?</label><textarea id="l-text" rows="5"></textarea>
  <button class="btn" type="submit">Open in my email app</button>
  <p class="small">This writes an email for you to send. Nothing is sent or kept by this page.</p>
</form>
<div><h2>Or write to us directly</h2><p class="lead">${contactLine}</p>${site.whatsapp ? `<p><a href="https://wa.me/${site.whatsapp}">Message us on WhatsApp</a></p>` : ''}
<h3>Useful things to mention</h3><ul class="points"><li>What you sell, and from how many places</li><li>What you use for accounts now</li><li>Whether you are registered for VAT</li><li>Who does your accounts</li></ul></div>
</div></section>`,
};
