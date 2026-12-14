# Partner programme: referrers, support partners, resellers and the services marketplace (roadmap item 12)

> Owner instruction 2026-12-14: "pls implement detailed design doc for this. highly detailed without missing anything." Goal: more BookOne sales and a community around BookOne that earns at several levels. People who bring a customer earn commission. Firms with their own clients give first-line support, or resell BookOne. Partner firms sell their services to BookOne customers from inside BookOne, paid directly to the partner.
> Status: design, not built. Owner decisions in section 29 (D1–D4, 2026-12-14); open questions, each with a recommended default, in section 30.
> Golden: proposed new golden company GC-014 "BookOne platform" (section 25.4). It covers subscription invoices and payments, commission accruals, withholding tax on payouts, clawbacks and marketplace fee invoices, all posted in BookOne's own company. A customer's books gain no new posting: a marketplace purchase arrives as an ordinary purchase bill the customer confirms.
> Not legal or tax advice. Section 20 lists the laws this design is built to respect. BookOne's business-law and accounting/tax partners confirm each point before release P1 goes to production.

## 1. What it is

Four partner roles, run from one **Partner Hub**:

| Role | What the partner does | How the partner earns | Who pays whom |
|---|---|---|---|
| **Referrer** | Introduces a company that becomes a paying BookOne customer | A commission on what the customer pays BookOne, **for as long as the customer stays and pays** (D1) | BookOne pays the referrer from its own revenue |
| **Support partner** | Gives its clients first-line help (setup, training, "how do I…") and escalates to BookOne | A support share of what the client pays BookOne, plus whatever support fee it charges the client itself | Client pays BookOne; BookOne pays the share. Client pays the partner's own fee to the partner directly |
| **Reseller** | Sells BookOne to its clients and bills them itself (D2: both support and reseller models) | The difference between its own price and BookOne's wholesale price | Client pays the reseller; the reseller pays BookOne wholesale |
| **Service provider** | Sells its services (accounting and tax, legal, import, digital marketing and web, managed IT, hardware) to BookOne customers through the marketplace | Its own price. BookOne earns a platform fee from the provider | Customer pays the provider directly. **BookOne never receives or holds the customer's money** (D3, agent model). The provider pays BookOne's fee on a monthly statement |

One partner organisation may hold several roles. The accounting and tax firm could refer customers, support them and sell bookkeeping. Every role is approved separately, has its own terms and is shown separately in the Hub.

What it does for BookOne:
- **More sales.** Every partner is a sales channel. Recurring commission keeps referrers caring about customers who stay.
- **Lower support cost.** First-line questions go to support partners and resellers.
- **More value per customer.** The services customers need sit next to their books.
- **A moat.** A marketplace invoice lands in the customer's books by itself, and partners run their own books in BookOne.
- **Community.** Certified partners, a directory, an academy and tiers.

## 2. What is there today (2026-12-14, v2.67.0)

- **Companies and plans.** `tenants.plan` (`starter`, `growth`, `pro`) is a label set in Control Room. There is **no subscription billing**: no prices, invoices, payments or dunning in the platform. Commission depends on what a customer pays, so platform billing is foundation work (section 6).
- **People and access.**
  - `users` and `tenant_memberships` (role, `primary_role_id`, status).
  - Jobs and permissions from `ACCESS_CONTROL_DESIGN.md` (`tenant_roles`, `tenant_role_permissions`, `tenant_membership_roles`, `tenant_membership_scopes` for brand and location scope, invites).
  - The access design already rules that a platform role never adds tenant permissions, and that opening a customer company from Control Room (impersonation) is out of v1. The roadmap keeps "Switcher / impersonate for support (careful)" as a P2 item. This design replaces that item with access grants (section 8): BookOne's own support staff use the same grants as any partner.
- **Audit.** `audit_log` (per company) and `platform_audit_events` (Control Room actions).
- **Control Room** (`/control-room`): companies, modules, access, AI, audit, expert reviews, health check.
- **AgentBridge.** OAuth 2.1 with PKCE, consent screens and scoped tokens for outside AI clients. Its consent and scope-intersection pattern is reused for partner API access later (section 26).
- **Withholding tax** (`WITHHOLDING_TAX_DESIGN.md`). Per-supplier rate, monthly threshold and certificate. BookOne's own company uses it for commission payouts.
- **Expert certification** (`EXPERT_CERTIFICATION_DESIGN.md`). Qualified outside reviewers with qualifications on record. Partner certification follows the same pattern.
- **Payments.** Item 8 (`ECOMMERCE_SETTLEMENT_DESIGN.md`, card gateways and settlement) is designed, not built. Brand websites (item 11) take cash on delivery and bank transfer. No gateway is integrated yet.
- **Not present:** two-factor sign-in, outgoing email and SMS, a public directory, a background job for platform-wide money runs. Each is foundation work in this design.

## 3. Principles

1. **The customer owns its company and its data.** No partner, reseller or BookOne staff member sees a customer's books without a grant the customer gave (section 8). A reseller cannot lock a client in: the client can always move to direct billing and keep everything.
2. **BookOne never holds anyone else's money** (D3). Customers pay service providers directly. BookOne collects only its own money: subscriptions, wholesale fees and platform fees. It pays out only its own money: commissions and support shares. This keeps BookOne outside payment-service rules and keeps marketplace sales out of BookOne's turnover.
3. **One level of commission, earned only on real sales** (section 20.1). No joining fees and no pay for recruiting people. No override on what someone else's recruits sell. One exception: a partner organisation is paid for sales its own employees make, because that is one partner.
4. **BookOne's books are kept in BookOne.** BookOne (the company) is a company on its own platform, the **platform billing company**. Subscription invoices, commission accruals, payouts, withholding tax and platform fees post there through the ordinary posting paths, so every existing CoreGuard check covers them too.
5. **Every money record is append-only.** Commission, payout and fee records are never edited. A correction is a new entry with a reason. Four eyes for manual adjustments.
6. **Who is who is always shown.** Every screen, invoice and message says whether it comes from BookOne or from a named partner. Partners never appear to be BookOne, and BookOne never appears to give a partner's professional advice.
7. **Settings, with recommendations as defaults.** Rates, windows, hold periods, durations and limits are versioned programme terms in Control Room (section 9.2). Nothing is hard-coded.
8. **One login.** One person can be a customer's staff member and a partner's staff member with the same account, switching context explicitly.
9. **Vetted partners only.** Identity, registration, licences and agreements are checked before a role goes live. Documents with expiry dates are re-checked.
10. **Privacy by design.** Collect the least, keep it for the shortest time and log every access. A grant ends on its own.
11. **Fail closed.** If a grant, a payment confirmation or a terms acceptance cannot be verified, the action is refused and shown as waiting. It never goes ahead on trust.
12. **Plain words.** The same calm screens and plain English as the rest of BookOne (UI rule book). Sinhala and Tamil come later, from strings built ready for them.

## 4. Who is who

| Term | Meaning |
|---|---|
| **Partner organisation** (`partner_orgs`) | A person (kind `individual`) or a business (kind `business`) in the programme. BookOne's own support team is also a partner organisation, kind `bookone`, so its access follows the same rules |
| **Partner member** | A user who works for a partner organisation, with a Hub role: **owner**, **admin**, **agent** (handles clients, tickets and orders), **finance** (payouts, statements, payment confirmations) |
| **Role** | Referrer, support partner, reseller, service provider. Each is approved separately (`partner_roles`) |
| **Customer company** | A BookOne company (tenant) that subscribes to BookOne |
| **Client** | A customer company linked to a support partner or reseller (`partner_client_links`) |
| **Attribution** | The record that a customer company was brought by a referrer (`referral_attributions`). It decides who earns commission |
| **Grant** | A customer company's permission for a partner to see or do named things in its books, for a stated purpose and time (`access_grants`) |
| **External membership** | The membership a grant creates for a partner member in the customer company (`tenant_memberships.kind = 'external'`). It exists only while its grant is active |
| **Platform billing company** | BookOne's own company on BookOne (`PLATFORM_BILLING_TENANT_ID`), where BookOne's revenue, commissions and fees are booked |
| **Programme terms** | The versioned rules and rates of a role (`programme_terms`). An attribution, link or order keeps the version it started under |
| **Operator** | A BookOne staff member using Control Room |

## 5. Architecture: one platform, a separate Hub app

### 5.1 The decision

**A separate app, not a separate system.**

| Option | Verdict |
|---|---|
| Partner features inside the ERP (`apps/web`) | No. Partners are different users with different work. Mixing their menus into the ERP confuses both, and a partner screen bug would sit next to customer books |
| **Separate app `apps/partners` on the same platform and database** (chosen) | Yes. Own address (`partners.bookone.lk`; staging `partners.clossyan.com`), own menu and branding. Same login (one person, one account), same platform data (subscriptions, payments, companies), same access engine. Partners reach customer books through the ERP's own access rules, never through a second door |
| A separate system with its own database | Not now. Two copies of companies, people and payments would have to be kept in sync, and every sync is a place to lose money or leak data. Revisit only when a trigger in 5.4 fires |

The same pattern as the brand websites (`apps/storefront`): a separate app, one platform.

### 5.2 Where things live

- **Platform tables** (new, section 15). They are not owned by one customer company: partner organisations, members, roles, terms, attributions, commission ledger, payouts, client links, grants, tickets, listings, orders, statements.
  - Row-level security uses `app.current_partner_id` for Hub sessions: a partner sees only its own rows.
  - The ERP reads only what a customer company needs about itself (its own grants, its own orders, its own support partner), filtered by `app.current_tenant_id`.
  - Control Room reads all of it through the existing platform-admin path. Every operator action is in `platform_audit_events`.
- **Customer books** stay in tenant tables under tenant row-level security. A partner member reaches them only through an **external membership** with a live grant (section 8). The ERP's existing permission checks then apply unchanged.
- **BookOne's own books** live in the platform billing company. The platform posts there through the same `createCommercialDocumentWithUser` / ledger-core paths as any company, run by a system user of that company.
- **Partner books.** A service provider runs its own company on BookOne (required for selling in the marketplace, section 12.6). Its marketplace sales become sales invoices there, in its own numbering.

### 5.3 Moving parts

| Part | Where | What it does |
|---|---|---|
| Partner Hub | `apps/partners` (Next.js, same stack as `apps/web`) | All partner screens (section 16.2) |
| ERP partner screens | `apps/web` | Services, Access, Support partner, Invite and earn, Get help (section 16.1) |
| Control Room additions | `apps/web/src/app/control-room` | Partners, terms, runs, marketplace review, disputes, L2 support (section 16.3) |
| `packages/partners` (new) | shared | Pure rules: attribution, commission maths, grant validity, order state machine, fee maths. Unit-tested without a database, like `packages/commerce` |
| Worker jobs | `apps/workers` | Monthly commission and support-share run, release of held commission, payout run file, grant expiry, ticket SLA timers, fee statements, document-expiry reminders (section 22) |
| Notifications | new `packages/notify` | Email first, SMS later. Templates, an outbox table and retries (section 17) |
| Gateway adapters | `packages/commerce` later, shared with item 8 | Checkout on a provider's own merchant account; verification of payment notifications with the provider's own secret (section 12.5) |

### 5.4 When a separate system (or company) would be right

Any one of these would trigger a review:

- Marketplace volume grows into a business of its own, with its own staff, profit and loss, and regulator conversations.
- A regulator or bank asks for marketplace activity to sit in a separate legal entity.
- BookOne decides to collect money for partners after all. That is against D3; it would need a payment licence or a licensed partner, and a separate company to contain the risk.
- Partner Hub load affects ERP performance even after the scaling steps in section 22.

Until then, one platform. If the split comes, the platform tables move with their own database role first; the boundary in 5.2 is drawn so that this is a move, not a rewrite.

## 6. Foundation F1: platform billing

Commission is a share of what a customer actually pays, so BookOne must first record what each company is charged and pays.

### 6.1 What it records

- **Plans and prices** (`platform_plans`, `platform_prices`). Plan code, module bundle, monthly and yearly price, VAT treatment, currency LKR. Prices are versioned and never edited: a new price starts on a date.
- **Subscriptions** (`platform_subscriptions`). One per customer company:
  - plan, price version, period (monthly or yearly), status (`trial`, `active`, `past_due`, `paused`, `cancelled`);
  - **billing owner**: `direct` (the company pays BookOne) or `reseller` (a reseller pays wholesale, section 11);
  - trial end, current period start and end, cancel-at-period-end flag;
  - discounts (referral welcome discount, promotions) as separate rows with start and end.
- **Platform invoices** (`platform_invoices`). One per company per period (or one per reseller per month).
  - The invoice **is** a sales invoice in the platform billing company. The row links to that `business_documents` row; numbers, VAT and posting come from the ordinary sales path.
  - Each invoice line names the company and the plan or module, so a reseller's monthly invoice still shows each client.
- **Platform payments** (`platform_payments`). Linked to the payment recorded in the platform billing company. Method (bank transfer, card through BookOne's own gateway account, cheque), received date, **cleared date** (money actually in BookOne's bank), and refunds and chargebacks as separate rows.
- **Dunning.** Reminders at 3, 7 and 14 days. `past_due` after 14 days. Read-only after 30 days: the company can still see and export everything but not post. Suspended after 60 days. Each step is a setting. A suspended company's data is never deleted by dunning.

### 6.2 What counts toward commission (the commissionable amount)

For each cleared payment:

- **counts:** the plan and module amounts, after discounts, **excluding VAT**;
- **does not count:**
  - VAT and other taxes;
  - pass-through costs (SMS, AI usage billed at cost, payment fees passed on);
  - hardware;
  - marketplace orders (never BookOne revenue);
  - set-up fees BookOne pays a third party for;
  - credit notes;
- **refunds and chargebacks** reduce it after the fact (section 9.7).

The rule is in one place (`packages/partners/commissionable.ts`) and has its own tests. It is a programme-terms setting with this as the default.

### 6.3 Flows

- **Sign-up.** Trial (14 days, setting) → plan choice → first invoice → payment → `active`. A referral code entered at sign-up is kept (section 9.3).
- **Upgrade or downgrade.** Takes effect at once (upgrade, prorated) or at period end (downgrade, setting). The commissionable amount follows what is actually paid.
- **Cancel.** At period end by default. Data stays readable for 90 days, then the company may be archived (existing tenant archive) after notices.
- **Pause.** Seasonal businesses: up to 3 months a year (setting) at a reduced read-only rate or free. Paused months earn no commission because nothing is paid.

### 6.4 Why build it in BookOne

BookOne invoices itself in BookOne. The platform billing company is a showcase and a test bed. VAT returns, withholding certificates, bank reconciliation and CoreGuard all work on BookOne's own revenue from day one.

## 7. Foundation F2: partner registry and onboarding

### 7.1 Application

1. **Apply** at `partners.bookone.lk/apply`, or from the ERP: "Invite and earn" (referrer) or "Become a partner".
   - Choose roles.
   - **Individual:** name, NIC, phone, address.
   - **Business:** registered name, business registration number, tax identification number (TIN), VAT number if registered, address, contact person.
2. **Verify the person.** Email and phone verified. **Two-factor sign-in turned on** (TOTP app or SMS one-time code). Required for every partner member before any role goes live (section 19).
3. **Documents** (stored privately in object storage, section 19.4):
   - NIC or passport for an individual;
   - business registration certificate for a business;
   - for service providers, the licence of the profession (attorney-at-law enrolment, CA Sri Lanka / CIMA / ACCA membership, import agent registration where required);
   - professional indemnity insurance where the category requires it (section 12.10).
4. **Bank account for payouts and payments.** Account name, bank, branch, number.
   - Must be in the partner's own name (individual or business). A bank letter or statement header is uploaded as proof.
   - No deposit is taken and no test amount is sent.
5. **Agreements.** The partner agreement and each role's terms, shown in full, version-stamped, accepted electronically (who, when, from where, the hash of the text; section 20.6).
   - Service providers also sign the data processing agreement (section 20.2) and the marketplace terms.
   - Lawyers and accountants confirm their professional rules allow the fee model of their category (section 12.10).
6. **Review by BookOne** (Control Room → Partners → Applications):
   - checklist per role, decision with reason;
   - partners in a regulated profession need a second operator to approve;
   - outcomes: approved, needs more information, refused.
7. **Activation.** Role goes live. The referrer gets its codes. Support partners and resellers must pass certification (section 23.2) before clients can choose them. Providers' listings go to review (section 12.2).

### 7.2 Partner statuses

`applied` → `active` → (`suspended` ↔ `active`) → `terminated` (final).

- **Suspended:**
  - no new attributions, clients or orders;
  - existing grants stay but cannot be widened;
  - commission keeps accruing but is not paid out until the suspension is resolved, unless the suspension is for fraud (section 9.8).
- **Terminated:**
  - every grant ends at once;
  - clients are moved (sections 10.7 and 11.6);
  - listings are removed;
  - open orders follow the dispute and cancellation rules;
  - released commission is paid unless terminated for fraud or as the terms say.

Each role also has its own status, so a provider can be suspended from the marketplace and still refer.

### 7.3 Tiers

Silver, Gold and Platinum per role. Tiers are earned by **sales and quality**, never by recruiting people:
- **referrers:** paying customers brought in;
- **support partners:** active clients, satisfaction and service-level performance;
- **providers:** completed orders and ratings.

Tiers give higher directory placement, badges, academy access and, if the owner wants, a higher rate on **new** attributions (a terms version per tier). The defaults keep one rate per role (open question Q4).

### 7.4 Partner members

- The owner invites colleagues by email; each must turn on two-factor sign-in.
- Roles: owner (everything, including bank details and agreements), admin (everything but bank details and ownership), agent (clients, tickets, orders, grant requests), finance (earnings, payouts, statements, payment confirmations).
- When a member leaves, the admin removes them. Every external membership and session of that member ends at once. Removal is in the partner's audit and in each affected customer's access log.

### 7.5 Edge cases

- **The same person applies as an individual and as part of a business.** Both are allowed. Self-referral rules (9.8) look at both.
- **A BookOne employee or contractor applies.** Not allowed as referrer or provider while employed (conflict of interest); flagged by email domain and by the operator list.
- **A partner changes its legal form** (sole proprietor → company). Transfer to a new partner organisation, with operator approval. Attributions and links move with a recorded reason. Payouts go to the new entity from the transfer date.
- **A partner organisation is sold or merged.** As above, with the new owner's KYC and agreements. Clients are told and may choose another partner.
- **An individual partner dies.** Released commission is paid to the estate on proof (death certificate and letters of administration or probate). Attributions end at the date of death unless the terms allow a nominated successor (open question Q9).
- **Documents expire** (insurance, licence). Reminders at 60, 30 and 7 days. At expiry the affected role is suspended automatically until renewed.

## 8. Foundation F3: access grants (who can see my books)

The most sensitive part of the design. Every partner action in a customer's books goes through a grant.

### 8.1 What a grant is

A grant row says:

- **customer company** (tenant) and **partner organisation**;
- **members**: all agents of the partner, or named members;
- **purpose**:
  - `ticket` (a support ticket);
  - `order` (a marketplace order);
  - `engagement` (an ongoing service, such as monthly bookkeeping);
  - `support` (the support partner's standing access, if the client allows it);
  - `reseller_admin` (users and billing only, no books);
  - `bookone_support` (BookOne's second line);
  - and the id of that ticket, order or engagement;
- **job**: a job from the access catalogue (Viewer, Accountant, Sales, a custom job), plus optional brand and location scope from `tenant_membership_scopes`. Write access is shown in red and needs an extra tick;
- **start and end**. Defaults: ticket 7 days, order until the order is accepted plus 7 days, engagement 12 months (renewable), support 12 months (renewable), reseller admin while the reseller link lasts, BookOne support 3 days. Maximums are settings;
- **status**: `requested` → `active` → `revoked` or `expired` (both final); or `requested` → `declined` (final);
- **who requested** (a partner member or the system) and **who granted** (a member of the customer company with `team.write`, the owner or an admin).

A grant never changes. Widening the job, the scope or the time is a **new** grant; the old one is ended or left to expire.

### 8.2 How it becomes access

1. When a grant becomes `active`, the platform creates an **external membership** for each named partner member in the customer company: `tenant_memberships.kind = 'external'`, `grant_id` set, the grant's job as primary role, the grant's scopes.
2. The ERP's normal checks (`assertPermission`, module ceilings, scopes) then apply. A partner cannot do more than the job allows, and never more than the company's modules allow.
3. Every request in an external membership **re-checks the grant** (status active, now within start and end, member still active in the partner organisation, partner organisation not terminated). If the check fails, the session ends and the user sees "Your access to {company} has ended".
4. When the grant ends (revoked, expired, ticket closed, order accepted plus grace, partner member removed, partner terminated), the external membership is ended in the same transaction.

### 8.3 What the partner sees in the ERP

- The partner opens a client from the Hub: Clients → Open books. The ERP opens that company in the partner member's external membership.
- A permanent banner, which cannot be dismissed: **"You are in {Company}'s books as {Partner}. Access: {job}, until {date}. Everything you do is recorded."**
- Write actions also show a small "{Partner} acting for {Company}" line on the confirmation.
- Documents and entries made in an external membership carry the partner member and partner name in their audit trail (`audit_log.via_grant_id`).

### 8.4 What the customer sees

**Company → Access** ("Who can see my books"):

- active grants: partner, members, job, purpose, ends;
- requests waiting for approval;
- past grants;
- an **access log**: every page opened and every change made under a grant, filterable by partner and date;
- **Revoke** next to each grant (one click, confirmed, takes effect at once);
- notifications: a new request, a grant starting, a grant ending in 3 days, every write action by a partner (setting: instant or a daily summary).

### 8.5 Requests and approvals

- A partner agent requests access from a ticket, an order or a client page.
  - The request shows the purpose, the job, the scope, the length and a plain-words summary of what the job can do.
  - Writing jobs also list the riskiest things they allow.
- The request goes to the customer's owners and admins (in-app and email).
  - They can approve as asked, approve with a narrower job or shorter time, or decline with a reason.
- **Sensitive jobs need the owner.** Any job with `team.*`, settings writes, period unlock, deletion, or bank and payment writes can only be approved by an owner. The approval screen says so and needs the owner to retype the company name.
- An unanswered request expires after 7 days.

### 8.6 BookOne's own support

BookOne's second line is the partner organisation of kind `bookone`. It requests grants like anyone else (purpose `bookone_support`), from an escalated ticket.

**Emergency access** is for cases where the customer cannot sign in to approve (for example a locked-out owner) and the request is verified by phone. Two operators approve in Control Room, the grant is read-only and lasts 24 hours at most, and the customer is told at once and at every sign-in until they acknowledge it. This replaces the roadmap's "impersonate for support" item.

### 8.7 Limits

- **External memberships do not count against the plan's user limit** (D4). Each company has a cap on active external memberships (default 10, setting) so the rule cannot be used to avoid paying for users.
- A partner member can hold external memberships in many companies, one per company.
- External members never see or change: the company's subscription and payment method, the owner list, other partners' grants, the access log (except their own actions), or danger-zone actions. These stay with the company's own owners even if a job would otherwise include them.

### 8.8 Edge cases

- **The customer revokes while the partner is mid-way through an entry.** The next request fails and nothing half-posts: posting is one transaction. The partner sees the ended-access page. Unsaved form data is lost; the partner agreement covers this.
- **Two grants overlap** (a ticket grant and an engagement grant). The membership uses the wider job while both are live. When one ends, it falls back to the remaining one, re-computed in the same transaction.
- **The customer company is suspended for non-payment.** Grants stay but act read-only (the company is read-only for everyone).
- **The partner member is also a staff member of the customer.** Their own membership and the external one are separate. The ERP asks which one to use when they open the company, and the banner shows which.
- **A grant is requested for a module the company does not have.** Refused at request time, with the reason.
- **A company has no owner who can approve** (owner left). Existing owner-recovery process first; a grant cannot be approved until an owner exists.
- **Clock skew.** Start and end are checked against database time, never the browser's.

## 9. Programme A: referrals and commission

### 9.1 Who can refer

- Anyone approved as a referrer: an individual, a business, an existing customer, or another partner.
- Existing customers can join from the ERP (user menu → **Invite and earn**) with their existing login.
- They still give their NIC or business registration number and bank details, accept the terms and turn on two-factor sign-in before any payout.
- There is **no fee to join** and nothing to buy (section 20.1).

### 9.2 Programme terms (Control Room → Programme terms)

Versioned. A new version applies to **new** attributions from its start date. An existing attribution keeps the rate it started with, unless the terms say otherwise and notice is given (section 20.6, open question Q2).

| Setting | Default (recommendation) | Notes |
|---|---|---|
| Referral commission rate | **15 %** of the commissionable amount (6.2) | Lifetime (D1), so the rate is set lower than a 12-month programme would be |
| Commission lasts | **For as long as the customer company pays** (D1) | Ends only when the customer stops paying for good, or for the reasons in 9.9 |
| Welcome discount for the referred company | 20 % off the first 3 paid months | Reduces the commissionable amount, because commission is on what is actually paid |
| Attribution window (link) | 90 days from the click | |
| Registered lead valid for | 90 days, renewable once with evidence of contact | |
| Hold before commission is payable | 45 days after the payment cleared | Covers the refund window and most card chargebacks |
| Yearly plans | Commission accrues when paid, released in 12 monthly parts | Limits clawback risk on yearly refunds |
| Minimum payout | LKR 5,000; smaller balances roll over | |
| Payout day | The 10th of each month, for amounts released by the end of the previous month | |
| Win-back | A company that left more than 12 months ago may be attributed again | Before that, it returns to its old attribution or to none |
| Same owner's other companies | Attributed to the same referrer if opened within 12 months of the first paid invoice | Multi-company owners |
| Total partner share cap per customer | 35 % of the commissionable amount (referral and support share together) | Protects margin on lifetime commission |

### 9.3 Attribution: who brought this company

A company is attributed to **at most one referrer**. Sources, strongest first:

1. **Registered lead.** Before the company signed up, the referrer registered it in the Hub with business name, registration number or phone, contact person and notes, and the lead is still valid.
   - Matched on registration number (exact), or on verified phone plus name similarity checked by an operator.
   - The first valid registration wins.
2. **Referral code entered at sign-up**, or on Settings → Subscription before the first payment.
3. **Referral link.** The last referral link clicked within 90 days before sign-up, stored in a first-party cookie and kept with the sign-up.

Rules:

- **Locks at the first cleared payment.** Until then, a stronger source can replace a weaker one.
  - After the lock, only an operator can change it: a dispute (9.10) or fraud (9.8).
- **The customer sees who referred it** on Settings → Subscription ("You joined through {Partner}").
  - Within 30 days of the first payment it can say "I wasn't referred by them", which opens a dispute.
- **Not attributable:**
  - a company whose registration number belongs to a company that paid BookOne in the last 12 months;
  - a company created by a user who is already an owner of a paying company (it follows "same owner's other companies");
  - a company of the referrer itself (9.8);
  - a reseller's client (the reseller earns its margin instead; 11.4);
  - a company created by BookOne staff for a customer, unless an operator records a referral with evidence.
- **Manual attribution.** An operator may attribute with evidence (an email introduction, for example). The reason and evidence are kept, and a second operator approves.

### 9.4 How commission is earned

Every cleared platform payment of an attributed company:

1. **Accrue.**
   - Commission = commissionable amount × rate, half a cent up (`coreguard.half_up_share`, the same rounding as everywhere else).
   - Recorded with: the attribution, the payment, the basis, the rate, the terms version, `accrued_at`.
2. **Release** at the payment's cleared date plus the hold (45 days). For yearly plans, one twelfth each month.
3. **Pay** in the next payout run (9.6).

Customer payment events and their effect:

- **Plan change:** commission follows what is actually paid.
- **Unpaid invoice:** nothing accrues until it is paid. A late payment accrues when it clears.
- **Pause:** nothing paid, nothing earned. Commission resumes with payments.
- **Cancellation:** commission stops with the last paid period. If the company returns within 12 months, commission resumes for the same referrer.
- **Billing moves to a reseller:** the attribution ends from that date (the reseller's margin replaces it). Recorded as the end reason `moved_to_reseller`.

### 9.5 Running in BookOne's books (platform billing company)

The monthly worker job does three things:

1. **Commission run.** Accrues for every payment that cleared in the month (idempotent per attribution and payment) and releases what reached its hold date.
2. **Booking.** Posts one entry per partner per month in the platform billing company:
   - commission expense Dr, commissions payable Cr (accrual basis);
   - support shares the same way, in their own accounts.
3. **Payout run** on the 10th:
   - lists every partner with a released balance of at least the minimum, an active payout account and accepted current terms;
   - withholding tax is worked out by BookOne's own withholding feature (the partner is a supplier party in the platform billing company with its rate and threshold);
   - an operator reviews and approves; a second operator approves runs above LKR 1,000,000 (setting);
   - BookOne's bank file is produced (CEFTS/SLIPS format of BookOne's bank);
   - after the bank confirms, the run is marked paid with the bank reference;
   - posted as: commissions payable Dr, bank Cr, withholding tax payable Cr;
   - withholding certificates come from the existing feature.

A **commission statement** per partner per month shows each customer (named only if the customer agreed, otherwise "Customer #1234"; see 9.11), each payment, basis, rate, commission, releases, clawbacks, withholding, net paid. It is PDF and CSV in the Hub.

### 9.6 Payouts

- Only to the partner's verified account in its own name. Changing bank details:
  - needs two-factor confirmation and a new proof document;
  - pauses payouts for 7 days (setting) to defeat account takeover;
  - emails the old and new contacts.
- **Withholding tax:**
  - the rate and threshold are data on the supplier party in BookOne's company (company data, not code);
  - BookOne's accounting partner confirms which category commission falls under and the current rate;
  - the design default follows `WITHHOLDING_TAX_DESIGN.md`: resident individuals above the monthly threshold.
- **VAT-registered partners** issue a tax invoice to BookOne for their commission.
  - The Hub generates a draft invoice in the partner's details for the partner to issue.
  - If the partner runs its own company on BookOne, the draft lands there as a sales invoice to confirm.
  - Payout waits for the invoice reference.
  - Self-billing (BookOne issuing the invoice on the partner's behalf) only if the Inland Revenue Department allows it (open question Q7).
- **Failed transfers** (closed account, name mismatch) return to the balance, the partner is told, and payouts pause until details are fixed.

### 9.7 Clawback

- A refund or chargeback of a payment that already earned commission creates a **clawback** of the same share.
- Before release, the accrual is reduced. After payout, the clawback is netted against future commission.
- A negative balance older than 6 months:
  - BookOne may ask for repayment if above LKR 25,000;
  - below that it is written off with a reason;
  - fraud cases always go to repayment and termination.
- A clawback never goes beyond what that payment earned.

### 9.8 Fraud rules

Checked automatically at attribution and before every payout. Anything matched goes to **Control Room → Fraud review**.

- **Self-referral:** the customer company's owner or any member is a member of the referrer; or the same NIC, registration number, TIN, phone, email domain (for non-public domains), bank account or card fingerprint as the referrer. Self-referral is refused; a near-match is held for review.
- **Shell companies:** a referred company with no activity beyond paying (no documents, no logins by anyone but one user) across its first 3 months is flagged. A pattern across one referrer's companies holds its payouts.
- **Paying for its own referrals:** the referred company's subscription paid from the referrer's card or bank account. Refused.
- **Coupon stacking:** the welcome discount does not combine with other promotions unless the promotion says so.
- **Spam and false claims:** complaints about a referrer's marketing (false promises, spam, misuse of the BookOne name) go to review under the code of conduct (23.4).
- **Fraud outcomes:**
  - commission on the affected attributions is voided (clawback with reason `fraud`);
  - payouts are held;
  - the partner is suspended or terminated;
  - repayment is requested.

### 9.9 When commission ends

- The customer company stops paying for good (cancelled and not back within 12 months) or is closed.
- The customer moves to a reseller (9.4).
- The referrer is terminated:
  - for fraud or a serious breach, nothing more is earned and unpaid amounts are voided as the terms allow;
  - for any other reason (the referrer leaves the programme of its own accord), commission **continues for as long as the customer pays**, which is the promise of D1, provided the referrer keeps valid payout details and accepts terms updates (open question Q2).
- The referrer fails the conditions for 24 months (no valid payout details, terms not accepted). Accrued amounts stay owed; what happens after that is a legal question (open question Q8). BookOne never forfeits money without the lawyer's sign-off.
- A dispute moves the attribution to another referrer from the date decided.

### 9.10 Disputes about attribution

- **Who can dispute:** the customer (not referred), another referrer (claims a stronger source), or the referrer (company signed up without the code).
- **Evidence:** registered lead, emails, messages, the sign-up record.
- **Decision:** an operator decides within 14 days (setting), with the reason recorded. Commission already paid stays paid, unless fraud; the new attribution earns from the decision date.
- Shown in the Hub and in Control Room → Attributions.

### 9.11 Privacy of referred customers

- The referrer sees only that a company it referred is in trial, paying or cancelled, and what it earned. **It never sees the customer's books** unless it also holds a grant.
- The customer's name is shown to the referrer only if the referral came from a registered lead or a code the referrer gave them, since they know each other. Otherwise it shows a number. The customer can hide its name (Settings → Subscription).

### 9.12 User flows

**Referrer**

1. Join (7.1) → Hub → **Referrals**.
2. **Links and codes:** a default code (e.g. `KASUN15`), extra codes per campaign, QR codes, a link builder for UTM tags. Copy and share buttons for WhatsApp, Facebook and email.
3. **Register a lead:** name, registration number or phone, contact person, notes. Duplicate check: "This business is already registered by another partner" (no details shown) or "already a BookOne customer".
4. **Track:** a funnel (clicks → sign-ups → trials → paying → cancelled) and a list of referred companies with status, start date and earned to date.
5. **Earnings:** accrued, held (with release dates), payable, paid. The next payout date and amount.
6. **Payouts:** history, statements (PDF and CSV), withholding certificates.
7. **Disputes:** open a dispute, upload evidence, follow it.

**Referred company**

1. Arrives by link (cookie) or enters a code at sign-up ("Have a referral code?").
2. Sees the welcome discount on the plan screen and on its invoices ("Welcome discount from {Partner}'s referral").
3. Settings → Subscription shows "You joined through {Partner}", with "Not right?" for 30 days and "Hide my name from my referrer".

**Operator**

- Control Room → Partners → Referrals: attributions, disputes, manual attributions (four eyes).
- Fraud review queue.
- Commission runs: preview, approve, post.
- Payout runs: review, approve (four eyes above the limit), download the bank file, mark paid with the bank reference, handle returns.

### 9.13 Edge cases (referrals)

- **The customer pays one invoice in two parts.** Each cleared part accrues separately.
- **Overpayment.** Only the part applied to an invoice counts. Credit balances count when applied.
- **A payment is cleared, then bounces (cheque).** Clawback, as for a refund.
- **The referrer refers a company that later becomes a partner.** Fine. The new partner's own referrals are its own; no override goes to the first referrer.
- **The customer changes its legal entity** (sole proprietor becomes a company, new registration number), with BookOne moving the subscription. The attribution moves with the subscription; an operator records it.
- **Two companies merge into one BookOne company.** The surviving company's attribution stands; the other ends with reason `merged`.
- **The terms change while a dispute is open.** The decision applies the terms version of the winning attribution.
- **Partner rate tiers rise.** New attributions only. Existing ones keep their rate (the attribution stores it).
- **Currency.** LKR only. Foreign-currency subscriptions wait for item 9; the commissionable amount is the LKR amount BookOne booked.
- **Rounding drift.** Each accrual is rounded once. Statements add rounded accruals, never a recomputed total.

## 10. Programme B: support partners

### 10.1 What a support partner does

First-line support for its clients: setup, data import, training, "how do I…", checking entries. It escalates to BookOne (second line) anything that is a BookOne fault, a bug, a data problem or a question it cannot answer. It is not BookOne and must not say it is.

### 10.2 How a client gets a support partner

- **The client chooses** in Company → Support partner (a directory filtered by district, language, industry and tier), or accepts an invitation from a partner ("{Partner} would like to be your support partner").
- **The partner registers a client lead**, like a referral lead. A company that signs up from it is offered that partner first.
- **One active support partner per company.** A client may also keep separate service providers for marketplace orders.
- **Changing partner.** Takes effect from the next billing period. The old partner is told; its standing support grant ends at the switch. Open tickets are handed over or closed.
- **No partner chosen.** Help goes to BookOne directly (today's behaviour).

### 10.3 Support share

| Setting | Default | Notes |
|---|---|---|
| Support share | **20 %** of the client's commissionable amount while the link is active | Paid like commission (9.4–9.7) in its own account and statement lines |
| Quality gate | Satisfaction (CSAT) at least 80 % and first-response target met on at least 85 % of tickets over the last 90 days | Below it for 2 quarters: a warning, then the share drops to 10 % until back above |
| Cap with referral | Referral + support share ≤ 35 % (9.2) | If one partner is both referrer and support partner it earns both, within the cap |
| Reseller clients | No support share | The reseller's margin covers support |

The support partner may also charge the client its own fee for support, training or setup, billed and paid between them (its own invoice from its own company). BookOne does not take part in that money.

### 10.4 Tickets

- **Raising a ticket.** The client raises it from **Help → Get help** in the ERP (any page; the page, browser and version are attached automatically), or the partner raises it on the client's behalf.
- **Fields:**
  - category: how-to, setup, data, bug, billing, other;
  - priority: urgent (cannot post or sell), high, normal, low;
  - subject, description, attachments (screenshots, files);
  - optional screen recording link.
- **Routing:** to the company's support partner if it has one; otherwise to BookOne. Billing tickets always go to BookOne (a reseller's clients go to the reseller first).
- **Statuses:** `new` → `open` → `waiting_customer` / `waiting_partner` / `escalated` → `resolved` → `closed` (7 days after resolved, or when the client confirms). Reopen within 7 days.
- **Service levels** (defaults, settings), business hours 08:30–17:30 Monday–Friday Colombo time, excluding public and Poya holidays from a holiday calendar:
  - urgent: first response 2 business hours, resolution target 1 business day;
  - high: 4 hours / 2 days;
  - normal: 1 business day / 5 days;
  - low: 2 business days / 10 days.
- **Escalation to BookOne:** the partner presses Escalate with a summary of what it tried. The ticket keeps its history, BookOne's second line takes it, and the partner stays on it read-only and is told of every update. BookOne may hand it back ("how-to, please help the client") with notes.
- **Access** from a ticket: "Request access" creates a ticket grant (8.5). It ends when the ticket closes (or after 7 days, whichever is first).
- **Satisfaction:** one question (1–5 and a comment) when resolved. It feeds the quality gate and the directory rating.
- **Ticket privacy:** tickets are visible to the client's owners and admins, the person who raised them, the support partner's agents and BookOne's second line. Attachments are private files with short-lived links.

### 10.5 Client health (Hub → Clients)

For each client:

- plan and subscription status, renewal date, dunning stage;
- setup progress (company details, opening balances, first invoice, bank reconciliation started);
- activity (logins and documents last 7 and 30 days, numbers only);
- open CoreGuard findings (count and severity only, without detail unless a grant is active);
- open tickets.

Health is green, amber or red, so a partner sees who needs a call. All of it comes from platform data and counts, never from the books themselves.

### 10.6 User flows

**Support partner**

1. Approved and certified (7.1, 23.2) → listed in the directory.
2. **Clients:** invite a company, register a lead, accept a client's request.
3. **Tickets queue:** filter by client, priority, due. Reply, request access, escalate, resolve.
4. **Open books** (with a grant) to help.
5. **Earnings** (support share), **payouts**, **quality** (service levels, satisfaction, the quality gate's state).

**Client**

1. Company → Support partner: choose from the directory or accept an invitation. See the partner's profile, certification, languages and rating.
2. Help → Get help: raise a ticket; see replies; approve access requests; rate the help.
3. Change or remove the partner at any time (effective next period).

**BookOne second line**

Control Room → Support:
- escalated tickets;
- tickets of companies without a partner;
- service-level dashboard per partner;
- partner quality warnings.

### 10.7 Edge cases (support)

- **The partner is suspended or terminated.** Its clients get a notice and fall back to BookOne support at once. Grants end. Open tickets move to BookOne with their history.
- **The partner misses service levels repeatedly.** Quality gate (10.3), then removal from the directory, then termination.
- **The client complains about the partner.** Ticket to BookOne, category `partner`. An operator reviews.
- **The partner makes a mistake in the client's books.** The audit trail shows exactly what it did under which grant. CoreGuard flags money problems. Correction is the partner's job (partner agreement) and the client can open a dispute. BookOne's liability is limited as the partner agreement and customer terms say (20.6).
- **The partner asks the client for its password.** Forbidden by the code of conduct. Grants make it unnecessary. Reported cases lead to termination.
- **A company with many brands and locations wants different partners per brand.** Not in v1: one support partner per company. A scoped grant can still limit a partner to one brand.

## 11. Programme C: resellers

### 11.1 What a reseller does

A reseller buys BookOne at a wholesale price and sells it to its clients at its own price, invoicing them itself. It gives its clients first-line support (as in section 10) and is the client's first contact for billing.

### 11.2 Terms

| Setting | Default | Notes |
|---|---|---|
| Wholesale discount | **30 %** off the list price | Per plan; a terms version per tier if wanted |
| Minimum to qualify | 5 active paying clients within 6 months of approval | Below it, back to support partner terms |
| Retail price | **The reseller sets it freely.** BookOne may publish a suggested price, never a required one | Competition law (20.8) |
| Billing | BookOne invoices the reseller monthly for each active client (one invoice, a line per client) | From the platform billing company |
| Payment due | 14 days | |
| Grace before client protection | 30 days overdue | Then 11.6 applies |
| Branding | "Sold and supported by {Reseller}, powered by BookOne". No white label in v1 | Brand strength (23.1, open question Q5) |

### 11.3 How a client is billed through a reseller

- A client company's subscription has **billing owner = reseller** (`platform_subscriptions.billing_owner`, `reseller_partner_id`).
- New companies: the reseller creates the company from the Hub (Clients → New client company), or the company accepts the reseller's invitation. The company's owner must accept the customer terms themselves; the reseller cannot accept them for the client.
- The client never sees BookOne's price or a BookOne invoice. It sees "Billed by {Reseller}" on Settings → Subscription, with the reseller's contact.
- **Billing owner changes only at a period boundary**, with both sides told.

### 11.4 Money

- BookOne → reseller: one monthly invoice of wholesale amounts for each client active in the month (prorated for starts and stops).
- Reseller → client: the reseller's own invoices, in its own company (it is expected to run its own company on BookOne; required if it also sells in the marketplace).
- **No referral commission on reseller clients and no support share.** The margin is the reseller's whole reward. If a reseller client later moves to direct billing, a referral attribution can start for the reseller from that date if the terms say so (default yes, at the referral rate).

### 11.5 Reseller access to clients

- **Reseller admin grant**, standing while the link lasts: manage the client's users and invites, see subscription status and usage. **No books.**
- Books access only with a support or engagement grant the client approves (section 8), as for any partner.

### 11.6 Client protection

The client is never held hostage by a reseller.

- **Reseller overdue 30 days:**
  - its clients see a notice: "Your provider's account is overdue. Your company is safe. To keep working without interruption, you can pay BookOne directly";
  - the client can switch to direct billing at once, with nothing lost;
  - dunning on the reseller continues.
- **Reseller overdue 60 days, or terminated:**
  - every client moves to direct billing with a 30-day grace (no read-only) to set up payment;
  - BookOne contacts each client.
- **Client leaves the reseller** (wants to go direct, or to another reseller): at the next period boundary, with notice to the reseller. The reseller cannot block it.
- **Data:** always the client's. The reseller has no export or delete rights over a client company unless the client grants them.

### 11.7 User flows

**Reseller**

1. Approved as reseller → Hub → **Clients** (with a Billing column).
2. Create a client company (name, entity kind, plan; the owner's email gets an invitation to accept terms and set a password) or invite an existing company to move its billing.
3. See each client's plan, status, usage and health. Change a client's plan (the client's owner is told).
4. **Money → Wholesale invoices:** BookOne's monthly invoices, statements, payment instructions. Pay by bank transfer or BookOne's own card payment link (BookOne's own revenue).

**Client**

Settings → Subscription shows the reseller and its contact, "Move to direct billing", and "Change provider".

### 11.8 Edge cases (resellers)

- **A reseller sells below wholesale.** Its own business; BookOne does not set resale prices.
- **A reseller's client wants a feature on a higher plan.** The reseller changes the plan; the next wholesale invoice reflects it.
- **A reseller disputes a wholesale invoice line** (a client it says it doesn't have). Ticket to BookOne billing with the line. A credit note if BookOne agrees.
- **A reseller's client was previously a direct customer with a referral attribution.** The attribution ends when billing moves (9.4); the referrer is told.
- **A reseller is also a referrer.** Its own referrals that become direct customers earn commission. Its reseller clients do not.

## 12. Programme D: the services marketplace

### 12.1 Categories

Launch categories, one per partner. Each category has its own fee model, required documents and checks.

| Category | Launch partner | Examples | Fee model (default) | Extra requirements |
|---|---|---|---|---|
| Accounting and tax | Accounting and tax firm | Monthly bookkeeping, VAT return filing, annual accounts, income tax return, payroll setup | 10 % of the ex-VAT price | Professional membership number shown; referral-fee disclosure to the customer (12.10) |
| Legal | Business lawyer | Company incorporation, contracts, trademark, compliance check | **Flat monthly listing fee, no percentage** | Attorney enrolment number; lawyer confirms the listing and fee model fit the attorneys' conduct rules (12.10) |
| Import and customs | Import agent | Customs clearance, import registration, shipment handling | 10 % | Licence where required |
| Digital marketing and web | Marketing and web company | Social media management, website build, SEO, brand website set-up on BookOne (item 11) | 10 % | Portfolio links |
| Managed IT | Managed IT company | Device setup, network, backups, email, security | 10 % | |
| Hardware | Hardware company | POS printers, barcode scanners, cash drawers, laptops, tablets | 5 % | Warranty terms; delivery areas; returns policy (Consumer Affairs, 20.5) |

Operators add categories later. More providers per category can join once the first is live: competition and choice.

### 12.2 Listings

- **Kinds:**
  - `fixed`: a package at a set price, for example "VAT return filing, monthly, LKR 15,000";
  - `quote`: the customer describes the need and the provider quotes, for example a website;
  - `from`: "from LKR 40,000", always followed by a quote;
  - `subscription_service`: monthly, for example bookkeeping. Ordered once, billed monthly by the provider; each month is its own order line.
- **Fields:**
  - title, summary, full description, what's included and what isn't, delivery time;
  - price and whether VAT is added (the provider's own VAT status);
  - cancellation policy (from presets: flexible, moderate, strict, or custom text that an operator approves);
  - **data access needed**: a job and modules, for example "Viewer on Sales and Tax"; "none" is allowed and preferred;
  - questions to ask the customer at order time;
  - districts served and languages.
- **Review:** every new listing and every change goes to **Control Room → Marketplace → Listing review**. The operator checks:
  - plain, honest wording;
  - no guaranteed outcomes for legal or tax;
  - price clear;
  - access asked for matches the service;
  - category rules.
- **Versions:** an approved listing is a version (`service_listing_versions`), never edited. An order points at the version it was placed on, so later changes never alter a past order.
- **Statuses:** `draft` → `in_review` → `live` ↔ `paused` → `removed` (final); `in_review` → `changes_requested` → `in_review`.

### 12.3 The order, step by step

1. **Find.** Services menu in the ERP (always visible unless the owner turns it off, open question Q6): categories, search, filters (district, language, price, rating), and suggestions based on the company's activity. For example "VAT return filing" for a VAT-registered company near its filing date. Suggestions use only the company's own settings, never other companies' data.
2. **Choose.** The listing page shows: the provider's profile, certification, rating and reviews, the price, what's included, delivery time, cancellation policy and **the data access the service will need**, all in plain words.
3. **Order:**
   - answer the listing's questions;
   - accept the provider's terms (shown) and the marketplace terms;
   - for a quote listing, send the request and wait for the quote (12.4).
4. **Pay** the provider directly (12.5). The order is `awaiting_payment` until the payment is verified.
5. **Work.** The order thread opens: messages and files between the customer and the provider. If the listing needs data access, the customer approves the order grant (8.5); the provider cannot start work that needs books until it does.
6. **Deliver.** The provider marks it delivered, with files or notes.
7. **Accept.** The customer accepts, or asks for changes (up to the number of revisions in the listing).
   - Unanswered for 7 days after delivery: accepted automatically, with reminders at 2 and 5 days.
   - The order grant ends 7 days after acceptance.
8. **Review.** The customer rates and reviews (12.9).
9. **Books on both sides:**
   - The provider's sales invoice is created in the provider's own BookOne company at payment time (12.6).
   - The customer's company receives the invoice as a **purchase bill draft** in its Document Inbox, with the PDF and the supplier (the provider) matched or created. The customer confirms it; nothing posts into its books without that.
   - Hardware bills can go straight to the Fixed assets register from the draft (item 4).

**Subscription services** (monthly bookkeeping): ordered once. The provider's company raises a monthly invoice; each month is paid like step 4 and has its own fee line. Stopping follows the cancellation policy.

### 12.4 Quotes

- The provider sends a quote: lines, amounts, VAT, delivery date, validity (default 14 days), terms.
- The customer accepts (then pays), asks a question, or declines.
- A new quote replaces the old one as a new version; past quotes stay.
- **An accepted quote is written once** (G28): the order's amount, fee base and invoice come from it and cannot change. Extra work is a new order or an additional quote on the same order (a change order), each with its own payment and fee.

### 12.5 Payment without BookOne holding money (D3)

The money goes straight from the customer to the provider. BookOne never appears as the payee, and no BookOne account ever receives it (G28 refuses a payment record whose payee is not the provider).

| Method | How | How BookOne knows it was paid |
|---|---|---|
| **M1. Card or online payment on the provider's own gateway account** | The provider connects its own merchant account (PayHere first; others with item 8) in Hub → Profile → Payments. BookOne shows the gateway's hosted checkout **as the provider's merchant**. Funds settle to the provider's bank by the gateway | The gateway's payment notification, verified with the provider's own merchant secret (stored encrypted, AES-256-GCM, like AI provider keys in G24), checked for amount, currency, order id and status. Duplicates are ignored (idempotent per gateway payment id) |
| **M2. Bank transfer to the provider's verified account** | The order shows the provider's verified bank account (7.1) and the order number as reference. The customer may upload the slip | The provider's finance or admin member confirms receipt in the Hub (two-factor confirmed). The confirmation names amount, date and bank reference |
| **M3. On account** (engagements and subscription services, if the provider allows) | The provider invoices from its own company with its own terms; the customer pays by M1 or M2 when due | As M1 or M2, per invoice |

- **Never collected by BookOne:** card numbers (hosted checkout only, so BookOne is out of card-data scope), cash, cheques payable to BookOne, or any amount for a partner.
- **Unpaid orders:** reminders at 2 and 5 days; cancelled automatically after 7 days unpaid (setting per listing). Nothing is owed.
- **Before launch:** each gateway's merchant terms are checked to confirm a platform may start checkouts on a merchant's own account. This is a compliance step for each gateway (20.3).

### 12.6 Invoices: the provider is the seller

- **The provider issues the invoice**, in its own name, VAT number and numbering. It is a sales invoice in the provider's own BookOne company, created when the payment is verified (or when a quote is accepted for M3), and confirmed by the provider's finance member. Or it is created automatically if the provider turns that on.
- **Providers must run their company on BookOne** to sell in the marketplace. A free **Partner company** plan, limited to Sales, Purchase, Tax, Accounting and Banking, is given if they don't already pay. Reasons:
  - invoices are correct and numbered in the provider's own sequence;
  - VAT is right;
  - the customer's purchase bill draft can be produced reliably;
  - it showcases BookOne.

  Open question Q10 covers providers who insist on other software (default: required).
- **BookOne's invoice is only for its platform fee**, to the provider (12.8). BookOne never invoices the customer for a marketplace service.

### 12.7 Cancellations, refunds and disputes

- **Before work starts:** the customer may cancel; the provider refunds in full by the same method (M1 through its gateway, M2 by transfer) and marks the order refunded with the refund reference.
- **After work starts:** the listing's cancellation policy decides. Partial refunds are allowed.
- **A refund creates:** a credit note in the provider's company; a matching purchase credit draft in the customer's Document Inbox; a fee credit on the provider's next statement (12.8).
- **Disputes:**
  - The customer opens a dispute from the order (not delivered, not as described, late, unprofessional) within 30 days of delivery or acceptance (setting).
  - The provider replies within 3 business days.
  - BookOne mediates (Control Room → Marketplace → Disputes): both sides' evidence, the order thread, the listing version, the accepted quote.
  - Outcomes: the provider redoes the work, refunds partly or fully, or the dispute is rejected.
  - **BookOne cannot move money**, because it never holds any. It enforces through the platform: listings paused, a public dispute rate, tier loss, suspension, termination.
  - The customer keeps its rights under consumer law, including going to the Consumer Affairs Authority (20.5).
- **Provider no-show** (no reply to a paid order in 3 business days): the customer is told it can cancel for a full refund. The provider's response rate and ranking drop.

### 12.8 Platform fee

- **Monthly fee statement** on the 1st for the previous month:
  - one line per verified paid order or subscription-service month;
  - the fee rate and model from the order's snapshot (the category's terms at order time);
  - credit lines for refunds;
  - flat listing fees for categories that use them.
- **Fee invoice** from the platform billing company: a sales invoice to the provider (as a party), with VAT if BookOne is VAT-registered. The provider's company gets it as a purchase bill draft.
- **Due:** 14 days. The provider pays by bank transfer or BookOne's own card payment link (BookOne's own revenue).
- **Overdue:**
  - 30 days: listings paused;
  - 60 days: provider suspended;
  - continued dues: termination and ordinary debt recovery.
- **Credit limit for new providers:** unpaid fees up to LKR 50,000 (setting). Above it, new orders pause until the provider pays. No deposit is taken.
- **Circumvention** (moving the relationship off the platform to avoid the fee):
  - the marketplace terms ask providers to place repeat work with customers met through BookOne on BookOne for 12 months;
  - BookOne relies mainly on making the platform worth it: buyer protection, ratings, the invoice in the customer's books, payment tracking;
  - patterns (many orders cancelled for "paid directly") are reviewed.

### 12.9 Reviews and ratings

- One review per accepted order, by a member of the ordering company: stars 1–5, text, optional "would order again".
- The provider can reply once, publicly.
- **Shown:** average rating (with count), response time, on-time delivery rate, dispute rate.
- **Hidden until 3 reviews:** "New provider".
- **Fake reviews:** no reviews from members of the provider's own organisation or its own customer company; self-ordering is flagged (as 9.8). Operators can remove a review that breaks the review policy, with a reason kept.
- **Legal category:** reviews and testimonials only if the lawyer partner confirms the attorneys' rules allow it (12.10). Otherwise the category shows no star ratings, only verified completion counts.

### 12.10 Category rules

- **Accounting and tax.**
  - Show the professional body and membership number.
  - The firm discloses to the customer that BookOne receives a fee from it (shown on the listing and order). Ethics codes based on the IESBA Code generally permit referral fees with disclosure; the accounting partner confirms for CA Sri Lanka members.
  - Engagement grants use the Accountant job by default. Filing deadlines can come from Tax settings to suggest services in time.
- **Legal.**
  - The Supreme Court (Conduct of and Etiquette for Attorneys-at-Law) Rules restrict advertising, touting and sharing fees with people who are not lawyers. So:
    - this category uses a flat listing fee, never a percentage;
    - listings are factual (services, fixed fees, enrolment number), with no claims of results;
    - reviews only if confirmed (12.9);
    - the lawyer partner confirms the whole category design in writing before launch.
  - Order messages and files in the legal category are encrypted at rest with a separate key. BookOne staff open them only in a dispute, with both sides' consent recorded.
  - BookOne gives no legal advice and says so on every legal listing.
- **Import and customs.** Documents (commercial invoice, packing list, bill of lading) go in the order files. The access asked for is usually Purchase read. Landed-cost postings remain the customer's own entries.
- **Digital marketing and web.**
  - A provider building a brand website (item 11) asks for a grant scoped to E-commerce → Websites.
  - Social media and ad accounts are the customer's: the provider is added on those platforms by the customer, never given the customer's passwords.
- **Managed IT.**
  - Usually no data access.
  - A request for `team.*` (to manage users) is a sensitive job: owner approval with the retyped company name (8.5). The listing must explain why.
- **Hardware.**
  - Physical goods: delivery address, delivery charge and time, warranty and returns as the Consumer Affairs Authority Act requires.
  - Stock and fulfilment are entirely the provider's; BookOne holds no stock.
  - The bill draft can register the item as a fixed asset in the customer's company.

### 12.11 User flows

**Customer**

1. Services → browse or search → listing → Order (or Request a quote).
2. Pay the provider (M1 checkout, or M2 bank details with an "I've paid, upload slip" option).
3. Order page: status timeline, thread, files, access request (approve, narrow or decline), delivery, Accept or Ask for changes, Dispute, Review.
4. Company → Orders: all orders with status, provider, amount and bill-draft link.
5. Document Inbox: the provider's invoice as a purchase bill draft → confirm.

**Provider**

1. Hub → Services → Listings: create, submit for review, pause, see performance (views, orders, conversion).
2. Hub → Orders: queue by status. Send quotes, confirm bank-transfer payments (finance), request access, deliver, reply to reviews, handle disputes.
3. Its own BookOne company: sales invoices created from orders; credit notes for refunds; fee invoices from BookOne as purchase bill drafts.
4. Hub → Money → Fee statements: monthly statements, invoices, payment status.

**Operator**

Control Room → Marketplace:
- categories (fee models, required documents);
- listing review queue;
- orders (search, read-only);
- disputes;
- provider performance;
- fee statements and overdue providers;
- circumvention review.

### 12.12 Edge cases (marketplace)

- **The customer pays twice** (double click on M1, or M1 and then M2). The second verified payment is flagged on the order. The provider refunds it; the order shows the refund reference. Fee only on the order amount.
- **The customer pays the wrong amount by bank transfer.** The provider confirms the amount actually received. A short payment keeps the order in `awaiting_payment` with "LKR x still due". An overpayment is refunded by the provider.
- **The gateway notification never arrives** (outage). The order stays `awaiting_payment`. The provider can confirm the payment manually with the gateway reference, which is then marked "confirmed by provider, gateway notice missing", and the late notice reconciles it.
- **The provider's gateway account is closed.** M1 is turned off for that provider until it reconnects; M2 still works.
- **The provider becomes VAT-registered mid-way.** New quotes and invoices add VAT. Accepted quotes keep their terms; the provider issues invoices per its own registration date, as VAT law requires.
- **The customer company is suspended for non-payment of BookOne.** It can still see and pay open orders and accept deliveries, but cannot place new orders.
- **The provider is terminated mid-order.** Paid orders not delivered: the provider must refund (marketplace terms). BookOne tells the customer, offers other providers, and pursues the provider under the terms. Since BookOne holds no money, this risk is managed by vetting, credit limits, ratings and insurance.
- **A partner orders its own service for its own company.** Allowed. No review, and no fee if the operator marks it as internal.
- **A listing's price changes while a customer is checking out.** The order uses the version shown when the order was placed. A stale version is refused at payment with "This service has changed; please review it again".
- **A company orders the same subscription service twice.** Warned; allowed if confirmed (two branches, for example).
- **The order needs a module the company doesn't have** (an E-commerce website service without the E-commerce module). Shown before ordering, with the option to turn the module on (plan permitting).

## 13. Money and postings

### 13.1 In BookOne's own company (platform billing company)

All postings go through the ordinary document and ledger paths (`createCommercialDocumentWithUser`, `packages/ledger-core`), by a system user of the platform billing company. Account codes are picked from the free ranges in `CHART_OF_ACCOUNTS.md` when P0 is built. Names below.

| Event | Document | Entry |
|---|---|---|
| Subscription invoice (direct customer) | Sales invoice to the customer company (party) | Dr Receivable · Cr Subscription revenue · Cr VAT output |
| Wholesale invoice (reseller) | Sales invoice to the reseller (party), a line per client | Dr Receivable · Cr Subscription revenue (wholesale) · Cr VAT output |
| Customer or reseller pays | Receipt | Dr Bank (or the gateway clearing account of item 8) · Cr Receivable |
| Refund or chargeback | Credit note and refund payment | Reverse of the above |
| Commission and support share accrued (monthly run) | Journal per partner per month | Dr Partner commission expense (referral / support share) · Cr Partner commissions payable |
| Clawback | Journal | Dr Partner commissions payable · Cr Partner commission expense |
| Payout | Supplier payment to the partner party, with withholding | Dr Partner commissions payable · Cr Bank · Cr Withholding tax payable |
| Commission invoice from a VAT-registered partner | Purchase bill linked to the accrual | Dr Partner commissions payable (net) · Dr VAT input · Cr Payable to partner (the accrual is reclassified, not doubled) |
| Platform fee statement | Sales invoice to the provider (party) | Dr Receivable · Cr Marketplace fee revenue · Cr VAT output |
| Fee credit for a refunded order | Credit note | Reverse |
| Flat listing fee (legal) | Sales invoice | Dr Receivable · Cr Marketplace listing fee revenue · Cr VAT output |

Accounting points for BookOne's accountant (open question Q11):

- **Commission costs.** Lifetime commission tied to each payment is expensed as the matching revenue is earned. Whether any part counts as an incremental cost of obtaining a contract (capitalised and amortised) is the accountant's call. The design keeps the data to do either.
- **Revenue.** Marketplace fees are BookOne's revenue (agent model), never the gross order value.

### 13.2 In the provider's company

- Paid order → sales invoice (Dr Receivable · Cr Service revenue · Cr VAT output), then receipt (Dr Bank or gateway clearing · Cr Receivable).
- BookOne's fee invoice → purchase bill draft (Dr Marketplace fees expense · Dr VAT input · Cr Payable to BookOne).
- Refund → credit note and refund payment.

### 13.3 In the customer's company

- The provider's invoice arrives as a purchase bill draft (Document Inbox). On confirmation it is an ordinary purchase bill to the provider (supplier party), with VAT input if the provider charged VAT and the customer can claim it.
- Payment: the customer records its payment as usual. For M1 the draft can be marked paid by card, with the gateway reference.
- Nothing posts in the customer's books without the customer's confirmation.

### 13.4 Referrer side

A partner running its own company on BookOne gets its commission statement as a sales invoice draft (VAT-registered) or a receipt draft (not registered). Optional.

## 14. States

| Object | States | Final |
|---|---|---|
| Partner organisation | applied → active ↔ suspended → terminated | terminated |
| Partner role | applied → active ↔ suspended → ended | ended |
| Subscription | trial → active ↔ past_due → (read_only) → suspended; active ↔ paused; any → cancelled | cancelled |
| Attribution | pending (before first payment) → active → ended (reason) / void (fraud, dispute) | ended, void |
| Commission entry | written once; kinds accrue, release, clawback, adjust, payout, withholding | every row |
| Payout run | draft → approved → sent → paid / partly_returned | paid |
| Client link (support / reseller) | proposed → active → ended (reason) | ended |
| Grant | requested → active → revoked / expired; requested → declined / lapsed | revoked, expired, declined, lapsed |
| Ticket | new → open ↔ waiting_customer / waiting_partner → escalated → resolved → closed (reopen within 7 days) | closed |
| Listing | draft → in_review → live ↔ paused → removed; in_review → changes_requested → in_review | removed |
| Order | requested → quoted → accepted_quote → awaiting_payment → paid → in_progress → delivered → accepted; branches: cancelled, refunded, partly_refunded, disputed → resolved | accepted (after dispute window), cancelled, refunded |
| Fee statement | draft → issued → paid / overdue → paid | paid |
| Dispute | open → provider_replied → in_mediation → decided (outcome) | decided |

Every change of state is recorded (who, when, from, to, reason) in the object's event table.

## 15. Data

Platform tables are protected by row-level security for Hub sessions (`app.current_partner_id`) and readable by the ERP only through views filtered by `app.current_tenant_id`. Money and access tables are append-only where marked (G26–G28). Personal identifiers (NIC, bank account numbers) are stored encrypted (AES-256-GCM, the key outside the database), with a keyed hash for matching (9.8).

### 15.1 Migration 090: platform billing and partner registry (P0)

- `platform_plans` (code, name, modules jsonb, active), `platform_prices` (plan, period, amount, VAT rule, effective_from; immutable).
- `platform_subscriptions`:
  - tenant (unique), plan, price, period, status;
  - trial_ends_at, current_period_start / end, cancel_at_period_end, paused_until;
  - billing_owner (`direct` | `reseller`), reseller_partner_id;
  - created_at, updated_at.
- `platform_subscription_events` (append-only state history).
- `platform_discounts` (subscription, kind, percent or amount, starts, ends, source: referral_welcome / promotion / manual with approver).
- `platform_invoices` (tenant or reseller partner, period, `document_id` in the platform billing company, amounts ex-VAT, VAT, total, commissionable amount, status).
- `platform_payments`:
  - invoice, `payment_document_id`, method, amount;
  - received_at, cleared_at;
  - payer fingerprint hash (card or bank, for 9.8).
- `platform_payment_adjustments` (refund / chargeback / bounce, amount, date, document).
- `partner_orgs`:
  - kind (individual / business / bookone), legal name, trading name;
  - registration number (encrypted + hash), NIC (encrypted + hash), TIN, VAT number;
  - address, district, languages, status, tier;
  - own_tenant_id (its BookOne company);
  - created_at.
- `partner_org_events` (append-only).
- `partner_members` (partner, user, hub role, status, added_by, removed_at).
- `partner_roles` (partner, role, status, terms_version_id, approved_by, second_approver, approved_at).
- `partner_documents` (partner, kind, storage key, expires_on, verified_by, verified_at, status).
- `partner_payout_accounts` (partner, bank, branch, account number encrypted + hash, account name, proof document, verified_by, active_from, status; changes are new rows).
- `programme_terms` (role, version, rates jsonb, settings jsonb, text hash, effective_from; immutable).
- `partner_terms_acceptances` (partner, terms version, accepted_by user, accepted_at, ip, user agent; append-only).
- `user_mfa` (user, method, secret encrypted, enabled_at, recovery codes hashed). Used by the ERP too, optional for customers and required for partner members and Control Room operators.
- `notification_outbox` (recipient, channel, template, payload, status, attempts, sent_at).

### 15.2 Migration 091: referrals and commission (P1)

- `referral_codes` (partner, code unique case-insensitive, campaign, active).
- `referral_clicks` (code, anonymous visitor id hash, landed_at, utm jsonb). Kept 120 days, then deleted.
- `referral_leads` (partner, business name, registration number hash, phone hash, contact, notes, registered_at, expires_at, renewed, status).
- `referral_attributions`:
  - tenant (unique while active), partner, source (lead / code / link / manual), source_id;
  - terms_version_id, rate_bp (locked);
  - status, started_at, locked_at, ended_at, end_reason;
  - created_by, approved_by.
- `referral_disputes` (attribution, raised_by kind, claimant partner, evidence, decision, decided_by, decided_at).
- `partner_commission_entries`:
  - partner, kind (accrue / release / clawback / adjust / payout / withholding);
  - programme (referral / support);
  - attribution or client link, platform_payment, basis, rate_bp, amount;
  - release_on, payout_line, reason;
  - created_by, approved_by, created_at.
  - Append-only; G26.
- `partner_payout_runs` (period, status, totals, approved_by, second_approver, bank_file key, paid_at, bank_reference, `journal_document_id`).
- `partner_payout_lines` (run, partner, payout account, gross, withholding, net, status, return_reason).
- `partner_fraud_flags` (subject, rule, details, status, reviewed_by, outcome).

### 15.3 Migration 092: access grants, support and tickets (P2)

- `access_grants`:
  - tenant, partner, member_ids (or all agents), purpose, purpose_id;
  - role_id (job), scopes jsonb, write flag;
  - starts_at, ends_at, status;
  - requested_by, granted_by, decided_at, ended_at, end_reason.
  - Immutable except status and end fields; G27.
- `tenant_memberships`: new `kind` (`member` default | `external`) and `grant_id`.
- `external_access_log` (grant, user, tenant, at, kind: page / read / write, route or action, object ref). Append-only, partitioned by month.
- `audit_log`: new `via_grant_id`.
- `partner_client_links` (tenant, partner, kind support / reseller, status, started_at, ended_at, ended_by, end_reason, terms_version_id). One active support or reseller link per tenant.
- `support_tickets`:
  - tenant, raised_by, partner (assignee org), assignee member, level (L1 / L2);
  - category, priority, status, subject;
  - sla_first_due, sla_resolve_due, first_response_at, resolved_at, closed_at.
- `support_ticket_messages` (ticket, author, internal flag, body, attachments).
- `support_ticket_events` (append-only).
- `support_ratings` (ticket, score, comment).
- `business_calendars` (holidays for service-level timers).

### 15.4 Migration 093: resellers (P3)

- `platform_subscriptions.billing_owner` / `reseller_partner_id` come into use. Billing owner changes only at period boundaries (G26 part 5).
- `reseller_invoice_lines` (platform invoice, tenant, plan, days active, wholesale amount).
- `reseller_overdue_events` (partner, stage, at), driving 11.6.

### 15.5 Migration 094: marketplace (P4)

- `service_categories` (code, name, fee model percent / flat, rate_bp or flat amount, required documents, review policy flags, active).
- `service_category_terms` (category, version, fee settings, effective_from; immutable).
- `service_listings` (partner, category, status, current_version).
- `service_listing_versions`:
  - listing, version, kind, title, summary, description, included, excluded;
  - price, vat_added, delivery_days, revisions;
  - cancellation policy, access needed jsonb, questions jsonb, districts, languages;
  - approved_by, approved_at.
  - Immutable.
- `partner_gateway_accounts` (partner, provider, merchant id, secret ciphertext / nonce / tag, last four, status, verified_at).
- `service_orders`:
  - tenant, partner, listing_version;
  - status, answers jsonb;
  - quote_id (accepted), amount_ex_vat, vat, total;
  - fee model, rate snapshot, fee amount;
  - payment method;
  - provider invoice `document_id` (in the provider's company), customer bill draft id;
  - grant_id;
  - placed_by, placed_at, accepted_at.
- `service_order_events` (append-only).
- `service_quotes` (order, version, lines jsonb, totals, valid_until, status). An accepted quote is written once (G28).
- `service_payments` (order, method, amount, payee kind and id (provider gateway account or payout account), gateway payment id unique, verified_by (gateway / provider member), verified_at, raw notice hash).
- `service_refunds` (order, amount, method, reference, at).
- `service_messages` (order, author, body, attachments, encrypted flag).
- `service_deliveries` (order, note, files, at).
- `service_reviews` (order unique, tenant, rating, text, reply, status).
- `service_disputes` (order, reason, evidence, provider reply, status, outcome, decided_by, decided_at).
- `platform_fee_statements` (partner, period, status, total, `document_id`), `platform_fee_lines` (statement, order or listing fee, amount, credit flag). Lines immutable once issued.

### 15.6 Company backups and pilots

Platform tables are not part of a company backup (`ARCHIVE_EXCLUDED_TABLES`): they belong to BookOne and the partner, not to one company.

- A restored company starts with no grants, links or attributions.
- Its documents keep `via_grant_id` as plain history.
- Pilot clean-up removes test partners, links and grants first.

## 16. Screens

Every screen follows `UI_DESIGN_RULEBOOK.md`:
- `ScreenTabs`;
- list tables with 10-row pagination, filters and sort;
- registry primitives (`SelectField`, `DateField`, `TextField`, `FormBackLink`);
- `withFormPending` or shared submit buttons for every write ("Working… please wait");
- no native select or date input;
- checked at 1920, 1366×768, 768×1024 and 390×844.

### 16.1 ERP (customer side)

| Where | Screen | What |
|---|---|---|
| **Services** (new menu; owner can hide it) | Browse · Categories · Listing · Order · Orders | 12.3, 12.11 |
| Company → **Access** | Active · Requests · Past · Access log | 8.4 |
| Company → **Support partner** | My partner · Directory · Invitations | 10.2 |
| Help → **Get help** | New ticket · My tickets · Ticket | 10.4 (the existing Help menu gains it) |
| Settings → **Subscription** | Plan · Invoices · Payment method · Joined through · Billed by | 6.3, 9.3, 11.3 |
| User menu → **Invite and earn** | Join · Code and link (opens the Hub after joining) | 9.12 |
| Document Inbox | Bill drafts from marketplace providers | 12.3 step 9 |
| Banner (external sessions) | "You are in {Company}'s books as {Partner}…" | 8.3 |

### 16.2 Partner Hub (`partners.bookone.lk`)

| Menu | Screens |
|---|---|
| Overview | Earnings this month, next payout, open tickets, orders needing action, clients needing attention, expiring documents |
| Referrals | Links and codes · Leads · Referred companies · Disputes |
| Clients | All clients (support and reseller) · Client health · New client company (resellers) · Invitations |
| Tickets | Queue · Ticket · Escalated |
| Services | Listings · Orders · Quotes · Reviews · Disputes |
| Money | Earnings (commission and support share) · Payouts and statements · Withholding certificates · Fee statements · Wholesale invoices |
| Team | Members · Roles · Access each member holds |
| Profile | Organisation · Documents · Agreements · Bank account · Payment gateway · Public profile (directory) |
| Academy | Courses · Certifications · Partner news |

A context switcher (top right) for people in several partner organisations, and a link back to the ERP for their own companies.

### 16.3 Control Room (operators)

| Menu | Screens |
|---|---|
| Partners | Applications · Partners · Roles and tiers · Documents expiring · Members |
| Programme terms | Roles · Versions · Categories (fees) |
| Billing | Plans and prices · Subscriptions · Platform invoices · Dunning |
| Referrals | Attributions · Manual attribution (four eyes) · Disputes · Fraud review |
| Money runs | Commission runs · Payout runs (four eyes) · Returns |
| Support | Second-line queue · Service levels by partner · Quality warnings · Emergency access (two operators) |
| Marketplace | Listing review · Orders · Disputes · Fee statements · Overdue providers · Circumvention review |
| Access | Grants across companies (read-only) · External access log search (with reason recorded for each search) |

## 17. Notifications

Email first (P0, `packages/notify`, the provider chosen at build time and configured by environment variables). SMS for urgent items later. In-app notifications for everything. Every message names the sender (BookOne or the partner) and has a link back. People choose instant or daily summary where it makes sense; security messages are always instant.

| Event | To |
|---|---|
| Application received / decided / needs information | Applicant |
| Document expiring (60, 30, 7 days) / role suspended for expiry | Partner owner and admins |
| New referral sign-up, first payment, cancellation | Referrer |
| Commission statement ready, payout sent, payout returned | Partner finance |
| Bank details changed | Partner owner (old and new contacts) — always instant |
| Grant requested / approved / declined / ending in 3 days / ended | Customer owners and admins; the partner |
| Write action under a grant | Customer owners (instant or daily) |
| Emergency access opened | Customer owners — instant, and at every sign-in until acknowledged |
| Ticket created / replied / escalated / due soon / breached | Partner agents; customer; second line |
| Order placed / quoted / paid / delivered / accepted / disputed / refunded | Customer and provider |
| Fee statement issued / overdue / listings paused | Provider finance |
| Reseller overdue — client protection notice | Reseller; its clients' owners |
| Dunning stages | Customer owners (or reseller) |

## 18. CoreGuard (Rule Zero)

Money (commissions, payouts, fees, subscription revenue) and access to customer books are both CoreGuard matters. Rules and tests come before the code of each release. The numbers are reserved now.

### 18.1 Guards

**G26: platform and partner money** (migrations 090, 091, 093)

1. **Subscription records.** A platform invoice names a sales invoice of the platform billing company with the same amounts. A platform payment names a receipt there. `cleared_at` is on or after `received_at`. Adjustments never exceed the payment.
2. **Commission ledger** (`partner_commission_entries`): never updated or deleted.
   - An **accrue** row:
     - names a cleared payment of the attribution's (or client link's) company, made while the attribution or link was active;
     - amount = half-up(basis × rate_bp / 10,000);
     - basis ≤ the payment's commissionable amount;
     - rate = the attribution's or link's locked rate.
   - **One accrue per (programme, attribution or link, payment).**
   - A **release** is not before `release_on` and never more than accrued and not yet released.
   - A **clawback** names a refund, chargeback or bounce of that payment and never exceeds what that payment accrued less earlier clawbacks.
   - An **adjust** has a reason and an approver who is not its creator.
3. **Attributions.**
   - One active attribution per company.
   - Rate and terms are locked once active.
   - The partner is an active referrer at the start.
   - A company whose members include a member of the partner cannot be attributed to that partner.
   - Ended and void are final.
4. **Payouts.**
   - A payout line never exceeds the partner's released balance at approval.
   - It pays to the partner's active verified account.
   - The run total equals its lines.
   - A run over the limit has a second approver who is not the first.
   - A paid run and its lines never change.
5. **Billing owner** (093). A company billed through a reseller has an active reseller link. The billing owner changes only at a period boundary. The total partner share of one payment is within the cap.
6. **Terms.** Programme and category terms and their acceptances are never changed or deleted.

**G27: access grants** (migration 092)

1. An external membership exists only with an active grant of the same company and member, now between its start and end, and is ended when the grant ends.
2. A grant's company, partner, purpose, job, scopes, write flag and times never change. Only status and end fields change.
3. Its status moves only forward: requested → active → revoked or expired; requested → declined or lapsed. Final states are final.
4. It is granted by a member of the company with `team.write`. A sensitive job is granted by an owner.
5. Its length is within the maximum for its purpose.
6. The company's active external memberships stay within the cap.
7. `external_access_log` is never changed or deleted.
8. One active support or reseller link per company. Ended links stay ended.

**G28: marketplace** (migration 094)

1. Listing versions and category terms are never changed.
2. An order names a live version at placing.
3. An accepted quote is written once. The order's amounts equal the accepted quote (or the version's fixed price).
4. Order status changes follow the state machine (section 14).
5. **A payment's payee is the provider:** its gateway account or its verified bank account, never a BookOne account.
   - An M1 payment names a gateway payment id, unique.
   - An M2 payment is confirmed by a finance or admin member of the provider.
6. The fee model and rate are fixed when the order is placed. Issued fee statement lines never change. A statement's total equals its lines. A refunded order has a credit line.
7. One review per accepted order, by a member of the ordering company who is not a member of the provider.

### 18.2 Checks (new family R, area `partners`, mostly platform scope)

| Check | Finds | Severity | Release |
|---|---|---|---|
| CG-R01 | A cleared payment of an attributed company (or a support client) with no accrual, an accrual of the wrong amount, or an accrual after the attribution or link ended | high | P1 |
| CG-R02 | A refund, chargeback or bounce of a payment that earned commission with no matching clawback | high | P1 |
| CG-R03 | A partner whose payouts exceed its released balance; a negative balance older than 180 days (warning level within the check) | high | P1 |
| CG-R04 | A paid payout run with no matching supplier payments in the platform billing company, or withholding that differs from the partner party's rule; a commission journal that differs from the month's ledger rows | critical | P1 |
| CG-R05 | An external membership or an external action with no grant active at that time; a grant past its end still active | critical | P2 |
| CG-R06 | An attribution whose partner shares a member, registration number, NIC, phone, bank account or card fingerprint with the company; two active attributions for one company | high | P1 |
| CG-R07 | A paid order without payment evidence or with a payee that is not the provider; a fee statement that does not match its orders; a refunded order without a fee credit; a provider invoice that differs from the order | high | P4 |
| CG-R08 | A company billed through a reseller whose link has ended, or whose reseller is suspended beyond the grace period; a support share accrued without an active support link | warning | P3 |

**Registration** (as every family): ratchet, registry test, manifest, labels and error map (G26–G28 wording), `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md`, `CHANGELOG.md`, financial surface (the new money and access files), ruleset lock.

**Existing checks still cover** every posting in the platform billing, provider and customer companies: G01–G06, CG-L01–CG-L15, CG-T01, CG-T02, CG-S01; withholding through the withholding checks.

## 19. Security and privacy

### 19.1 Sign-in

- Two-factor sign-in is required for partner members and Control Room operators, and offered to every ERP user.
  - Methods: an authenticator app (TOTP) by default; an SMS one-time code as fallback.
  - Recovery codes are shown once.
- **Re-confirmation** with the second factor: changing bank details, approving payouts, confirming M2 payments, approving sensitive grants, and changing the gateway secret.
- **Sessions:**
  - the Hub uses its own cookie on `partners.bookone.lk` (`__Host-` prefixed, as the ERP's will be in R2d);
  - external sessions in the ERP are re-checked on every request (8.2);
  - idle timeout 30 minutes for external sessions (setting).

### 19.2 Isolation

- Row-level security on every platform table for Hub sessions (`app.current_partner_id`).
- Tests prove that one partner cannot read another's rows and that a Hub session cannot read tenant tables at all.
- ERP views of platform data filter by `app.current_tenant_id`.

### 19.3 Secrets and identifiers

- Gateway secrets, NIC, bank account numbers and MFA secrets are encrypted at rest (AES-256-GCM), with keys in the environment's secret store, never in the database.
- Hashes for matching are keyed (HMAC), so they cannot be reversed by guessing.
- Display shows the last four characters only.

### 19.4 Files

- Partner documents, ticket attachments and order files are private objects in R2 with short-lived signed links.
- Legal category order files use a separate key (12.10).
- Virus scanning on upload; type and size limits.

### 19.5 Logging and retention

| Data | Kept |
|---|---|
| Commission, payout, fee, invoice records | At least as long as tax law requires (design default 7 years), then archived |
| External access log | 5 years (setting) |
| Tickets and order threads | 3 years after closing, then deleted unless a dispute or legal hold applies |
| Referral clicks | 120 days |
| Applications refused | 1 year |
| Partner identity documents | While the partner is active plus the tax retention period for those it was paid under |

### 19.6 Breaches and abuse

- A suspected misuse of a grant can be stopped at once by the customer (revoke) or an operator (suspend the partner, end all its grants in one action).
- Personal data breaches follow the response plan required under the Personal Data Protection Act (20.2), with notification as the Act and its rules require.

### 19.7 Customer data never used for partner selling

Platform data about a company (plan, activity counts, findings counts) is shown to its own support partner or reseller only. It is never used to target customers for other partners. Service suggestions (12.3) use only the company's own settings, inside the company's own session.

## 20. Compliance

The laws below shape the design. BookOne's lawyer and accounting partners confirm each item before P1 goes to production, and again before P4. The table says what the design does about each.

| # | Law or rule | What it means here | What the design does |
|---|---|---|---|
| 20.1 | **Banking Act No. 30 of 1988, section 83C** (pyramid schemes), as enforced by the Central Bank of Sri Lanka | Paying people for recruiting others, or schemes where income comes mainly from new joiners, are prohibited | Single level only. No joining fee, no purchase required. Commission only on real subscription payments for a real product. No override on recruits' sales. Tiers by sales and quality, never recruitment. Marketing must not promise income (code of conduct, 23.4) |
| 20.2 | **Personal Data Protection Act No. 9 of 2022** | Lawful processing, purpose limitation, minimisation, security, data subject rights, processor contracts, breach handling, cross-border transfer rules | Customer company is controller of its books; BookOne is processor. A partner with a grant processes for the customer under a **data processing agreement** signed at onboarding. Consent recorded on every grant. Least-access jobs, time limits, full access log. Retention table (19.5). Data subject requests handled by BookOne's process. Hosting location confirmed for transfer rules (open question Q14) |
| 20.3 | **Payment and Settlement Systems Act No. 28 of 2005** and Central Bank payment rules | Operating a payment system or holding customers' money for others may need a licence or approval | **BookOne never holds anyone else's money** (D3). Customers pay providers on the providers' own gateway accounts or bank accounts. BookOne collects only its own revenue. Each gateway's merchant terms are checked to confirm platform-started checkouts on a merchant's own account are allowed |
| 20.4 | **Inland Revenue Act No. 24 of 2017**; **Value Added Tax Act No. 14 of 2002**; **Social Security Contribution Levy Act No. 25 of 2022** | Withholding on certain payments, VAT on supplies, turnover levies, record keeping | Withholding through BookOne's own feature, with rates as data confirmed by the tax partner. Partners' VAT invoices. BookOne's VAT on its own fees. Turnover is fees only (agent model). Records kept (19.5) |
| 20.5 | **Consumer Affairs Authority Act No. 9 of 2003** | Fair trading, honest descriptions, warranties and returns for goods, consumer complaints | Listing review for honest wording; cancellation policies shown before ordering; hardware warranty and returns required; disputes process; consumers keep their statutory rights |
| 20.6 | **Electronic Transactions Act No. 19 of 2006**; contract law | Electronic acceptance of terms is valid if properly recorded | Every agreement acceptance stores who, when, from where and the hash of the exact text (`partner_terms_acceptances`). Terms change with notice; new terms for new attributions; existing ones as the terms state |
| 20.7 | **Computer Crimes Act No. 24 of 2007** | Unauthorised access to a computer system is an offence | Access to a customer's books only with a grant the customer gave; no shared passwords; every access logged. The code of conduct forbids asking for passwords |
| 20.8 | Competition rules (Consumer Affairs Authority Act, anti-competitive practices) | Fixing resale prices or exclusive dealing can be anti-competitive | Resellers set their own prices; BookOne only suggests. No exclusivity required of partners |
| 20.9 | **Supreme Court (Conduct of and Etiquette for Attorneys-at-Law) Rules** | Limits on advertising, touting and fee-sharing with non-lawyers | Legal category: flat listing fee, factual listings, reviews only if allowed, written confirmation from the lawyer partner (12.10) |
| 20.10 | **CA Sri Lanka Code of Ethics** (and CIMA, ACCA codes) | Referral fees and commissions generally need disclosure to the client | Fee disclosure on accounting listings and orders (12.10) |
| 20.11 | Card scheme and gateway rules | Card data security; merchant of record obligations | Hosted checkout only, so BookOne never sees card numbers. The provider is merchant of record for its orders; BookOne is merchant of record only for its own revenue |

**Agreements** (drafted by the lawyer partner before P1):

- Partner agreement (general: conduct, confidentiality, liability, indemnity, termination, data protection).
- Referral terms.
- Support partner terms.
- Reseller terms.
- Marketplace terms for providers, and marketplace terms for customers.
- Data processing agreement.
- Customer terms update: grants, partners, marketplace, BookOne's limited role.
- Privacy notice update.
- Code of conduct.
- Review policy.

## 21. Financial risks and controls

| Risk | Control |
|---|---|
| **Lifetime commission liability** (D1) grows with every customer | Lower lifetime rate (15 %); total share cap (35 %); commission only on cleared, net-of-VAT payments; quarterly report of commission as a share of revenue per plan, with an alert above a set ratio; terms allow changes for new attributions |
| Clawback after payout (refunds, chargebacks) | 45-day hold; yearly plans released monthly; netting against future commission; repayment above a threshold |
| Fraud (self-referral, shells, fake reviews, collusion) | Rules in 9.8, CG-R06, payout holds, manual review, four eyes on manual changes and large runs |
| Paying the wrong account (account takeover) | Verified accounts in the partner's own name; two-factor re-confirmation; 7-day payout pause after changes; notices to old and new contacts |
| Withholding or VAT mistakes (penalties) | BookOne's own withholding feature; rates as data confirmed by the tax partner; CG-R04; withholding certificates generated; VAT invoices required from registered partners |
| Providers not paying fees | Credit limit; statements monthly; listings paused at 30 days; suspension at 60 |
| Reseller default | Monthly invoicing; client protection (11.6) moves clients to direct billing so BookOne keeps the customer and the revenue |
| Provider failure after payment (customer loses money) | Vetting, insurance where needed, ratings, dispute process, termination, credit limits; clear terms that the provider is responsible. BookOne holds no money, so it cannot refund for the provider. The brand risk is managed by quality control, not by taking on payment risk |
| Brand damage from a partner's work | "Provided by {Partner}" labelling everywhere; listing review; certification; quick removal; public quality metrics |
| Regulatory change (payments, data protection) | Agent model and no money held keep exposure small; the lawyer partner reviews yearly |
| Concentration (one reseller with many clients) | Client protection; BookOne keeps the direct relationship (owners accept customer terms themselves) |
| Operating cost of payouts | Monthly runs, minimum payout, bank file batches, automation |

## 22. Scale

Design targets: 100,000 companies, 10,000 referrers, 1,000 support partners and resellers, 500 providers, 50,000 orders a month.

- **Money runs are worker jobs** (`apps/workers`), idempotent and resumable:
  - accrue per payment (unique key);
  - release by date;
  - payout run built from released balances;
  - fee statements per provider.
  - Each run writes a run record with counts and totals, compared with the ledger by CG-R01–R04.
- **Indexes:**
  - `(tenant)` on subscriptions, attributions and grants;
  - `(partner, created_at)` on ledger rows;
  - `(status, sla_first_due)` on tickets;
  - `(partner, status)` on orders;
  - `(category, status)` on listings, with a text search index on listing titles and summaries.
- **Partitioning:** `external_access_log` and `referral_clicks` by month; ledger rows by year once large.
- **Grant checks on every request** use a cached lookup keyed by membership, with a short life (30 seconds) and immediate invalidation on revoke (a version counter in the membership row).
- **Ticket routing and service-level timers** run every minute from the business calendar.
- **Directory and marketplace search:** Postgres full-text first; a search service only if needed.
- **Fraud scoring:** rules first (9.8); a score per partner from patterns (cancellation rates, shell indicators) when volume needs it.
- **Partner self-service:** onboarding, documents, statements and payouts without operator work except reviews and approvals.
- **Languages:** strings ready for Sinhala and Tamil from the first release; translation after launch.
- **Regions:** districts on partners and listings; directory filters by district.

## 23. Brand and community

### 23.1 Brand

- One BookOne brand. Partners use "BookOne Certified Partner", "BookOne Reseller" or "BookOne Services Provider" badges by tier, following brand guidelines (logo use, colours, wording).
- **No white label in v1.** Resellers show "powered by BookOne".
- Partners may not use "BookOne" in their company name, domain or social handles. The reserved site names list (item 11) also reserves `bookone*`.
- A **public partner directory** on the BookOne website (opt-in per partner): find a support partner, reseller or provider by district, language and industry.

### 23.2 Certification and academy

- Courses in the Hub Academy: BookOne basics, accounting in BookOne, VAT and withholding in BookOne, inventory and POS, support practice and the code of conduct.
- Exams with pass marks. Certificates expire after 2 years, or at a major release if the course changes.
- **Support partners and resellers** need at least one certified member per 25 clients (setting) to stay listed.
- Certified members get a badge on tickets and in the directory.
- Follows the expert certification pattern (qualifications on record).

### 23.3 Community

- Partner news in the Hub.
- A quarterly partner meeting (online).
- Early access to new modules for Gold and Platinum partners.
- A feedback channel into the roadmap.
- An annual partner award.
- Case studies with partners' consent.

### 23.4 Code of conduct (all partners)

- **Honesty:** no false claims about BookOne, prices or income; no guarantees of tax or legal outcomes.
- **No spam.** Partners follow the rules of the channels they use.
- **Never ask for passwords.** Use grants.
- **Respect customer data:** use it only for the granted purpose; confidentiality.
- **Disclose fees** where the profession requires it.
- **No recruiting for pay.** Commission is for customers, not people.
- **Clear identity:** always say you are a partner, not BookOne.

Breaches lead to a warning, suspension or termination, depending on severity. Fraud and data misuse go straight to termination.

## 24. Cross-cutting edge cases

- **One person, many hats.** A user is an owner of their own company, a member of a partner, and an external member of a client. Context switch: the ERP company switcher shows "My companies" and "Clients (as {Partner})"; the banner always shows the context.
- **A partner is also a customer.** Its own company pays BookOne like any customer. It cannot be attributed to itself (G26). It can be a support client of another partner.
- **BookOne staff as partners.** Not allowed while employed (7.5). BookOne's own support is the `bookone` partner organisation.
- **Customer company closes** (business closed). Subscription cancelled; attribution ends; client links end; grants end; open orders follow cancellation rules; data retained as the archive policy says.
- **Company archived and restored** (tenant backup). Partner data is not restored (15.6). The restored company starts clean; an operator can re-link with evidence.
- **Plan downgrade removes a module a grant uses.** The grant stays but acts only within the remaining modules (module ceiling). The partner sees "This company no longer has {module}".
- **Operator mistakes.** Every operator change is in `platform_audit_events`. Money changes need four eyes; access changes are reversible (revoke) and logged.
- **Time zones and dates.** All dates are Colombo time for runs, statements and service levels. Timestamps are stored in UTC.
- **Large customers with many companies** (groups). Each company has its own grants and orders. A group-level partner relationship is not in v1.
- **Partner disputes BookOne's decision** (attribution, termination, dispute outcome). Appeal to a second operator within 14 days. Then the agreement's dispute clause (mediation, then courts of Sri Lanka).
- **Service outage.** Runs resume from where they stopped. Webhooks retry. Grants fail closed (no access when the check cannot be made).

## 25. Tests

Every release brings its tests first (Rule Zero for money and access), then the code.

### 25.1 Unit (`packages/partners`)

- Commissionable amount: every inclusion and exclusion, discounts, credit notes.
- Commission maths: half-up rounding at every boundary, yearly releases, caps.
- Attribution: source priority, windows, locks, win-back, same-owner rule, every exclusion.
- Grant validity: times, statuses, overlap rule, sensitive jobs, caps.
- Order state machine: every allowed and refused transition.
- Fee maths per model; credit lines.
- Service-level timers across holidays and weekends.

### 25.2 Postgres guard tests

- G26, G27 and G28: every refusal in 18.1, and the maintenance path.
- Row-level security: partner isolation; Hub sessions cannot read tenant tables; ERP views filtered by company.

### 25.3 Detectors

- CG-R01 to CG-R08 with planted good and bad cases (difference in cents where money is involved), as for every family.

### 25.4 Golden company GC-014 "BookOne platform"

Events, each with an expected entry in the platform billing company:

1. Monthly subscription invoiced and paid.
2. Yearly subscription paid, with commission released monthly.
3. Commission accrual.
4. Payout with withholding above the threshold.
5. Payout below the threshold.
6. Refund after payout, then clawback netted next month.
7. Chargeback.
8. Wholesale invoice to a reseller.
9. Marketplace fee statement with a refund credit.
10. VAT-registered partner's commission invoice.

Answer keys go to expert certification (`EXPERT_CERTIFICATION_DESIGN.md`).

### 25.5 Browser tests

The main flows of section 9.12, 10.6, 11.7 and 12.11 in the Hub and the ERP, at 1920, 1366×768, 768×1024 and 390×844, with the layout checks (no overlap, no sideways scroll, controls off the edges).

### 25.6 Security tests

- A revoked grant ends a live session on the next request.
- An expired grant cannot be used.
- A member removed from a partner loses every external membership.
- No route in the ERP is reachable from an external membership beyond its job.
- Bank-detail changes pause payouts.
- Gateway notices with a wrong signature, amount or order are refused.

### 25.7 Load tests

Commission run over 100,000 payments; payout run over 10,000 partners; grant checks under 1,000 concurrent external sessions.

## 26. AgentBridge and AI

- **Later, not in v1:** a partner API on the AgentBridge OAuth pattern (consent, scopes, token scopes intersected with current grants), so a partner's own tools can read the clients they hold grants for.
- **The built-in AI** (item 9) may help support partners draft ticket replies and summarise a client's setup state. It runs only inside a grant's job and logs to the same access log. The AI suggests; a person sends.
- AI never decides attributions, payouts, disputes or grants.

## 27. ERP docs pages

New help pages (in the BookOne docs design):
- Services and the marketplace (ordering, paying a provider, bill drafts, disputes);
- Who can see my books (grants, the access log, revoking);
- Support partners (choosing, changing, getting help);
- Invite and earn (how referral works, the welcome discount);
- Subscription and billing (plans, invoices, dunning, billed by a reseller).

The Partner Hub has its own help: programme rules, payouts and withholding, the code of conduct, listing guidelines, the academy.

## 28. Releases

| Release | What | Migration | CoreGuard |
|---|---|---|---|
| **P0** | Foundations: the platform billing company; plans, prices, subscriptions, platform invoices and payments, dunning (section 6); two-factor sign-in; notifications; partner registry, onboarding, documents, agreements, the Hub shell (section 7). Legal agreements drafted and confirmed | 090 | G26 parts 1 and 6 |
| **P1** | Referral programme: codes, links, leads, attribution, disputes, commission ledger, monthly runs, payouts with withholding, statements, fraud review (section 9) | 091 | G26 parts 2–4; CG-R01–R04, CG-R06 |
| **P2** | Access grants and support partners: grants, external memberships, the access log, Company → Access, support links, tickets, service levels, escalation, client health, certification v1, emergency access (sections 8, 10) | 092 | G27; CG-R05 |
| **P3** | Resellers: billing owner, wholesale invoices, client creation, reseller admin grant, client protection (section 11) | 093 | G26 part 5; CG-R08 |
| **P4** | Marketplace v1: categories, listings and review, fixed-price and subscription-service orders, M1 on providers' own gateway accounts and M2 bank transfer, provider invoices in their BookOne companies, customer bill drafts, cancellations and refunds, disputes, reviews, fee statements (section 12) | 094 | G28; CG-R07 |
| **P5** | Marketplace v2 and community: quotes and change orders, provider performance ranking, public directory on the website, academy courses and tiers, Sinhala and Tamil, partner API | none new expected | as needed |

P1 can launch with BookOne's six partners as the first referrers while P2 is built. P4 launches with the six partners as the first providers.

Each release follows the definition of done in `ROADMAP_REMAINING.md`. Before each production release:
- the CHG names its CoreGuard rules;
- tests are written first;
- the full checks and gate pass;
- the staging check is done;
- the lawyer's and accountant's confirmations for that release's items in section 20 are recorded in the CHG.

## 29. Decisions (owner, 2026-12-14)

| # | Decision | Effect |
|---|---|---|
| D1 | **Referral commission is recurring for as long as the customer stays with BookOne** | Lifetime commission on every cleared payment (9.4); safeguards in 9.2 (rate, cap, hold) and 21 |
| D2 | **Both support partner and reseller models** | Sections 10 and 11; a partner can hold either role, not both for the same client |
| D3 | **Agent model; BookOne does not hold money; best compliance** | Providers are sellers of record and are paid directly (12.5); BookOne invoices only its fee (12.8); G28 part 5 |
| D4 | **External partner members do not count against the plan's user limit** (recommendation accepted) | Separate cap on external memberships per company (8.7, G27 part 6) |
| D5 | Recommendations in this design are accepted as the defaults ("i ll move with your recommendations") | Every default below and in the tables is a versioned setting; open questions keep their recommended default unless changed |

## 30. Open questions (recommended answer first; it is the default if not changed)

1. **Q1 Rates.** Referral 15 % lifetime; support share 20 %; reseller wholesale discount 30 %; marketplace fee 10 % (hardware 5 %, legal flat). Or different numbers from BookOne's margins?
2. **Q2 Terms changes and leaving.**
   - Existing attributions keep their rate.
   - Terms may change for them only with 90 days' notice and only where the agreement allows.
   - A referrer who leaves of its own accord keeps earning for as long as its customers pay (D1).
   - The lawyer confirms.
3. **Q3 Hold period.** 45 days after clearing. Or 30 (faster payouts, more clawbacks)?
4. **Q4 Tier rates.** One rate per role in v1; tiers give placement, badges and early access. Higher rates per tier later if needed.
5. **Q5 White label for resellers.** No in v1 ("powered by BookOne"). Reconsider for large resellers later.
6. **Q6 Services menu.** Visible by default; an owner can hide it for the company.
7. **Q7 Self-billing.** Partners issue their own invoices (BookOne generates the draft). BookOne self-bills only if the Inland Revenue Department allows it.
8. **Q8 Unclaimed commission** (no valid payout details for 24 months). Kept as owed. What happens after is decided by the lawyer; no forfeiture by default.
9. **Q9 Death of an individual referrer.** Released amounts paid to the estate. Attributions end at the date of death unless the referrer named a successor in the Hub (offered, optional).
10. **Q10 Providers must run their company on BookOne.** Yes, with a free Partner company plan. Exceptions only by operator approval, with invoices uploaded per order.
11. **Q11 Accounting for commission.** Expensed with the matching revenue (13.1); the accountant confirms. Also confirm BookOne's VAT registration status for fees.
12. **Q12 Two-factor method.** Authenticator app by default; SMS fallback.
13. **Q13 Public directory.** Yes, opt-in per partner, on the BookOne website, from P5. Inside the ERP from P2.
14. **Q14 Hosting location.** Confirm where production data is hosted, for the Personal Data Protection Act's transfer rules, and record it in the privacy notice.
15. **Q15 External membership cap.** 10 per company. Raise per plan if needed.
16. **Q16 Sinhala and Tamil.** After launch; strings ready from P0.

## 31. Not in this design

- Multi-level or override commissions (prohibited by principle 3 and 20.1).
- BookOne collecting or holding money for partners (D3).
- Foreign-currency subscriptions and payouts (item 9).
- Group-level partner relationships across several companies of one owner (later).
- White-label BookOne (Q5).
- Partner API (P5 / section 26).
- Marketplace for physical goods beyond the hardware category, and logistics.
