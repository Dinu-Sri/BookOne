# CHG-20261214-brand-websites-r2a — Brand websites, release R2 part a: data and CoreGuard rules

Status: done (v2.67.0).

- Author/agent and date: Claude (Opus 5.5), 2026-12-14. Owner instruction (2026-12-14): "start the R2". Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md, release R2 (migration 089, G25, CG-C01, CG-C02, `__Host-` session cookie, `apps/storefront` with template 1, COD and bank transfer, staff confirmation).
- R2 ships in four parts, each a release of its own:
  - **R2a (this record):** migration 089, guard G25, checks CG-C01 and CG-C02, the server-side price quote, reserved site names, brand on web-order invoices.
  - **R2b:** E-commerce → Websites screens (list, new website, site editor).
  - **R2c:** Storefront API, checkout into CommerceBridge, staff confirmation.
  - **R2d:** `apps/storefront` with template 1 and its Docker image, and the `__Host-` session cookie, which must be in place before the first shop goes live (design 5.1).
- Product version: 2.66.2 → 2.67.0. CoreGuard 2.21.0 → 2.22.0.
- QA repository: no rule or case changed yet; external UX/UXW/WB refs: none; pinned QA revision unchanged. The business rules for website pricing and brand are in the design (sections 5.5, 10) and below.

## CoreGuard impact (required)

Written before the code (Rule Zero step 2). New:

- **Guard G25** (migration 089), refusing:
  1. A channel with a brand whose location belongs to another brand, or no brand. A location can't change brand while a channel with a brand uses it. A channel's brand is set before its first posted order: once an order of the channel has an invoice, its brand cannot change, so CG-C02 never judges invoices posted before the brand was chosen.
  2. A website whose channel is not a `bookone_site` channel of the same company and brand with a location. A website's brand, channel and company never change. A closed website stays closed.
  3. A website address of another company's website. An address keeps its host and website, and a removed address stays removed.
  4. An order's price quote changed once written.

  The database also enforces, beside G25: one open website per brand, one site name and one live address per host across BookOne, and one primary address per website. Websites and addresses are never deleted (outside maintenance).
- **CG-C01** (high, new family C, area commerce): a posted website order whose invoice does not match the price quote it was placed at. Problems it reports:
  - no quote;
  - quote arithmetic that does not add up (line = quantity × price − discount; total = lines − discount + delivery + VAT);
  - invoice lines (product, quantity, price, discount, line total) unlike the quote's;
  - delivery fee, VAT or total unlike the quote's;
  - a quote naming a price list the company does not have, or a line said to come from that list for a product the list does not carry.
- **CG-C02** (high): an invoice from a channel with a brand that does not carry that brand, or whose location is not that brand's.
- Registered in: checks index, ratchet (66 checks, guard G25, financial surface entries), registry test, guard manifest, error map, labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE, CHANGELOG; ruleset lock regenerated.

Existing checks that cover the rest: web-order invoices still post through `createCommercialDocumentWithUser` and `packages/ledger-core`, covered as before by G01–G06, CG-L01–CG-L15, CG-T01, CG-T02 and CG-S01.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| CG-C01: the quote's prices equal the channel's price list "as it was when the order was placed" | CG-C01 checks the list exists and carries each product the quote says came from it; G25 makes the quote write-once; the quote function is unit-tested against the list | Price list items are updated in place (migration 057), so a past price cannot be read back later. A price history table would be a change of its own. |
| `__Host-` session cookie in R2 | In R2d, with the shop app | It only matters once a shop runs on a subdomain of the ERP's domain, and it signs everybody out once; shipping it with the shops keeps that to one release |

## What changed

- `packages/db/migrations/089_brand_websites.sql`: `commerce_connections.brand_id`, `commerce_orders.quote_json`; tables `storefront_sites` and `storefront_site_hosts` with row-level security; `storefront_resolve_host(host)` and `storefront_site_name_taken(name)` (SECURITY DEFINER, for the shop app in R2c/R2d); the G25 triggers and unique indexes. Drizzle models gain the two columns; the two SQL-only tables are kept out of `drizzle-kit push` (`'!storefront_*'`).
- `packages/coreguard`: checks CG-C01 and CG-C02 (`src/checks/commerce/`), area `commerce` ("Online sales" in Control Room), G25 in the manifest, version 2.22.0. The test schema gains the CommerceBridge tables (`test/fixtures/commerce_base.sql`).
- `packages/commerce/src/storefront-quote.ts`: the price quote. Each line from the channel's price list (sale and quantity tiers, through the same `channelPrice`/`unitPriceFor` the Commerce API uses) or the sell price; delivery rules flat, free above an amount, by district, pickup; VAT on the goods, half a cent up, as a sales invoice (`vatOn`); the delivery fee is freight, without VAT; a company not registered for VAT charges none. Up to 50 products and 999 of one product per order. `sameTotal` accepts a browser total only to the cent.
- `packages/commerce/src/site-names.ts`: the one reserved list (BookOne's own names, staging's names, anything starting with "bookone") and the name shape the database also checks.
- Web-order invoices carry the channel's brand: the commerce actor carries `brandId` from the channel, and `apps/web/src/lib/commerce-runtime.ts` passes it to `createCommercialDocumentWithUser`. With no brand on the channel nothing changes (the brand still comes from the location, as before). `commerce-runtime.ts` joins the financial surface (84 entries).
- Company backups: websites and their addresses stay with the original company, like the CommerceBridge channels (site names and addresses are unique across BookOne). Pilot clean-up deletes them before the channels.
- No screen changed: nothing a user sees until R2b. UI rulebook checklist: not applicable (no UI).

## Business behaviour preserved

- Every existing channel has no brand, so G25 part 1 and CG-C02 do not apply to it and its invoices post exactly as before.
- No existing order has a quote; CG-C01 looks only at orders of `bookone_site` channels, which do not exist yet.
- Invoice posting, VAT, stock and ledger paths unchanged.

## Tests

Written first and failed before the code: the G25, CG-C01 and CG-C02 tests stopped with ENOENT on `089_brand_websites.sql` (the test harness loads it; it did not exist yet); the registry test failed on the guide severities, the ruleset lock and the ratchet until the registrations.

- `packages/coreguard/test/brand-websites-g25.postgres.test.ts`: 23 guard tests: channels (same brand accepted, other brand or no brand refused, brand set only before the first posted order, a location keeping its brand), websites (right channel only, brand and channel fixed, live/paused/closed, never deleted, one open per brand, name shape), addresses (once while not removed, host and website fixed, one primary, lower case), `storefront_resolve_host`, `storefront_site_name_taken`, and the quote written once.
- `packages/coreguard/test/detectors/CG-C01.test.ts` (7 cases) and `CG-C02.test.ts` (5 cases); planting in `test/detectors/commerce-plant.ts`.
- `packages/commerce/test/storefront-quote.test.ts` (15): the detector's order to the cent, sell-price fallback, sales and tiers, VAT not registered, repeated products, each delivery rule, refusals, the arithmetic CG-C01 checks, VAT equal to `vatOn` over 8,109 amounts and 4 rates, browser totals, prices with VAT.
- `packages/commerce/test/site-names.test.ts` (4).
- `packages/auth/test/tenant-archive.test.ts`: websites stay out of backups. `coreguard-errors.test.ts`: G25 wording.

## Checks run

- `pnpm lint`: 0 problems. `pnpm typecheck`: 0 errors.
- `pnpm turbo run test --continue`: all 11 packages pass (accounting 402, agent-bridge 194, ai 22, auth 477 + 141 skipped, commerce 97, coreguard 91 + 444 skipped, coreguard-worker 14, db 7, ledger-core 10, print-design 25, statement-import 48).
- CoreGuard on the local Postgres test database (`COREGUARD_REQUIRE_POSTGRES=1`): 90 files, 535/535, none skipped (G25 23, CG-C01 7, CG-C02 5, registry 10, every earlier guard and detector).
- Auth on the local Postgres test database (pilot on), all files at once while the CoreGuard run shared the database: 608 passed, 9 skipped, 1 failed. Three files failed from contention:
  - P05 timed out at 20 minutes;
  - `coreguard-platform-paths-postgres` hit a deadlock;
  - `coreguard-app-login-postgres` had its clean-up hook time out.

  Re-run one at a time:
  - app-login 7/7;
  - platform-paths 9/9 tests passed, but its clean-up hook (`closePlatformDb` and pilot clean-up) went over its 10-second limit on this machine;
  - P05 at 200 runs timed out again at its 20-minute limit (`max(900 s, runs × 6 s)`). It does not touch R2a code: it posts ordinary sales and purchases through `createCommercialDocument`.
  - P05 alone at 40 runs (`COREGUARD_PROPERTY_RUNS=40`) passed in 271 s, about 6.8 s a run, so 200 runs need about 23 minutes on this machine. The property holds; the limit is a timing limit of this machine. P05 had always been skipped in earlier local runs, so there is no earlier local time to compare with.
- Schema push and migration 089 applied to the local test database (`init-db`: "Applied 089_brand_websites.sql").
- CoreGuard gate 5e073c2..4e29bf7 (the release commit): 46 files changed, 30 on the financial surface (84 entries); CI-1 to CI-12 passed.
