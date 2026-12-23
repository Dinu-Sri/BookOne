// Everything that changes without touching a page.
export const site = {
  origin: 'https://bookone.lk',
  app: 'https://app.bookone.lk',

  // false: buttons lead to Contact ("Get early access").
  // true:  buttons lead to the app ("Start free trial") and Sign in appears.
  signupOpen: false,

  email: 'hello@bookone.lk',
  emailWorks: false, // set true once a test mail has arrived
  whatsapp: null, // for example '94771234567'; hidden while null

  legalReviewed: false, // set true once a lawyer has passed Terms and Privacy
  legalName: null, // the registered name behind BookOne
  legalAddress: null,

  // false until the app numbers tax invoices as gazette 2481/22 asks (26JUL-BR03-1). Changes the wording on Standards and Questions.
  taxInvoiceNumberReady: false,

  // When the facts on the site were last checked against the product and the law.
  updated: '2026-12-23',
  updatedText: '23 December 2026',

  // From docs/pricing/PRICING_AND_COSTING.md (PC-2), LKR.
  price: {
    month: { licence: 7500, company: 3750, website: 2500 },
    year: { licence: 75000, company: 37500, website: 25000 },
    trialDays: 14,
    trialCredits: 300,
    monthlyCredits: 500,
    packs: [1000, 5000, 10000],
  },
};

/** What still stops a public release. An empty list means ready. */
export function openItems(s = site) {
  const open = [];
  if (!s.emailWorks) open.push(`${s.email} has not been tested (emailWorks)`);
  if (!s.legalReviewed) open.push('Terms and Privacy have not been checked by a lawyer (legalReviewed)');
  if (!s.legalName) open.push('The legal business name is missing (legalName)');
  if (!s.legalAddress) open.push('The business address is missing (legalAddress)');
  return open;
}
