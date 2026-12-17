# CHG-20261217-vat-on-delivery — VAT on website delivery fees, a company setting

Status: done, v2.70.0.

- Author/agent and date: Claude (Opus 5.5), 2026-12-17. Owner instruction (2026-12-16), answering "Should VAT apply to website delivery fees?": "Make it a setting". Owner rule: where more than one approach is valid, it becomes a company setting with the recommendation as the default.
- Product version: 2.69.0 → 2.70.0. CoreGuard 2.22.0 → 2.23.0 (CG-C01 revision 2). Financial surface unchanged (86 entries).
- Design: docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.5 and 10 (updated); closes the "VAT on the delivery fee" open item of CHG-20261216-brand-websites-r2c.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it is

- **Setting:** Tax → VAT settings → **Delivery fees** → *VAT on delivery fees*: **Charge VAT (recommended)** or **Outside VAT**. Stored in `sales_settings.vat_on_delivery` ('1' default, CHECK '0'/'1'), added by migration `095_vat_on_delivery.sql` (additive, idempotent; 090–094 stay reserved for the partner programme).
- **Why charge VAT is the default:** a delivery fee the seller charges is usually part of the taxable supply, and BookOne already puts VAT on a supplier's delivery charge on a local purchase (golden GC-001 E10). No website is live anywhere yet, so the default changes no existing order.
- **Quote** (`storefront-quote.ts`): with the setting on and the company VAT registered, VAT = rate × (goods − discount + fee), half a cent up; the quote records `vatOnDelivery: true`. Off, or an R2c quote without the field: the fee is outside VAT as before.
- **Posting** (`postSiteOrder`): a quote with `vatOnDelivery` posts the fee as a line without a product, "Delivery: {rule}", quantity 1, income account 4050 Delivery charges, and freight 0; the invoice's own VAT then equals the quote's. Otherwise the fee stays freight (posted to 4050 outside VAT since v2.69.0). The order's quote decides, never today's setting, so changing the setting never changes an order already placed.
- **App:** the posting port line gains an optional `productId` and `accountCode`; `commerce-runtime.ts` passes the account for a line without a product; `commercial-docs.ts` makes sure 4050 exists when such a line uses it.
- **Storefront API:** `GET site` returns `vat.onDelivery`, and quotes carry `vatOnDelivery` (docs/STOREFRONT_API.md).
- **Scope:** only BookOne websites, where BookOne works out the tax. WooCommerce and custom shops keep posting shipping as freight; the store decides their tax.

## CoreGuard impact (required)

- Rules and tests were written before the code (Rule Zero).
- **CG-C01 revision 2:** the invoice's delivery fee is its freight plus its lines without a product, and the line comparison covers product lines only. A fee posted the wrong way still differs from the quote in VAT and total. New detector cases:
  - a VAT-on-delivery order invoiced with a delivery line (passes);
  - one invoiced as freight with VAT on the goods only (finds `vat` and `total`);
  - a fee charged twice, as freight and as a line (finds `delivery` and `total`).
- CoreGuard 2.23.0, CHANGELOG entry, `ruleset.lock.json` regenerated (66 checks, 10 guard migrations). Migration 095 is not a guard migration and is not in the Postgres test harness: its test schema has no `sales_settings` (see the CI note below).
- No new guard: G25 already keeps the quote (and so `vatOnDelivery`) as written. The posting builder is unchanged: a delivery line is an ordinary free-text sales line.
- Known limit: a header discount is spread over all lines, the delivery line included. Websites have no coupons yet; when they come (later release), CG-C01 and the quote must agree on that spread.

## Tests and checks run

- Commerce (152): five quote tests (VAT on the fee; off or missing; not registered; pick-up; rounding of goods and fee together against `vatOn`) and four website-order tests (quote and shop info; posting as a delivery line on 4050 with no freight and stock taken only for products; freight when off; the order keeps its quote after the setting changes). One R2a quote expectation gained `vatOnDelivery: false`.
- CoreGuard CG-C01 detector tests on Postgres: 16 pass (2 of the 3 new cases failed before revision 2, as expected; the third, already caught by the VAT check, is kept as a guard).
- Local run (bookone_pilot):
  - `GET site` returned `onDelivery: true`. A quote for 2 × 590 + 350 courier gave VAT 275.40 and total 1,805.40. Checkout placed LANKATEA-261217-0001.
  - The setting was saved as Outside VAT on screen. The database showed only `vat_on_delivery` changed, and a new quote gave VAT 212.40 and total 1,742.40.
  - Staff then confirmed the earlier order. INV-20261217-0004 has subtotal 1,530, VAT 275.40, freight 0 and a "Delivery: Courier" line. Its journal is Dr 1300 1,805.40; Cr 4000 1,180, Cr 4050 350, Cr 2200 275.40; Dr 5000 / Cr 5100 600.
  - Sentinel: CG-C01 and CG-C02 pass on all local website orders. The three findings (CG-A01, A05, A08) are the pre-v2.69.0 invoice INV-20261216-0002, already recorded in R2c.
  - The local setting was put back to the default.
- Full `pnpm lint`, `pnpm typecheck` and `pnpm turbo run test --continue` passed (11 of 11), and the CoreGuard gate against 235c722 passed (CI-1 to CI-12).
- **CI failure on 0342be2, fixed:** both GitHub Actions runs (Production Check and the Docker web image) failed in `@bookone/coreguard#test`: 16 Postgres suites stopped with `relation "sales_settings" does not exist`. The cause was that 095 had been added to `test/pg-harness.ts`, which applies guard migrations onto a small test schema that has no `sales_settings`. The local full run had skipped the Postgres suites (no database configured), and only the CG-C01 detector tests had been run on Postgres. Fix: 095 was taken out of the harness list. The whole CoreGuard suite then passed on the local Postgres test database: 90 files, 538 tests. From now on the full CoreGuard Postgres suite runs before any push that touches migrations or the harness.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- The setting is a `SelectRow` (registry `SelectField`) in the existing VAT settings form, with its own "Delivery fees" section. No native select. The save is the existing shared submit, one primary button.
- Calm wording: two short choices, the recommended one marked; one line of help.
- **Layout, checked at 1920, 1366 × 768, 768 × 1024 and 375 × 812. Found and fixed:**
  - the recommended choice was cut off at 1366 (shorter label, wide row);
  - on a tablet the wide row squeezed the two-sentence help into a tall column (one sentence now; the side panel already says changes apply to later documents).
- Seen, not changed (outside this change): at phone width the "VAT on shared costs" card squeezes its title beside its save button.
- Shared consumers: `saveVatSettingsFromForm` writes the VAT columns only. A form without the new field keeps the default. Sales settings never write it.

## Files

- `packages/db/migrations/095_vat_on_delivery.sql`, `packages/db/src/schema/sales-settings.ts`
- `packages/commerce/src/{storefront-quote,service,types,catalog,pg-store,memory-store}.ts`; tests `storefront-quote.test.ts`, `site-orders.test.ts`
- `packages/coreguard/src/checks/commerce/CG-C01.ts`, `src/version.ts`, `package.json`, `ruleset.lock.json`, `test/detectors/{CG-C01.test.ts,commerce-plant.ts}`; `docs/coreguard/CHANGELOG.md`
- `apps/web/src/app/actions/{sales-settings,commercial-docs}.ts`, `apps/web/src/app/tax/vat/page.tsx`, `apps/web/src/lib/{commerce-runtime,storefront-api}.ts`
- Docs: `docs/STOREFRONT_API.md`, `docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md`, help `content/docs/tax/index.mdx`, `content/docs/ecommerce/online-orders.mdx`; this CHG, TASK_LOG, PROJECT_STATUS, ROADMAP_REMAINING.

## Open

- Coupons on websites (later): decide whether a header discount reaches the delivery line.
- Older commerce invoices with shipping: unchanged; the correction still needs the owner's approval (CHG-20261216-brand-websites-r2c).
