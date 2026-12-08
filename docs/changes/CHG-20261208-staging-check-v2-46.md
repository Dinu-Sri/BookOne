# CHG-20261208-staging-check-v2-46 — staging check of v2.46.0 and two screen fixes

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-08. Owner instruction: "after that u can start phoase one. i think it will cover our earlier push tests in browser through crome extention as well" (2026-12-08).
- Product version and base: 2.46.0 → 2.46.1; base `46dd681`. CoreGuard version unchanged (2.7.0).
- QA repository: no rule or case changed. External UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.
- Also in this commit (documents only): `docs/EXPERT_CERTIFICATION_DESIGN.md`, `docs/ASSETS_MODULE_DESIGN.md` (maintenance and upgrades for every kind of physical asset, not only vehicles) and `docs/ROADMAP_REMAINING.md` (order of the next work; the four industry modules: manufacturing, restaurant, hotel, property).

## Staging check of v2.46.0

On https://bookone.clossyan.com (v2.46.0 · 46dd681), Chrome, 1920×855, company "ZZ-TEST v2.46 VAT" (VAT registered, 18 %). Inventory, POS and Rental were turned on for that test company only.

| v2.46.0 feature | Result | Journal seen |
|---|---|---|
| Customer advance with VAT | Pass | 1100 D 59,000 / 2410 C 50,000 / 2200 C 9,000 |
| Advance applied to a tax invoice of 118,000 | Pass | 1300 C 59,000 / 2410 D 50,000 / 2200 D 9,000; output VAT left is the invoice's 18,000 |
| Credit note "Account for lines with no product" (not linked) | Pass | 4000 D 1,000 / 1300 C 1,000 |
| Same, linked to the invoice | **Fail (F2)** | Save did nothing; only a short toast |
| Supplier rebate 5 % on a bill of 10,000 + VAT | Pass | 2100 D 590 / 6800 C 500 / 2300 C 90; bill balance 11,210 |
| POS mixed tender 2,000 cash + 3,000 card | Pass | 1000 D 2,000 / 1200 D 3,000 / 4000 C 5,000 |
| Hire deposit 1,000 "Use for an invoice" | Pass | 2400 D 1,000 / 1300 C 1,000 |
| Freight VAT on a local purchase | **Fail (F1)** | No freight field on Purchases or Cash purchases |

All 9 entries balanced.

## Fixes

- **F1** — Freight and other charges could only be typed on Import purchase, where VAT is not added. The VAT rule of v2.46.0 for local bills was reachable only through the action (the golden replay). Purchases and Cash purchases now show "Freight / delivery" and "Other charges" (AmountField). The footer adds them, and their VAT on a tax invoice, so the total shown is the total posted (`purchasePreviewTotals` takes `charges`).
- **F2** — A credit note linked to an invoice with an amount line (no product, own account) was stopped by the screen's quantity check, although the server leaves such lines out. The check now uses `returnLinesForQtyCheck` (same rule as the server). The footer of such a credit note now adds the invoice's VAT (`amountCreditNoteTotal`), as the server posts it; before it showed the amount without VAT.

## Found, not fixed

- F3 (minor): on 1920×855 the POS payment box sits low; its "Complete sale" button is partly under the status toast. Clicking still works.
- A credit note not linked to an invoice posts no VAT on a VAT-registered company (it has no invoice kind). Unchanged behaviour; for a VAT credit note, link it to the invoice.
- The "Account for lines with no product" list shows income accounts only; the help text names "discounts allowed", which a new company's chart does not have. Add the account first, or pick an income account.
- Older native controls stay on the screens touched (invoice kind and payment terms selects, hire "Extend hire to" date). Not changed here.

## UI/UX impact

- [x] Purpose sentence and exactly one primary action per view (unchanged)
- [x] No jargon, ids or enums on the main surface
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (charges only on Purchases and Cash purchases)
- [x] Status words plus Badge tone: no new status
- [x] Money with 2 decimals
- [x] Empty and error states say what to do next (unchanged)
- [x] Nothing posted without a person
- [x] No browser pop-ups
- [ ] Checked at 1920, 1366×768 and tablet: v2.46.0 checked at 1920×855 on staging; the fixes of v2.46.1 are to be checked on staging after the image is published.
- [x] Registry controls only for new controls (AmountField); test ids and accessible names of existing controls unchanged

Shared consumers: `purchasePreviewTotals` (new optional `charges`; old callers get the same totals), `preventReturnQtyExceededSubmit` (new optional account; purchase returns unchanged).

## CoreGuard impact (required)

- No posting, ledger, stock or period code changed. The server rules (`commercial-docs.ts`) are unchanged; the screens now send what the server already accepts.
- Checks that watch this area: CG-T01, CG-T02 (VAT of documents vs ledger), G01. The preview now equals the posted total for freight and for amount credit notes.
- Tests first: `purchase-vat.test.ts` (charges, 2 cases) and `return-amount-lines.test.ts` (5 cases) failed before the code.

## Evidence

- Failing first: the 7 new accounting tests (5 failed for the missing functions, 2 for the ignored charges).
- Accounting 346 passed. Accounting and web type checks clean (web `.next` generated types excluded, as before).
- Staging check above. Not run locally: golden replay, browser specs (no server code changed).
