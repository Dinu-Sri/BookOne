# CHG-20261211-assets-phase-c-verification — Fixed assets phase C: verification rounds

Status: implemented and checked locally (Postgres tests and the dev app at 1920, 1366×768 and 768); to be checked on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11. Owner instruction (2026-12-11): "Start phase C". Design: docs/ASSETS_MODULE_DESIGN.md section 13; build order and numbers in docs/ROADMAP_REMAINING.md (phase C takes migration 082 and guard G19).
- Product version: 2.60.3 → 2.61.0. CoreGuard 2.15.0 → 2.16.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it does

A verification round counts the assets in chosen places and categories, records what was found, and closes with a signature.

1. **Start** (Fixed assets → Asset verification → Start a round): a name, optional brand, locations, categories, counters and deadline. The assets in use that match are frozen into the round at the start; later moves do not change the list. An asset is in one open round at a time.
2. **Count**: scan a label or type a tag (an asset on the list is marked found; an unknown tag is kept once for the reviewer), or pick a result per row: found, found somewhere else (with the place), damaged, not found. Up to 5 photos per asset per round. "Mark the rest not found" finishes a round quickly. The asset page shows "Found here" while the asset is in an open round.
3. **Hand over for review** when every asset has a result.
4. **Review**: one decision per difference: update location, mark under repair, keep using, write off, keep looking, note (unknown tags). "Back to counting" clears the decisions.
5. **Approve and close**: someone who did not count signs (the company owner may approve a round they counted, which the round records). In one transaction: found assets confirmed and marked verified, moves posted through the same core as Move (brand transfer entry when the brand changes), write-offs posted through the same core as Disposals (refused, and the whole close rolled back, if depreciation is not run up to last month or the asset moved since the start), conditions set, signature stored.
6. **Reminders**: Asset settings → "Verify assets every" 3/6/12 (default)/24 months or no reminders. The register gains a "Due for verification" filter, the verification screen a Due tab, the dashboard "verification due" and "round past its deadline" items.
7. **Report**: a printable round report with differences, decisions and the signature.
8. **Assistants**: AgentBridge read tool `list_asset_verifications` (status filter).

Permissions: `assets.verification.count` (count) and `assets.verification.approve` (approve; owner and admin by default); starting and cancelling need `assets.register.write`.

## Effect on existing data

Additive. Existing assets get condition `good`, no last verified date, and the 12-month default reminder. Nothing posts until a round is approved.

## Checked in the dev app (bookone_pilot, owner login of the pilot fixture)

Full flow on a 9-asset round: count by row (found somewhere else with a place), count by scan (field stays ready), mark the rest not found, hand over, decide, approve with a write-off (refused: "Run depreciation for 2025-07 first", round stayed in review), approve with moves only (closed: 5 verified, 2 moved; owner override noted; signature shown), report, the asset page (moved to Galle Yard, verified, next due 2027-12-11), the register's Due filter (the 4 not verified), and starting a new round of 13 assets.

Findings fixed during the check:

| # | Screen | Finding | Fix |
|---|---|---|---|
| 1 | Rounds list at 1366 | Table 53 px wider than its card (global 720 px table minimum) | Verification tables have no minimum; start date moves under the round name |
| 2 | Round page at 1366 | Five header actions pushed the tabs onto two lines | "Mark the rest not found" moved into the Count toolbar |
| 3 | Approve | Signature pad took no ink: it mounts in a hidden tab, so its drawing surface was sized 0×0 | Sized whenever the box changes size (ResizeObserver); a resize clears the "signed" state |
| 4 | Count row | "Found at" list said only "Select…" (labels are hidden in the table) | Placeholder "Where was it found?" |
| 5 | Summary | "Moves (between brands a transfer entry)"; counters line in the wrong card | "Moves (a transfer entry when the branch changes)"; counters under Counts |
| 6 | Report | "1 tags not on the list" | Singular for one |
| 7 | All verification tables at 768 | Differences table 648 px in a 475 px card (Decision column hidden) | Under 1100 px each row stacks into a labelled block (`data-label`); note and pickers full width |

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] One primary (blue) button per screen or tab (Start counting, Hand over for review, Approve and close)
- [x] Work screen uses `ScreenTabs` (Count, Differences, Summary, History); list uses the `.ux-split` main column plus a guide aside
- [x] Registry controls only (SelectField, DateField, TextField, SearchField, Button, Badge, askConfirm); `withFormPending` for every write
- [x] Tables paged at 10 rows (Pager); filters as pills; search field
- [x] Checked at 1920, 1366×768 and tablet 768×1024; no sideways scroll; the 1366 list and round pages fit
- [ ] Rechecked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `assets/[id]` (verification card, "Found here"), `assets` register, print and labels pages (`registerRows` gains the reminder period; default 0 keeps old behaviour), `AssetSettingsForm`, dashboard attention items, nav suites, hints and access aliases. `disposeAsset` and `moveAsset` now call the extracted cores in `lib/asset-writes.ts` (same SQL and checks; their tests pass unchanged).

## CoreGuard impact (required)

- Guard **G19** (migration 082): round life cycle counting → review → closed / cancelled, closed and cancelled rounds frozen, items frozen at the start, results only while counting, decisions only in review and only those the result allows, close only when every item is decided, write-offs posted and moves done. Eight guard tests.
- Check **CG-F07** (warning): closed round with an item not counted or not decided or a write-off not posted; a write-off from an unapproved round; an asset marked verified with no approved round that day. Three detector cases.
- Money moves only through the existing disposal (CG-F04/F05) and brand transfer (CG-F09) paths. Ratchet: 56 checks; financial surface 76 entries; ruleset lock regenerated.
- Backup and restore carry both round tables; a restored round keeps no counters. Pilot clean-up deletes them.

## Tests

- `packages/coreguard`: G19 guard 8/8, CG-F07 detector, registry; with G18, CG-F06 and CG-F08: 34 passed.
- `packages/auth`: asset verification Postgres 8/8 (refused write-off rolls back the whole close), pure rules 12/12, all asset Postgres tests and tenant archive 66 passed, permissions 16 passed.
- `packages/agent-bridge`: 187 passed.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit (see TASK_LOG).
