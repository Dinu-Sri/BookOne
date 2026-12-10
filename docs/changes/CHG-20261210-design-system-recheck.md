# CHG-20261210-design-system-recheck — Staging recheck of v2.57.0: tab bar at tablet, red counts, wide statements, page titles

Status: implemented; to be checked again on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "Redeployed, recheck".
- Product version: 2.57.0 → 2.57.1. CoreGuard unchanged (2.14.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Findings on staging (v2.57.0 · ce59842)

| # | Screen and size | Finding | Fix |
|---|---|---|---|
| 1 | Health check, tablet 768 | Six tabs squeezed into a column beside the buttons, labels wrapping on two or three lines | Tab labels never wrap; under 1100 px the tabs take their own row under Back and the actions and scroll sideways (every `ScreenTabs` screen) |
| 2 | Health check, 1920 | "Companies 5" count blue on the selected tab although it needs attention | Red tone wins over the selected style |
| 3 | Build and worker, This server, 1920 | Label and value about 1600 px apart | Statements in tabs are at most 640 px wide |
| 4 | Control Room, Health check | Browser tab titled just "BookOne" | Titles "Control Room" and "Health check" |
| 5 | 38 screens (assets, stocktakes, withholding, review…) | Browser tab "Fixed asset · BookOne \| BookOne": the layout already adds "\| BookOne" | Titles are the screen name only; rule added to the design system; `design-system.test.ts` fails a title that names BookOne |

Checked fine: Control Room tabs and New company; Health check Companies, Build certificate; run-depreciation preview paged (40 total · page 1 of 4) with Post blue at 1366×768; asset Depreciation tab paged and opened on the next month.

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Tabs readable at 768, 1366 and 1920; no wrapping labels; counts coloured by meaning
- [x] Design system: `design-system.test.ts` passes (8)
- [ ] Rechecked on staging after the image is published

Shared consumers: every `ScreenTabs` screen (asset page, Areas and departments, Control Room, Health check); page titles of 38 screens.

## CoreGuard impact (required)

None: CSS, page titles and a source-scanning test. No financial surface file changed.

## Evidence

- `design-system.test.ts` 8/8 (new title rule); web typecheck clean; full lint, typecheck and tests before push.
