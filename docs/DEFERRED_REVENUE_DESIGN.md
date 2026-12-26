# Deferred revenue (roadmap item 6)

> Owner instruction 2026-12-11: write design docs for roadmap items 5–8 first. Status: **built in v2.106.0** (migration 125, not 084). Section 13 says where the build differs.
> Golden: GC-006 E09, E17a, E24a (rule IT-02, `requiresModule: "deferred revenue schedules"`); E03 already posts and must not change.

## 1. What it is

Some invoices are billed up front for work done over many months: an annual support contract, a SaaS subscription, a year of hosting. The customer owes the whole invoice now and VAT is due now, but the income is earned month by month. BookOne:

1. lets a sales invoice line say **Earn over time** (from month, number of months, income account);
2. on posting, credits the line to a liability, **Deferred revenue** (`2420`), instead of income;
3. keeps a schedule per line, and a month-end **Release revenue** action moves one month from `2420` to income;
4. on a credit note mid-contract, takes back what is not yet earned from `2420` first.

Example (GC-006): on 5 Apr 2026 Pixel Lanka bills Lanka Retail Chain LKR 360,000 + VAT 64,800 = 424,800 for a SaaS subscription 1 Apr 2026 – 31 Mar 2027. The customer owes 424,800 and the IRD is owed 64,800 now. Each month end, 30,000 becomes income. After June, 90,000 is earned and 270,000 is still owed to the customer as service.

## 2. Data (migration 084)

- `sales_settings.deferred_revenue_account_code` (default `2420`). The account is created on first use as a current liability "Deferred revenue". It is **not** a control account: lines on it carry no party, like the golden entries (G10 does not apply); the schedule keeps the customer.
- `inventory_products.earn_over_months` (integer, null = earned at once). A product with it (e.g. "Annual support") pre-fills the line; the person can change it.
- New table `deferred_revenue_schedules`: tenant, `document_id` (the invoice), `document_line_id` (unique), `party_id`, `income_account_code` (e.g. `4010`), `deferral_account_code` (`2420` at the time), `first_month` (YYYY-MM), `months`, `method` (`by_month` now; `by_day` reserved), `amount` (ex-VAT), `credited` (sum of credit notes, starts 0), `status`, `created_by`, `created_at`.
- New table `deferred_revenue_releases`: tenant, `schedule_id`, `month`, `amount`, `transaction_id`, `credit_document_id` (null for a release; set for a credit-note take-back), `created_by`, `created_at`. Unique (`schedule_id`, `month`) for releases. Row-level security like every tenant table.

## 3. The rule (pure, `packages/accounting/src/deferred-revenue.ts`)

Lives beside `advances.ts`; no database. All sums in integer cents.

- `releaseFor(schedule, month)`: 0 before `first_month` or after the last month. Otherwise `left = amount − credited − released so far`, `monthsLeft` = months from this one to the last. The month gets `round(left / monthsLeft)`; the **last month takes the cents** (all that is left). So 100,000 over 3 months is 33,333.33, 33,333.33, 33,333.34; 360,000 over 12 is 30,000 each.
- **By month** (the only method in v1): every month in range is a whole month, whatever day the invoice or service starts. The golden needs this: invoice on 5 Apr, April still releases 30,000 (by days it would be 29,589.04).
- `releasePlan(schedules, month)`: lines due for that month and for earlier unreleased months (months post in order, like `monthsToRun` in `apps/web/src/lib/assets.ts`).
- `creditNoteSplit(schedule, creditNet)`: the credit takes the unreleased part first (`Dr 2420`), the rest from income already released (`Dr 4100` Sales returns, as `buildSalesReturnPosting` does today). The remaining months share what is left, last month takes the cents.
- The invoice posting itself does not change: `buildSalesInvoicePosting` (`packages/accounting/src/engine/document-posting.ts`) already credits a line's `revenueAccountCode`; for a deferred line that code is the deferral account.

## 4. Postings

| Event | Dr | Cr |
|---|---|---|
| E03 invoice INV-0001, 5 Apr | 1300 Accounts receivable 424,800 (CUS-002) | 2420 Deferred revenue 360,000; 2200 Output VAT 64,800 |
| E09 release April, 30 Apr (GC006-J009) | 2420 30,000 | 4010 Subscription revenue 30,000 |
| E17a release May, 31 May (GC006-J016) | 2420 30,000 | 4010 30,000 |
| E24a release June, 30 Jun (GC006-J025) | 2420 30,000 | 4010 30,000 |
| Credit note for the last 9 months (example, after June) | 2420 270,000; 2200 48,600 | 1300 318,600 (CUS-002) |
| Credit note of 300,000 + VAT after June (example) | 2420 270,000; 4100 Sales returns 30,000; 2200 54,000 | 1300 354,000 |

Trial balance checks from the golden snapshots: `2420` credit 330,000 / 300,000 / 270,000 and `4010` credit 30,000 / 60,000 / 90,000 at 30 Apr / 31 May / 30 Jun. Release lines carry no party and memo "SaaS revenue for the month" style text ("Revenue for <month>: INV-0001").

**VAT** stays with the invoice, consistent with advances (`packages/accounting/src/advances.ts`: VAT goes to `2200` when the advance arrives; the liability holds the amount without VAT). A release never touches VAT, so CG-T01 is unchanged. A credit note reverses VAT on the amount credited, as today.

Releases are dated the month end and post through `postOperation` (`packages/ledger-core`) with an operation key, one entry per run, like `runDepreciation` (`apps/web/src/app/actions/assets.ts`). G05 refuses a release dated in a closed month. Undo of an invoice with a schedule is allowed only while no month is released; undo of a run is allowed only for the newest month.

## 5. States

A schedule is **Earning** (months left), **Earned** (all released), **Cancelled** (a credit note took everything left) or **Reversed** (its invoice was undone before any release; shown, not counted). Each month on the schedule shows **To release**, **Released** (date, entry) or **Credited**.

## 6. Screens

- **Sales invoice** (form): on a line's details, switch **Earn over time** with From month (`SelectField`), Months (`TextField`) and Income account (`SelectField`). Under the totals: "LKR 360,000 goes to Deferred revenue and is earned 30,000 a month from April 2026."
- **Sales → Deferred revenue** (`/sales/deferred-revenue`, Overview, `ScreenTabs`): head strip "Still to earn LKR 270,000 · next release June 2026"; tabs **Release** (month, preview table, primary "Release revenue for June 2026"), **Schedules** (List: customer, invoice, from–to, amount, released, left, status; 10 a page, filters status and customer, `SortHead`), **What it posts**.
- **Schedule page** (Record, `ScreenTabs`, Back to list): tabs **Months** (paged, opens on the next month to release) and **Invoice and credit notes**.
- **Product form**: "Earned over … months" field on service products.
- **Dashboard**: attention item **Revenue to release** when a past month is not released. **Close month** (`apps/web/src/app/actions/period-close.ts`) refuses like it does for depreciation: "Release deferred revenue for May 2026 first; then close May 2026."
- Nothing releases on its own (see decision 1). All writes use `withFormPending`; registry controls only; UI checklist in the CHG.

## 7. CoreGuard (Rule Zero)

- **G21** (migration 084, `coreguard.trg_g21_deferred_revenue`): schedules and releases are never deleted; a schedule's invoice, line, customer, accounts, first month, months and amount never change; `credited` only grows and never above `amount`; status moves only Earning → Earned/Cancelled, or Earning → Reversed while nothing is released; a release is in the schedule's range, one per month, written with a live transaction, and the sum of releases + credited never exceeds the amount.
- **CG-A14** (critical): the deferral account balance ≠ Σ (amount − released − credited) of live schedules; a release entry whose debit on the deferral account or credit on the income account ≠ the release amount; an invoice line credited to the deferral account without a schedule.
- **CG-A15** (high): a closed month (period lock) with a schedule month still to release (the missed-run check, like CG-F04).
- Family: both are register-against-books checks, so they use the A family (like CG-A13 for cheques). IDs set in the cross-document review of 2026-12-11: CG-A14 and CG-A15.
- Financial surface (add to `docs/coreguard/FINANCIAL_SURFACE.md` and `packages/coreguard/src/surface.ts`): `packages/accounting/src/deferred-revenue.ts` (already under `packages/accounting/**`), `apps/web/src/lib/deferred-revenue-db.ts`, `apps/web/src/app/actions/deferred-revenue.ts`, `packages/db/src/schema/deferred-revenue.ts`; `commercial-docs.ts` and `period-close.ts` change too.
- Registered everywhere: ratchet, registry test, `coreguard-error-map.ts`, `coreguard-labels.ts`, `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md` §4.4 message for G21: "Deferred revenue stays as it was scheduled and released. To correct it, issue a credit note or undo the newest release."

## 8. Tests

- Pure (`packages/accounting`, written first and failing): 360,000/12; 100,000/3 last-month cents; start mid-month still a whole month; credit note before any release, mid-way, after the last; partial credit re-spreads; plan refuses a later month while an earlier one is unreleased.
- Database: G21 cases (delete, change amount, two releases for one month, over-release, status jump); writers for invoice, release, undo, credit note; G05 refusal in a closed month.
- Detector tests for CG-A14 and CG-A15 (seed clean → 0 rows → plant one defect → exactly 1 row).
- Golden: E09, E17a, E24a off "waiting" and passing to the cent; E03 unchanged; month-end trial balances above.

## 9. AgentBridge

Read only, with the base `read` capability: `list_deferred_revenue` (optional `status`, `month`) returns schedules with customer, invoice, from–to, amount, released, left and next release (`*Minor`, cents), and the month's total to release. No tool creates a schedule, releases revenue or issues a credit note. Documented in `docs/AGENT_BRIDGE.md`.

## 10. ERP docs pages

- `apps/web/content/docs/sales/deferred-revenue.mdx`: what it is, when to use it, step by step (invoice line, month-end release, closing the month), what it posts (the table above), mistakes and how to undo them (wrong months: credit note and re-invoice; wrong release: undo the newest run).
- A line in `sales/invoice.mdx` and `sales/returns.mdx`; the developer page for `list_deferred_revenue` under `apps/web/content/docs/developers`.

## 11. Out of scope (later)

By-days method, revenue on milestones or usage (GC-006 E07/E21 use plain invoices), deferral on POS sales, deferred costs (prepaid expenses), contract renewals and auto-invoicing (recurring invoices), foreign-currency schedules (item 9), IFRS 15 allocation across bundled lines.

## 12. Decisions (owner, 2026-12-11)

Owner: "I will move with your recommendations based on standards of accounting and taxation in Sri Lanka. When there are two choices depending on the scenario, put a setting in the respective settings page for the company to choose." So each recommendation below is decided. Where Sri Lankan practice allows more than one approach, it is a **company setting** with the recommendation as the default. Settings are company data, are changed only by the owner or accountant, apply from the date they are saved (never re-posting the past), and are recorded in Activity.

| # | Decision | Fixed or setting | Default |
|---|---|---|---|
| 1 | How releases post | **Setting** (Sales settings): a button with a preview, or posted automatically on the first day of the next month (shown in Activity as posted by BookOne). Either way, Close month refuses while a release is due. | Button with a preview, plus a dashboard reminder |
| 2 | How income is spread | **Setting**, also per invoice line: equal whole months, or by days in each month (SLFRS 15 allows either for services over time) | Equal whole months (the golden April release of 30,000 needs it) |
| 3 | Which lines are deferred: products with "Earned over … months", plus a manual switch on any service line. Never physical stock. | Fixed | — |
| 4 | Credit note mid-contract | **Setting**: take from the unreleased part first (the rest from Sales returns 4100, months re-spread), or split pro rata between released and unreleased | Unreleased part first |
| 5 | Income account: the product's revenue account, or 4000 if none | Fixed | — |
| 6 | An invoice with releases cannot be undone; undo the releases (newest first) or issue a credit note | Fixed | — |
| 7 | Check IDs CG-A14 / CG-A15 | Settled in review | — |

## 13. As built (v2.106.0)

- Migration 125. Pure rules: `packages/accounting/src/engine/deferred-revenue.ts`. Library `apps/web/src/lib/deferred-revenue.ts`, actions `app/actions/deferred-revenue.ts`, automatic release `lib/deferred-auto.ts` (every 6 hours, for companies that chose it).
- The spread by days and the pro rata credit note, both settings of section 12, are built.
- The income account is the line's own. The invoice form has one section, *Income earned over time*, under the lines, instead of a switch inside each line.
- The deferral account is kept on the schedule as an account, so renaming or renumbering it later changes nothing.
- A credit note of an invoice with an ended month still to release is refused: release that month first. A credit note that took back unearned revenue cannot be undone.
- The assistant tool takes `status` only; it always returns the next month to release.
