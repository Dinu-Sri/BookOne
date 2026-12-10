# CHG-20261210-design-system-tabs — BookOne design system, shared tabs, paged depreciation, Control Room and Health check in tabs

Status: implemented; to be checked again on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instructions (2026-12-10): "depreciation page table require pagination"; "introduce tab view for control module overview screen and ERP health check screens"; "check if we have a global style sheet or design system which should follow our button rules, screen rules, no heading, tables, paginations, tabs approach, minimum scroll, filtering and sorting, dropdown styles … the system should always follow this design system whenever we build new modules/screens and restructure anything. Minimum clicks, quick access, but not overlapping, going inside to separate tasks"; "did you update the docs, agentbridge as well?"
- Product version: 2.56.1 → 2.57.0. CoreGuard unchanged (2.14.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

| Area | Change |
|---|---|
| Design system | New section **BookOne design system** in `docs/UI_DESIGN_RULEBOOK.md`: screen types (list, record, overview, settings lists, form, work screen, separate task), headings, button variants and states, tabs, tables, pagination (10 a page), filtering and sorting, dropdowns, fewest clicks and no overlap. AGENTS.md, `.claude/CLAUDE.md` and UI_CONTROL_REGISTRY point to it. |
| Guard test | `packages/auth/test/design-system.test.ts` with `design-system-baseline.json`: a ratchet. No new native select or date input, no submit button without a variant, no tab bar of a screen's own; legacy counts may only go down. |
| Shared components | `components/ui/screen-tabs.tsx` (`ScreenTabs`, from the asset tabs: optional Back, counts with a danger tone, actions on the tab bar, head strip) and `components/ui/paged-table.tsx` (`PagedTable`, `Pager`). Asset screens use them. |
| Dropdowns | Every `SelectField` shows the chosen option on one line with an ellipsis and the full text as tooltip (found on staging: a long location name wrapped to two lines at 1366). |
| Depreciation | The asset's monthly schedule and the run-depreciation preview are paged 10 a page; the schedule opens on the next month to come. |
| Control Room | Overview in tabs: Recent companies, Recent changes, This server; New company on the tab bar; counts in the head strip. |
| Health check | Tabs: Companies (findings count, red), Database guards, Build and worker, Golden companies, Build certificate, For developers; overall status in the head strip; Expert reviews and Run full check on the tab bar. e2e `coreguard-health.spec.ts` clicks the Database guards tab. |
| Assets | Move / Assign / Return toggles are white with a soft "on" state, so the form's submit is the only blue; areas under rental bays are hidden from the Areas list too (they were created on staging before v2.56.1). |
| Docs | User guide fixed-assets: the tabbed asset page and Areas and departments. |
| AgentBridge | `list_assets` returns `brand`, `location`, `area` and `custodian` (phase B); tool description, developer docs and AGENT_BRIDGE.md updated. Still read only. |

## Staging recheck of v2.56.1 (ZZ-TEST v2.46 VAT)

- 1920: asset page tabs; Where and who → Move AST-000040 to the Colombo head office (Sicon Art) posted the brand transfer; toast in full.
- 1366×768 and tablet: Areas and departments tabs fine; the location select wrapped (fixed above); the areas table scrolled sideways at tablet (cells now wrap under 1100 px).

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] One primary per screen or tab; toggles not blue
- [x] Tabs instead of long scrolls (asset page, Areas and departments, Control Room, Health check)
- [x] Tables paged 10 a page; registry controls only; dropdowns on one line
- [x] Design system: screen type chosen; `design-system.test.ts` passes
- [ ] Rechecked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `SelectField` (every dropdown: one-line value), `Pager` (asset register, categories), `ScreenTabs` (asset page, places, Control Room, Health check).

## CoreGuard impact (required)

No money, stock, tax, ledger or period change. `actions/asset-tracking.ts` only hides areas whose location is a rental bay from the list; `lib/assets-db.ts` adds read-only fields to `list_assets`. Asset places stay under **G18** and **CG-F08**; **CG-F09** brand transfers untouched. The Health check screen shows the same CoreGuard data in tabs; nothing it reads or runs changed.

## Evidence

- `asset-tracking-postgres`: an area under an On rent bay is left out of the Areas list (8/8).
- `design-system.test.ts` 7/7; web typecheck clean; full lint, typecheck and tests before push.
