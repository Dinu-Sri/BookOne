import { site } from '../../site.config.mjs';

export const whtTool = `
<form class="tool wht" data-wht>
  <h3>Paying a person for services?</h3>
  <label for="wht-now">This payment, LKR</label>
  <input id="wht-now" inputmode="numeric" value="60,000" autocomplete="off">
  <label for="wht-before">Already paid to them this month, LKR</label>
  <input id="wht-before" inputmode="numeric" value="90,000" autocomplete="off">
  <dl aria-live="polite">
    <div><dt>Keep for the IRD (5 %)</dt><dd data-out="tax">LKR 7,500</dd></div>
    <div><dt>Pay from your bank</dt><dd data-out="pay">LKR 52,500</dd></div>
  </dl>
  <p class="note" data-out="why">The month comes to LKR 150,000, above LKR 100,000, so 5 % is due on all of it.</p>
  <p class="small">An example for a resident individual above LKR 100,000 a month, with no tax kept earlier in the month. Rates change; ask your accountant which applies.</p>
</form>`;

export const experts = [
  ['Accounting and tax', 'Monthly books, VAT returns, annual accounts'],
  ['Business law', 'Incorporation, contracts, trademarks'],
  ['Import and customs', 'Clearance, registration, shipments'],
  ['Marketing and web', 'Campaigns, search, brand websites'],
  ['Managed IT', 'Devices, network, email, security'],
  ['Shop hardware', 'Printers, scanners, cash drawers'],
];

export const contactLine = `<a href="mailto:${site.email}">${site.email}</a>`;
