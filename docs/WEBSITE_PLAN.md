# bookone.lk: competitor analysis, positioning and site plan

Launch plan phase L4. Written 2026-12-23. Site source: `website/` (self-contained; becomes the `bookone-website` repository).

## 1. The decision in short

- **Do not fight Surge on size.** They sell a large platform with their own engineers, in US dollars, to companies that book a demo. We sell a rupee price anyone can read, Sri Lankan rules built in, and a named person who signs off.
- **Our line:** *AI prepares. People decide. The books stay right.*
- **Our picture:** an approval waiting for the visitor. The first thing they do on the site is give the tick, which is also the tick in our logo.
- **Our price argument:** the price does not change with the number of people.
- **What we hold back:** the services marketplace is designed, not built. The site shows it as "coming", never as available.

## 2. Surge (surge.cloud), read on 2026-12-23

Pages read: home, platform, pricing, retail, onboarding. Everything here is what they publish; we did not verify their numbers.

### 2.1 Position

An "AI native ERP": one system of record, with payments and AI agents on top, set up by their own on-site engineering teams. Part of a larger group with Sri Lankan roots. Aimed at larger companies in several countries.

### 2.2 How the home page is built

| Order | Section | Job it does |
|---|---|---|
| 1 | Very large centred headline, two buttons | Claim the category |
| 2 | Three tall colour-gradient cards: records, payments, automation | Three reasons in three seconds |
| 3 | Product screens in tabs, with small labelled agent cursors moving over them | Show that AI works inside the screens |
| 4 | Payment volume, monthly transactions, team size, countries | Proof by size |
| 5 | One card per capability, each with a live-looking dashboard | Breadth |
| 6 | Dark section with messages sent by agents (email, WhatsApp, text) | Make agents feel real |
| 7 | Industry cards, then a closing price line | Route and close |

### 2.3 Features they lead with

Accounting, purchasing, stock (batches, expiry), sales, manufacturing, HR and payroll, CRM, e-signature, online shop, card and QR payments, with industry pages for restaurants, retail, hospitality, manufacturing and services.

**They have and we do not:** payroll and HR, manufacturing, restaurant, hotel, CRM, e-signature, own card payments. We must not imply otherwise.

### 2.4 Motion

No video and no animation library. It is CSS and inline SVG: slowly moving gradients, charts that draw themselves, agent cursors, numbers that count, messages that scroll, sections that fade in. It is polished, but the visitor only watches. The fade-in also leaves blank areas for a moment when scrolling quickly.

**surge.global**, the parent company, uses a full-width video opening, more video clips lower down and an animation library (GSAP). It is an agency site: the motion shows style, not a product. We animate the product itself, and the visitor can take over.

### 2.5 Prices

- From USD 50 a month with 5 users, then USD 2 for each extra user. All apps included.
- A slider asks how many people work in the business, then compares with buying separate tools at US list prices. This is the strongest part of their site.

At LKR 300 to the dollar (**an assumption; check the day's rate before using it anywhere public**), counting every person as a user as their calculator does:

| People | Surge | BookOne |
|---|---|---|
| 5 | USD 50, about LKR 15,000 | LKR 7,500 |
| 25 | USD 90, about LKR 27,000 | LKR 7,500 |
| 100 | USD 240, about LKR 72,000 | LKR 7,500 |

Their licence includes modules we do not have, so this is a comparison of price, not of equal products. Do not name Surge on our site.

### 2.6 Gaps we can stand in

| Surge | BookOne |
|---|---|
| Dollar price, demo first | Rupee price, start alone |
| Pays more as the team grows | Unlimited people |
| No Sri Lankan tax or cheque handling on the pages we read | VAT tax invoice, withholding tax, input VAT apportionment, post-dated cheques |
| Agents act; who approves is not the message | A person approves, and the rules refuse what is wrong |
| Help comes from Surge's own team | You choose your accountant or partner, for a set time, with a log of what they did |
| Several trackers and a cookie banner over the headline | No trackers, so no banner |

## 3. Positioning

**For** Sri Lankan business owners and their accountants **who** want AI's speed but answer to the IRD, a bank and an auditor, **BookOne is** the AI-native business system built in Sri Lanka **that** lets AI prepare the work, checks it against the rules, and leaves the decision to a person.

"Human-centric" is shown, not said. Three things make it real:

1. **AI has no back door.** The built-in assistant reads and suggests; it does not post.
2. **The rules are separate from the AI.** CoreGuard refuses an unbalanced or wrong entry, whoever made it.
3. **People are part of the product.** Accountants and support partners get timed access with a permanent log. Certified experts to hire come next.

### Lines

| Use | Line |
|---|---|
| Main | AI prepares. People decide. The books stay right. |
| Sri Lanka | Made here, for the way business is done here. |
| Price | Add people. Not cost. |
| Experts | AI for the work. People for the judgement. |
| Closing | The last word is yours. |

Avoid: "revolutionary", "world-class", "100 % accurate", "certified by accountants", "IRD approved", any customer count.

## 4. What the site may claim

| Claim | State | Source |
|---|---|---|
| Sales, purchases, stock, POS, online shop, accounts, tax, fixed assets, event hire | Built | `apps/web/content/docs` |
| AI answers from your reports; suggests bank matches | Built | `docs/AI_AGENTS_DESIGN.md` |
| Outside assistants can draft supplier bills | Built; not yet verified live with each assistant, so no brand names | help: AgentBridge |
| More than 40 checks on the books; guards in the database | Built | help: accuracy |
| Tested against twelve example Sri Lankan businesses | True; answer keys still draft, so never "certified" | `packages/coreguard/golden` |
| Support partners, timed access, access log | Built | help: partner access |
| Marketplace of certified experts | **Coming** | `PARTNER_PROGRAMME_DESIGN.md` 12 |
| Payroll, HR, manufacturing, restaurant, hotel, foreign currency | **Not built; listed as "not yet"** | roadmap |
| Prices, 14-day trial with 300 AI credits, 500 a month after | Decided | `docs/pricing/PRICING_AND_COSTING.md` |

## 5. Pages

Home, Features, AI and people, Sri Lanka, Standards, Prices, Questions, Contact, Terms, Privacy, Not found.

**Working pieces, instead of things to watch:**

- Home: approve or decline what the AI prepared, and see what reaches the books.
- Home: Orbit, the assistant's mascot from the app, answers five questions with sample figures. Only things the assistant does today; the chart is shown as opened in Reports, because answers link to charts and do not draw them.
- Home: withholding tax calculator.
- Sri Lanka: a map with one example business in six towns, drawn from town coordinates.
- Sri Lanka: the life of a post-dated cheque, step by step.
- Prices: choose people, companies and websites; see the rupee total.

**Look:** glass over brand blue, layered shadows, framed product screens, gold for what a person does and violet for AI. Motion plays the product; "Pause motion" and the device setting for less motion both stop it. Every page can be read without JavaScript.

### Standards and tax wording

Sources read on 2026-12-23: gazettes 2481/22 and 2500/106 (from the IRD) and the app's own code.

| Topic | What we may say |
|---|---|
| SLFRS for SMEs | Four statements and notes **in its format**; an accountant completes and reviews. Never "compliant accounts" |
| IRD tax invoice | "In progress" until the number follows the gazette. Then set `taxInvoiceNumberReady: true` |
| Approval | The IRD publishes a format; we found no approval of software. Never "IRD approved" |
| "SLQA" template | Not found in any source. Nothing is claimed until the owner names the document |

### Search engines and AI assistants

- Each page has its own title and description, a canonical address and schema.org facts: company, product, rupee prices, breadcrumbs, questions. No ratings are invented.
- `llms.txt`, `llms-full.txt` and a plain-text copy of every page (`index.md`) come from the same source as the pages, so they cannot disagree.
- Facts carry the date they were last checked (`updated` in `site.config.mjs`): change it only after checking.
- Nobody can promise a rank or an AI answer. Clear facts, other sites that mention BookOne, and time decide that.

## 6. How it is built

- Own small build script with Node only: no framework and no packages.
- Static files, own fonts, no trackers, no cookies, strict security headers.
- `website/site.config.mjs` holds prices, contact details and the launch switch. While `signupOpen` is false, buttons lead to Contact; when true, to `app.bookone.lk`.
- `npm run release` **refuses to build** while an item in section 7 is open.

## 7. Before it goes public

| # | Item | Who |
|---|---|---|
| W1 | `hello@bookone.lk` receives mail (Cloudflare Email Routing) | Owner and Claude |
| W2 | Terms and Privacy checked by a lawyer; legal business name and address added | Owner |
| W3 | GitHub repository `bookone-website` and Cloudflare Pages | Owner's go-ahead |
| W4 | `app.bookone.lk` live, then `signupOpen: true` | L2, L3 |
| W6 | Cloudflare can block AI crawlers by default. For `bookone.lk`, allow search and assistant crawlers, then check that `/llms.txt` opens | Owner and Claude |
| W7 | Google Search Console and Bing Webmaster Tools: add the site and send `sitemap.xml` | Owner and Claude |
| W8 | Tax invoice number brought to gazette 2481/22 in the app, then change the setting | Claude |
| W5 | The site says 500 AI credits a month, as the price record and the live setting do. The product help page "Your BookOne subscription" still says 1,000: correct it | Claude |

W4 is not needed for a first public version: the site can go up with "Get early access".
