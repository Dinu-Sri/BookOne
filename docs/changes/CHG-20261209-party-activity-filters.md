# CHG-20261209-party-activity-filters — Customers and vendors: brand and location filters, last activity

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-09.
- Product version: 2.49.0; base 9eab51e (v2.48.3) on master.
- QA repository revision and companion PR/change ID: none yet.
- Intended behaviour: Parties → Customers / Vendors get **Brand** and **Location** filters and a sortable **Last activity** column. Parties have no brand or location; their documents do (`business_documents.brand_id`, `location_id`). Example: Alpha has an invoice (brand A, Colombo) and a quotation (brand B, Kandy). Brand B → Alpha listed; brand A at Kandy → not listed (both must be on one document); sorted by last activity, most recent first → Alpha (2026-12-01) before Bravo (2026-10-15); parties with no documents last, "None yet".
- Customer documents: quotation, sales order, sales invoice, customer invoice, POS sale, sales return, returned cheque, customer debit note. Vendor documents: purchase order, goods receipt, purchase, import purchase, cash purchase, purchase return, vendor bill. Voided documents and status `void` excluded. A dual party is matched by role-specific documents only.
- Existing behaviour that must remain correct: search, code / name / balance sorting, paging, archive / restore / delete, delete blockers, balances; `listPartyOptions` (used by document forms) is unchanged because it passes `kind` with no brand or location and `sort: 'name'` (the filter keeps all rows and order).
- Changed paths: `apps/web/src/lib/party-activity.ts` (new, pure), `apps/web/src/app/actions/parties.ts` (`PartyListFilter.brandId`, `locationId`, sort `activity`; `PartyRow.lastActivity`; one extra read of documents for customer/vendor lists), `apps/web/src/app/parties/customers/page.tsx`, `apps/web/src/app/parties/vendors/page.tsx` (URL `brand`, `location`; options from `listProductDimensionOptions`), `apps/web/src/components/parties/party-list.tsx`, `apps/web/src/app/globals.css`, docs page `sales/customers-and-vendors.mdx`.
- Accounting, stock, tenant and access: read-only. Tenant bound (`withTenantContext`, `tenant_id` filter); brand/location ids from the URL must be UUIDs or are ignored; brand options follow the user's dimension scope.
- Migrations: none.
- Checks executed: `packages/auth/test/party-activity.test.ts` failed (module missing), then 7/7; web typecheck; full workspace lint, typecheck and test; CoreGuard gate.
- Not run: the screens on staging (after the image is out), at 1920, 1366×768 and 768.

## UI/UX impact

- Registry `SelectField` for both filters (no native select); existing `.party-toolbar-filter` class reused from Chart of accounts; toolbar aligns to the bottom edge when filters are shown (`.party-toolbar.has-filters`). Sort header follows the existing Code / Name / Balance pattern.
- Consumers: Customers and Vendors lists only.

Review checklist:
- [x] Purpose sentence and one primary action (New customer / New vendor)
- [x] No jargon; "Last activity", "None yet"
- [x] Sentence case
- [x] Only applicable controls: filters appear only when the company has brands or locations
- [x] Status words (n/a)
- [x] Money unchanged
- [x] Empty state says how to clear the filter
- [x] Nothing posted
- [x] No browser pop-ups
- [ ] Checked at 1920, 1366×768 and 768 on staging — after deploy
- [ ] Layout looked at on staging — after deploy
- [x] Registry controls only

## CoreGuard impact

- Financial surface touched: `apps/web/src/app/actions/parties.ts` (`listParties` only: one extra read of `business_documents`, filter and sort in memory). No write, no posting, no change to balances.
- Behaviour before → after (LKR): a customer with LKR 58,000 open on INV-20261208-0001 shows LKR 58,000 before and after; only which rows are listed and their order change.
- Guards/checks that cover this: **CG-A01** (AR control = open customer documents) and **CG-A02** (AP control = open supplier documents) cover the balances the list shows, which come from the unchanged `postedObligationSql()` query; **CG-L06** (reference across companies) and **CG-P03** (row-level security on company tables) cover tenant isolation of the new read, which also runs in `withTenantContext` with a `tenant_id` filter.
- Guards/checks added or changed: none — covered by CG-A01, CG-A02, CG-L06, CG-P03.
- Golden events, properties: none. CoreGuard version: unchanged.
