import { site } from '../site.config.mjs';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const lkr = (n) => `LKR ${n.toLocaleString('en-US')}`;

/** The main button. Where it leads depends on whether the app is open. */
export const cta = (cls = 'btn') => site.signupOpen
  ? `<a class="${cls}" href="${site.app}/login">Start free trial</a>`
  : `<a class="${cls}" href="/contact/">Get early access</a>`;

const nav = [['/features/', 'Features'], ['/ai-and-people/', 'AI and people'], ['/sri-lanka/', 'Sri Lanka'], ['/standards/', 'Standards'], ['/prices/', 'Prices']];

export const tick = '<svg class="tick" viewBox="0 0 48 40" aria-hidden="true"><path d="M5 21 L18 34 L43 6"/></svg>';

const org = { '@id': `${site.origin}/#org` };
/** What the page is about, in the vocabulary search engines and AI assistants read (schema.org). */
function facts(page, title, url) {
  const p = site.price;
  const offer = (name, price, unitText) => ({ '@type': 'Offer', name, price, priceCurrency: 'LKR', url: `${site.origin}/prices/`,
    availability: `https://schema.org/${site.signupOpen ? 'InStock' : 'PreOrder'}`, priceSpecification: { '@type': 'UnitPriceSpecification', price, priceCurrency: 'LKR', unitText } });
  const graph = [
    { '@type': 'Organization', ...org, name: 'BookOne', url: `${site.origin}/`, logo: `${site.origin}/logo.webp`, areaServed: { '@type': 'Country', name: 'Sri Lanka' }, ...(site.legalName && { legalName: site.legalName }), ...(site.emailWorks && { email: site.email }) },
    { '@type': 'WebSite', '@id': `${site.origin}/#site`, name: 'BookOne', url: `${site.origin}/`, inLanguage: 'en', publisher: org },
    { '@type': 'WebPage', '@id': url, url, name: title, description: page.description, inLanguage: 'en', dateModified: site.updated, isPartOf: { '@id': `${site.origin}/#site` }, about: { '@id': `${site.origin}/#app` } },
    { '@type': 'SoftwareApplication', '@id': `${site.origin}/#app`, name: 'BookOne', applicationCategory: 'BusinessApplication', applicationSubCategory: 'ERP and accounting software', operatingSystem: 'Web browser', url: `${site.origin}/`, publisher: org,
      description: 'AI-native ERP built in Sri Lanka for Sri Lankan businesses. AI prepares work and a person approves it.',
      featureList: ['Sales and invoicing', 'Purchases', 'Stock', 'Point of sale', 'Online shop', 'Accounting and bank reconciliation', 'VAT and withholding tax for Sri Lanka', 'Financial statements in the format of SLFRS for SMEs', 'AI assistant that answers from your reports'],
      offers: [offer('BookOne licence, monthly', p.month.licence, 'month'), offer('BookOne licence, yearly', p.year.licence, 'year')] },
    ...(page.path === '/' ? [] : [{ '@type': 'BreadcrumbList', itemListElement: [['Home', `${site.origin}/`], [page.title, url]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) }]),
    ...(page.ld ?? []),
  ];
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>`;
}

export function layout(page, files) {
  const title = page.seo ?? `${page.title} | BookOne`;
  const url = site.origin + page.path;
  const links = nav.map(([h, t]) => `<a href="${h}"${h === page.path ? ' aria-current="page"' : ''}>${t}</a>`).join('');
  const signIn = site.signupOpen ? `<a class="signin" href="${site.app}/login">Sign in</a>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
${page.hidden ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">\n<link rel="alternate" type="text/markdown" href="${page.path}index.md">\n${facts(page, title, url)}`}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${site.origin}/share.png">
<meta property="og:image:alt" content="BookOne: AI prepares, people decide">
<meta property="og:site_name" content="BookOne">
<meta property="og:locale" content="en_LK">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0f5fae">
<link rel="icon" href="/favicon.webp" type="image/webp">
<link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${files.css}">
<script src="${files.js}" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
  <a class="logo" href="/"><img src="/logo.webp" width="150" height="31" alt="BookOne home"></a>
  <button class="menu" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
  <nav id="nav" aria-label="Main">${links}${signIn}${cta('btn small')}</nav>
</div></header>
<main id="main">
${page.body.replace(/<!--.*?-->/g, '')}
</main>
<footer><div class="wrap">
  <div class="foot-brand"><p class="foot-line">AI prepares. People decide.<br>The books stay right.</p><p>Built in Sri Lanka.</p></div>
  <nav aria-label="Product"><h2>Product</h2>${links}</nav>
  <nav aria-label="Company"><h2>BookOne</h2><a href="/questions/">Questions</a><a href="/contact/">Contact</a><a href="/ai-and-people/#partners">Become a partner</a><a href="/terms/">Terms</a><a href="/privacy/">Privacy</a></nav>
  <p class="fine">© 2026 ${esc(site.legalName ?? 'BookOne')}. This site sets no cookies and does not track you. <button type="button" class="calm-button" data-calm hidden>Pause motion</button></p>
</div></footer>
</body>
</html>
`;
}

export const closing = (line = 'The last word is yours.', text = 'Try BookOne with your own business. Everything is included, and your books stay yours to print and export.') => `
<section class="closing"><div class="wrap">
  ${tick}
  <h2>${line}</h2>
  <p>${text}</p>
  <p class="actions">${cta('btn gold')}<a class="btn line-light" href="/prices/">See prices</a></p>
</div></section>`;
