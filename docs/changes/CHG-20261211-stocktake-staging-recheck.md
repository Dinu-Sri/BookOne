# CHG-20261211-stocktake-staging-recheck — Staging recheck of stocktake v2.59–2.60: red error messages, centred dashboard dialog, schedule table widths

Status: implemented and checked on staging (v2.60.2 · dcdbb68, 2026-12-11).

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner instruction: "Redeployed, recheck".
- Product version: 2.60.0 → 2.60.1, then 2.60.2 after the second recheck. CoreGuard unchanged (2.15.0): CSS and one form label only.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Staging (v2.60.0 · 95966bc)

Checked and working:

- Test company "ZZ-TEST v2.46 VAT":
  - Start stocktake with two places refused, all or none, and named the place with no stock; nothing was started.
  - Category count says to add categories first.
  - Schedule `ZZ-TEST Month end` (Colombo, every month, first count today) saved:
    - Scheduled tab shows "Due today" and the count 1;
    - Start now asks to confirm, refuses because the place has no stock, and the next date stays unchanged;
    - the dashboard lists **Stocktakes due 1**.
- Owner's company: STK-20261210-0001 is listed under **Finished**. The posted view, the Undo card (opened only; nothing undone), History and Count attempts render at 1920, 1366×768 and 768.

Not checked: the AgentBridge **Stocktakes** switch. It shows on a connected assistant's row, and no assistant is connected in the test company; connecting one needs the owner's sign-in.

The test schedule `ZZ-TEST Month end` is left active on staging; stop it under Stocktakes → Scheduled when done.

## Findings and fixes

1. **Inline error messages were plain black text.** `.field-error` had no style. It is used by 31 messages, all `role="alert"`, in stocktakes, stock documents, assets and withholding tax. It now uses the `.form-error` red, at 13px.
2. **Dashboard dialogs stuck to the top-left corner** ("Flagged items", "View data"). The global reset zeroes `margin`, which removes the browser's `margin: auto` centring of a modal `<dialog>`. `.dash-data-dialog` now sets `margin: auto`. This is the only `<dialog>` in the app. The fault was older than the stocktake work and was found on the reminder flow.
3. **Location picker said "Add a location first under Company → Locations" when every location was already chosen.** It now says "Every location is chosen." when there are locations.
4. **Locations had no required star** on Start stocktake and Schedule counts. `required` on SelectField only adds the star and `aria-required`; it does not block the form.
5. **At 1366 the schedule name wrapped one word per line** beside the action buttons. The name column now has a minimum of 150px and the places column 180px; "Full count" no longer wraps.

## Second recheck (v2.60.1 · 63200ba), 2026-12-11

Owner: "ok new version live in stage". Confirmed live at 1366×768:

- the error "ZZ-TEST Kandy showroom has no stock to count." is red;
- "Every location is chosen." and the Locations star show;
- Flagged items opens in the centre and lists Stocktakes due 1.

New finding, fixed in v2.60.2: the 150px and 180px minimums pushed the schedule row to 911px in a 732px table, so the actions (Start now, Edit, Stop) were behind a sideways scroll.

- Below 1600px the actions now stack, with Start now above Edit and Stop.
- The minimums are 110px.
- Count and Repeat may wrap.

The values were tried on the staging page with injected CSS first, and measured: the table is 732px in 732px, with every action visible. At 768 the table still scrolls sideways inside its card, as other tables do.

## Third recheck (v2.60.2 · dcdbb68), 2026-12-11

Owner: "Recheck v2.60.2 staging". Test company "ZZ-TEST v2.46 VAT", Stocktakes → Scheduled, row `ZZ-TEST Month end`, measured in the browser:

- **1366×768:** the table is 732px wide and so is the space it sits in, so there is no sideways scroll. Start now sits above Edit and Stop. The page does not overflow. Start now ends 14px inside the card.
- **1920×1080:** the table is 1286px in 1286px. Everything fits on one row and the actions sit side by side.
- **768×1024:** the table is 720px in a 450px space, so it scrolls sideways inside its card, as expected and the same as other tables. The page itself does not overflow.

No new findings. The test schedule `ZZ-TEST Month end` is still active.

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] No new control; registry SelectField only.
- [x] Error colour is the shared `--danger`, the same as `.form-error`.
- [x] Shared consumers: every `.field-error` message (31); the dashboard panel dialog (charts View data, Flagged items).
- [x] Rechecked on staging (v2.60.1): red messages, centred dialog, picker wording and star.
- [x] Rechecked on staging (v2.60.2): schedule row fits at 1366, 1920 fits, and at 768 the table scrolls inside its card.

## CoreGuard impact (required)

None. No posting, stock, tax, ledger or period code changed.

## Tests

`pnpm lint`, `pnpm typecheck`, `pnpm test`, and the CoreGuard gate against the previous commit.
