# CHG-20261211-loyalty-points — Loyalty points (roadmap item 7)

Status: implemented and checked locally (Postgres tests, the GC-011 golden replay and the dev app at 1920, 1366×768 and 768); to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner instruction (2026-12-11): "2.61.0 is live now. u can check and proceed to our remaining works. we will built AI module after we finished, 8 section". Design: docs/LOYALTY_POINTS_DESIGN.md (owner decisions section 12); numbers from docs/ROADMAP_REMAINING.md (item 7: migration 085, guard G22, checks CG-A16/CG-A17, accounts 2430/4070). Owner principle: where Sri Lankan practice allows more than one approach, it is a company setting with the recommendation as the default.
- Product version: 2.61.0 → 2.62.0. CoreGuard 2.16.0 → 2.17.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged. Golden GC-011 (draft key) now replays its five `loyalty points` events.

## What it does

1. **Settings** (Sales → Loyalty points → Settings): on/off, earn rate (1 point per LKR 100), point value (LKR 1), earned on the bill with or without VAT, exempt goods earn, the part paid with points earns, expiry (6/12/24 months or never; 12 by default), fewest points per use, allocation (face value by default, or relative stand-alone price with a breakage estimate, SLFRS 15), VAT when points pay (full price by default, or the money part only), and the two accounts (2430 liability, 4070 deferred revenue; made when first used, fixed once points exist). Settings apply from when they are saved.
2. **Earning**: a POS sale to a named customer earns points in the same transaction as the sale: Dr 4070 · Cr 2430 at the value set aside. Walk-in sales earn nothing.
3. **Paying with points** (POS pay sheet): balance, "Use N", points pay / left to pay; the tender pays the rest. The sale debits 2430 at what the points carry (and 4070 for any rest under the relative method) in place of cash. With "VAT on the money part only", the VAT on the points part moves to revenue. Refused beyond the balance, below the minimum or above the bill.
4. **Returns**: points spent on the source bill come back first (money after); points earned on it are taken back for the returned part, oldest first; a balance may go below zero ("owes N points").
5. **Expiry** (Expire points tab): preview by customer up to a date (today or earlier), then one run: Dr 2430 · Cr 4070, FIFO lots, once per form.
6. **Corrections** (customer → Points tab): add at face value or take away oldest first, with a date and a reason; never more than the balance.
7. **Screens**: Sales → Loyalty points with ScreenTabs (Liability by month against the books, Customers, Expire points, Settings, What it posts); customer Points tab (balance, next expiry, history, correction); receipt lines "Paid with N points" and "Points earned"; thermal slip line; Z report "Loyalty points (not cash)" kept out of expected cash.
8. **Assistants**: AgentBridge read tools `list_loyalty_points` and `loyalty_liability`.
9. **Undo**: reversing an entry that moved points alone is refused (the sale or return is undone as a document instead).

Permissions: reads use Sales → Discounts (`sales.discounts.read`, menu alias "Loyalty points" → Discounts); settings, expiry and corrections need `sales.discounts.write` and `company.sales_settings.write`; the POS balance read uses `pos.terminal.write`.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| Migration `084_loyalty_points.sql` in §2 | `085_loyalty_points.sql` | ROADMAP_REMAINING reserves 084 for item 6; the design's §2 had a typo (G22 already said 085). Corrected in the design. Every boot reruns all migrations, so 083/084 arriving later is fine; 085 rerun locally without error |
| `packages/db/src/schema/loyalty.ts` | No Drizzle schema | The tables are read and written with SQL in `lib/loyalty-db.ts`, as `assets-db.ts` does |
| Column `earned_on` | `entry_date` | One date column for every kind of row |
| Restored points keep the earn row's expiry | A `return_restore` row expires `expiry_months` after the return date | G22 allows consumption only from positive rows with their own `expires_on`; the restore is a new lot |
| CG-A05 untouched | CG-A05 revision 3: on POS sales and returns, lines on the points liability and deferral accounts count with the money lines against the document total | Without it every bill paid with points showed as "entry differs from the document total" |

## Checked in the dev app (bookone_pilot, owner login of the local pilot fixture)

Seeded 14 customers with sales from 2025-11 to 2026-12. Liability tab (books match), Customers (search, show, sort, 10 a page, link to the customer's Points tab), Expire points (14 customers, 1,576 points, two pages; confirmed; owed went from LKR 2,013 to LKR 437, books still match), Settings (accounts locked once points exist), What it posts. Customer Points tab: a correction of -200 refused ("This customer has 94 points…"), +25 accepted. POS: a LKR 1,534 bill to a customer with 48 points: "Use 48", points pay LKR 48, left LKR 1,486, sale completed; receipt "Paid with 48 points 48.00", "Points earned 14"; close-shift preview "Points 48.00", expected cash LKR 1,486.00.

Findings fixed during the check:

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Loyalty tables | Number columns left-aligned | `.loyalty-table td.num` right-aligned, tabular figures |
| 2 | Customer edit → Points (and supplier → Withholding tax) | The party form's empty body and Save buttons stayed above the extra tab: `.party-form-body { display: flex }` beat `[hidden]` | `.party-form-body[hidden] { display: none }` (shared; fixes the supplier tab too) |
| 3 | Points history | "Earned" and "Expires …" ran together | Sub-lines on their own line |
| 4 | Expire confirm and toasts | "1576 points" without a separator | Grouped digits; singular for one customer |
| 5 | Liability at 768 | Month wrapped ("2026-/12"); 9 columns in a 440 px card; the global 720 px table minimum | Loyalty tables have no minimum; month and amounts stay on one line; under 900 px Opening, Returns, Expired and Adjusted hide (Closing and In the books stay) |
| 6 | Points tab at 768 | Balance strip broke mid-label; "Adjuste/d"; the table then pushed the whole panel sideways | Labels over values in an auto-fitting grid; words wrap whole; the panel grid is `minmax(0, 1fr)`; Value hides under 900 px |

Not from this change, seen during the check: the POS terminal logs a hydration warning (printer status worked out differently on the server and in the browser). Left as it is.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Overview uses `ScreenTabs` (Liability, Customers, Expire points, Settings, What it posts) with a head strip; one primary button per tab (Expire, Save settings)
- [x] Registry controls only on the new screens (SelectField, DateField, TextField, Button, Badge, askConfirm, Pager); `withFormPending` for every write
- [x] Lists paged at 10 rows; customers list uses the standard toolbar (search, Show, Sort by)
- [x] Checked at 1920, 1366×768 and tablet 768×1024; no table scrolls sideways at 768
- [x] POS pay sheet: the existing POS controls (its own dense inputs and the customer `select`, whose value is now the customer id instead of the name). No new native select or date input
- [ ] Rechecked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `PartyForm` (opens an extra tab from `#id`; `[hidden]` fix also affects the supplier Withholding tax tab), POS terminal pay sheet and receipt, Z report page and preview, `createCommercialDocument` (POS sale and return branches), `reverseTransactionById`, nav suites / hints / access aliases, permission catalog, tenant archive table lists, pilot clean-up, CG-A05.

## CoreGuard impact (required)

- Guard **G22** (migration 085): loyalty rows insert only; kind and sign agree; non-zero; value sign matches; party is the company's customer; document and transaction are the company's; earn rows carry base, unit and rate; consumptions take points from the same customer's positive rows, never more than a lot or a consumer has, and expire only on or after `expires_on`. Eight guard tests.
- Check **CG-A16** (high): per transaction the register value equals the net credit on 2430; earn, clawback, expire and adjust transactions move 4070 by their value; a 2430 line with no register row. Three detector cases.
- Check **CG-A17** (high): over-consumed lots, spends not covered by lots, consumption value not the lots' value, expiry before the date, points left open more than a month past expiry, earn not the rule on that sale. Four detector cases.
- **CG-A05 revision 3** (above). One detector case.
- Registered in checks index, ratchet (58 checks, guard G22, financial surface 78 entries), registry test, guard manifest, error map, labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE; ruleset lock regenerated.
- Financial surface adds `apps/web/src/lib/loyalty-db.ts` and `apps/web/src/app/actions/loyalty.ts`.
- `packages/db/drizzle.config.ts` `tablesFilter` excludes `loyalty_*`, so the startup push never sees the SQL-only tables as extra (caught by `drizzle-push-table-filter.test.ts`).
- Backup and restore carry the three loyalty tables (`updatedBy` remapped); pilot clean-up deletes them.
- Golden: the replay now enters events whose `requiresModule` BookOne has built (`BUILT_MODULES`: loyalty points). GC-011: 28 passed, 4 waiting (input VAT apportionment, item 5), no gaps; E13 and E17 no longer wait on E11. Sentinel silent and restore agreement holds.

## Tests

- `packages/coreguard`: G22 guard 8/8; CG-A16, CG-A17 and CG-A05 detectors; registry 10/10.
- `packages/accounting`: loyalty rule 24/24; whole package passes.
- `packages/auth`: loyalty Postgres 8/8 (earn, redeem, return, walk-in, expiry once, adjust limits, undo refused, register = 2430, Sentinel clean); GC-011 golden replay.
- `packages/agent-bridge`: loyalty tools 4 new; whole package passes.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit (see TASK_LOG).
