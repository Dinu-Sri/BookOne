# CHG-20261211-loyalty-staging-check — Loyalty points on staging (v2.62.0) and the refund fix (v2.62.1)

Status: v2.62.0 checked on staging; the refund findings are fixed in v2.62.1 and checked locally; v2.62.1 to be rechecked on staging after deploy.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner instruction: "2.62.0 is live now, check it".
- Product version: 2.62.0 → 2.62.1. CoreGuard unchanged (2.17.0): nothing posted changes; the return already posted the points first (CG-A05 revision 3, CG-A16).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Follows CHG-20261211-loyalty-points.

## Checked on staging (v2.62.0 · d0fa5e1, company ZZ-TEST v2.46 VAT, 1366×768 and 768)

| Step | Result |
|---|---|
| Sales → Loyalty points, all five tabs | Load; points were off ("Loyalty points are off. Turn them on in Settings.") |
| Settings: turn on, save | Saved with the defaults; head strip shows On |
| POS sale LKR 2,500 to Test Customer A (cash), POS-20261211-0002 | 25 points earned |
| POS sale LKR 300, "Use 25" points, POS-20261211-0003 | Pay sheet: points pay LKR 25, left to pay LKR 275; receipt "Paid with 25 points 25.00", "Points earned 2" (the money part only, as set) |
| Return of all of POS-20261211-0003, SR-20261211-0002 | Points history: 25 given back, 2 taken back; balance 25, next expiry 2027-12-11 |
| Liability tab | Earned 27, spent 25, returns 23, closing LKR 25 = 2430 in the books LKR 25 |
| Customers tab | Test Customer A, 25 points, LKR 25.00 |
| Close-shift preview (not closed) | Points LKR 25 kept out of cash; refund cash out LKR 275 |
| 768 | Liability table 442 of 442 px; tab row scrolls as ScreenTabs does |

## Findings

| # | Screen | Finding | Fix (v2.62.1) |
|---|---|---|---|
| 1 | POS refund sheet | The return of a bill paid partly with points said "Refund LKR 300.00" and "Complete refund · LKR 300.00", while the return posted 25 back to points and LKR 275 cash, and the Z report expects LKR 275 out. A cashier following the screen ends the shift LKR 25 short | The sheet asks the server (`previewReturnPoints`, the same `planReturn` the return posts with) when it opens: "Points back 25 (LKR 25.00) · pay out LKR 275.00", button "Complete refund · LKR 275.00 + points"; the button waits while it checks ("Checking points on this bill…") |
| 2 | Return receipt and thermal slip | No points lines on a return | "Given back as N points", "Paid out", "Points taken back N"; thermal footer the same |
| 3 | Sale receipt | "Paid with N points" showed the register value; under the relative price setting that is less than what the points paid | Uses the lines on the points accounts, the figure the Z report uses (equal under face value) |
| 4 | Expire points | Empty message used 2026-12-11 while the screen uses 11 Dec 2026 | Same date style |
| 5 | POS | The customer's balance was not read again after a return | Read again after the return, as after a sale |

Seen once and not repeated: the customer page opened on Identity from a `#points` link; on reload it opened Points (the page had likely not finished loading).

## Checked locally after the fix (dev app, bookone_pilot)

Return of POS-20261211-0003 (LKR 1,534, 48 points): the sheet showed "Points back 48 (LKR 48.00) · pay out LKR 1,486.00" and "Complete refund · LKR 1,486.00 + points"; posted 1000 credit 1,486.00, 2430 credit 48.00, 4100 debit 1,534.00; receipt "Given back as 48 points 48.00 · Paid out 1486.00 · Points taken back 14"; the sale's receipt unchanged ("Paid with 48 points 48.00 · Points earned 14").

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] The refund sheet reuses the pay sheet's points block (`pos-cash-block pos-points-block`); no new controls
- [x] Receipt lines follow the existing totals rows
- [ ] Refund sheet rechecked on staging at 1366×768 and 768 after deploy

Shared consumers: `documentPoints` (receipt page, thermal footer), POS terminal refund sheet, Expire points tab.

## CoreGuard impact (required)

No posting, guard or check changes. The posting these screens describe stays covered by guard **G22** (loyalty rows), **CG-A16** (register equals 2430), **CG-A17** (lots and consumptions) and **CG-A05** revision 3 (points count as tender on POS bills and returns); the Postgres test runs the Sentinel clean after the return. `previewReturnPoints` reads only (permission `pos.terminal.write`, read). The receipt figure comes from `pointsTenderByDocument`, as the Z report. Both files are on the financial surface already (`apps/web/src/lib/loyalty-db.ts`, `apps/web/src/app/actions/loyalty.ts`).

## Tests

- `packages/auth/test/loyalty-postgres.test.ts`: the return case now checks the preview before the return (20 points, LKR 20), the receipt figures for the sale and the return, and no preview once the points are back. 8/8.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit.
