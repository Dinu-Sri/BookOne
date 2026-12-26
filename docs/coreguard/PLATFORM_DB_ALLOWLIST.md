# Where the platform login is used

The platform login (`PLATFORM_DATABASE_URL`, role `bookone_platform`) passes row-level security, so it can read and change every
company. It is only for code that works across companies or before a company is known. Everything else runs in `withTenantContext()`
on `db()`.

The CI gate (rule CI-12) fails when a file uses the platform login and is not listed here with the right number of uses. A new line
needs a reason why a company context cannot work. Tests and `scripts/coreguard/` are not listed.

| File | Uses | Why it cannot run inside one company |
|---|---|---|
| `apps/web/src/app/actions/company-settings.ts` | 5 | An owner creates an additional company, or opens another company they belong to; the list of the signed-in person's own companies. |
| `apps/web/src/app/actions/coreguard.ts` | 4 | Health check: asks for checks, notes and waivers on findings of any company (super admin only). |
| `apps/web/src/app/actions/document-print.ts` | 1 | A shared document link: finds the company of the link's secret token. The document itself is read in that company. |
| `apps/web/src/app/actions/entity-lifecycle.ts` | 2 | Incorporation: a free name for the new company, then the new company, its owner and the archived one in one transaction. |
| `apps/web/src/app/actions/expert-review-admin.ts` | 10 | Expert review of the golden companies: invites, standards library, disputes and sign-offs. Platform tables, no company data (super admin only). |
| `apps/web/src/app/actions/invite-accept.ts` | 9 | Accepting an invite: the person does not belong to the company yet. The first owner of a company a reseller created accepts the reseller by joining (migration 114). |
| `apps/web/src/app/actions/platform-ai.ts` | 1 | Control Room → AI: platform AI tables (providers, keys, models, defaults) and every company's AI usage and limits (super admin only). |
| `apps/web/src/app/actions/platform.ts` | 6 | Control Room lists, audit history and new companies (super admin only). |
| `apps/web/src/app/actions/review-portal.ts` | 5 | Expert review: a reviewer signs in and records decisions. Reviewers are not company users; platform tables only. |
| `apps/web/src/app/actions/workspace-switch.ts` | 3 | A person's own companies, and opening another one. |
| `apps/web/src/app/actions/workspace.ts` | 1 | The name of the company a partner's person was in when its access ended (the notice in its own company, migration 106). |
| `apps/web/src/app/review/library/[id]/file/route.ts` | 1 | Expert review: a standard from the library, for a signed-in reviewer or the super admin. |
| `apps/web/src/lib/access-grants.ts` | 1 | Access grants (migration 106, guard G27): a grant joins a partner, its members and a company, so neither one company nor one partner owns it; Company → Access, Hub → Clients, Open books (the person's external membership in the client), the access log and the housekeeping sweep. |
| `apps/web/src/lib/coreguard-health.ts` | 1 | Health check screens (super admin only). |
| `apps/web/src/lib/emergency-access.ts` | 1 | Emergency access (migration 107, guard G27): requests of BookOne operators to open a company's books, the second operator's decision, and what each owner and admin acknowledged; Control Room across companies, and the company's own notice. |
| `apps/web/src/lib/golden-review.ts` | 11 | Expert review screens: decisions, experts and library (platform tables, no company data). |
| `apps/web/src/lib/platform-billing.ts` | 1 | BookOne subscriptions, prices and trials (P0b): platform tables across companies, Control Room and the company's own Subscription page. |
| `apps/web/src/lib/platform-invoices.ts` | 1 | BookOne invoices, payments and dunning (P0c): platform invoice tables, the billing company's chosen accounts and documents across companies; Control Room, the billing job and the company's own Subscription page. Postings go through the ordinary sales and receipt paths in the billing company's own tenant context. |
| `apps/web/src/lib/partners.ts` | 1 | The partner registry (migration 102): partner organisations, members, roles, documents, payout accounts and terms, which no company owns; the Partner Hub (every read and write names the partner and checks the person's membership and Hub role) and Control Room → Partners. |
| `apps/web/src/lib/notify.ts` | 1 | Notifications (migration 102): the email outbox and in-app notifications of no company; queued by platform features and sent by the web process. |
| `apps/web/src/lib/referrals.ts` | 1 | Referrals and commission (migration 103): codes, link visits, leads, attributions, disputes and the commission ledger, which no company owns; the Partner Hub (every call names the partner and checks membership), the company's own Settings → Subscription (names the signed-in company), Control Room → Partners and the commission job. |
| `apps/web/src/lib/partner-payouts.ts` | 1 | Partner payouts (migration 104): the monthly commission booking, payout runs and lines, holds and statements, which no company owns, and the platform billing company's commission bills and supplier payments read across companies; Control Room → Partners → Payouts, the Partner Hub (every call names the partner and checks membership) and the booking job. |
| `apps/web/src/lib/partner-review.ts` | 1 | Fraud review and commission adjustments (migration 105): fraud findings and holds across partners and the companies they referred, adjustment proposals and their ledger entries, which no company owns; Control Room → Partners → Fraud review and Adjustments, the fraud scan before payouts and in the billing housekeeping. |
| `apps/web/src/lib/review-session.ts` | 4 | Reviewer sessions: their own cookie and table, apart from company sign-in. |
| `apps/web/src/lib/access-notices.ts` | 1 | Notices about access (migration 108): grants that end soon and the changes partners made, read across companies and partners; the housekeeping and Company → Access (always one company). |
| `apps/web/src/lib/support-health.ts` | 1 | Client health (design 10.5): counts and dates of the companies one partner supports (an active support link), which no single company's context can read together; Hub → Clients. Never an amount, a name or a document of the books. |
| `apps/web/src/lib/support-share.ts` | 1 | The support share's start day and the quality reviews (migration 108, guard G26 part 5), which belong to BookOne and a partner, not to a company; Control Room, Hub → Tickets → Quality and the housekeeping. |
| `apps/web/src/lib/reseller-invoices.ts` | 1 | BookOne's wholesale invoices to resellers, their payments and credits (migration 109, guard G26 part 6): they belong to BookOne and a partner; Control Room, Partner Hub → Payouts and the billing job. Postings go through the ordinary sales invoice, receipt and sales return of the billing company. |
| `apps/web/src/lib/resellers.ts` | 1 | Links between a reseller and its clients (migration 109, guard G26 part 6), which neither owns alone; Company → Subscription, the Partner Hub and the billing job. |
| `apps/web/src/lib/reseller-work.ts` | 3 | A reseller's daily work (migration 114, guards G26 part 6 and G27): a client company nobody is in yet, its package, add-ons and people requests, which join a partner and a company; Partner Hub, Company → Team and Subscription. Never a figure of the books. |
| `apps/web/src/lib/new-company.ts` | 2 | A new company before anyone is in it: its settings, accounts and a free short name. |
| `apps/web/src/lib/support-links.ts` | 1 | Support partners (migration 107, guard G27): the directory, invitations and links between a company and a partner, which neither owns alone; Company → Support partner, the Partner Hub and the housekeeping. |
| `apps/web/src/lib/support-tickets.ts` | 1 | Support tickets (migration 107, guard G27): read and written by the company, its support partner and BookOne; each read is limited to what that side may see. |
| `apps/web/src/app/actions/documents.ts` | 2 | The receipt for a payment of a marketplace order (migration 120): the payment, which joins a customer's order and the provider's invoice, is read before the provider's company is entered; the posting itself runs in that company. Not used by any other document action. |
| `apps/web/src/lib/marketplace.ts` | 1 | The services marketplace (migration 120, guard G28): listings, categories, provider set-up, gateways and settings, which no company owns; `/services`, the Partner Hub and Control Room → Marketplace, each limited to what that side may see. |
| `apps/web/src/lib/service-orders.ts` | 1 | Marketplace orders (migration 120, guard G28): an order joins a customer company and a provider, so neither owns it alone; each read and write starts from the viewer's side. |
| `apps/web/src/lib/service-books.ts` | 1 | The books of a marketplace order (migration 120): reads the order and links the documents posted by the ordinary actions in the provider's or the customer's own company. |
| `apps/web/src/lib/service-fees.ts` | 1 | BookOne's marketplace fee statements (migration 120, guard G28): they belong to BookOne and a provider; Control Room, Hub → Payouts and the daily job. |
| `apps/web/src/lib/server-monitor.ts` | 1 | Measuring BookOne itself once a minute (migration 122): requests and server values of no company. Never an address, a company or an amount. |
| `apps/web/src/lib/server-status.ts` | 1 | Control Room → Server (migration 122): the measurements, warnings, limits and their emails, which belong to BookOne (super admin only; the warnings are looked for by the measuring itself). |
| `apps/web/src/lib/service-tell.ts` | 1 | Who is told about a marketplace order (migration 120): the owners and admins of the customer, the provider's members and BookOne's operators. |
| `packages/auth/src/auth.ts` | 1 | Better Auth's own tables (sign-in, sessions). |
| `packages/auth/src/create-login.ts` | 8 | Makes a login or sets its password in the sign-in tables. |
| `packages/auth/src/legacy-login.ts` | 7 | Moves an old login to the new sign-in; the company is not known yet. |
| `packages/auth/src/session.ts` | 3 | A new person's first workspace; and a person whose access to a client company ended goes back to its own (access grants, migration 106). |
| `packages/auth/src/two-factor.ts` | 1 | Two-factor sign-in (authenticators, recovery codes, confirmed sessions): sign-in tables of no company, read before a company is known. |
