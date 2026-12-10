# CHG-20261210-stocktake-schedules-assistants — Stocktake C2 and D: scheduled counts, campaigns, reminders, AgentBridge read tools

Status: implemented.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner decision: "Core C + D". With this release the stocktake section is complete, except for counting while selling and batch or serial numbers, which were left out on purpose.
- Product version: 2.59.0 → 2.60.0. CoreGuard is unchanged (2.15.0): no guard, check or rule changed.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged. Design: `docs/STOCKTAKE_DESIGN.md` sections 13 and 14.

## Problem

- Regular counts (month end, a weekly check of fast movers) had to be remembered by people.
- Counting several places at once (a year-end count) meant starting each place on its own, with no link between them.
- Assistants could not read stocktakes at all.

## Change

- **Scheduled counts.** Migration 081 adds `stocktake_schedules`. Each schedule has:
  - one or more locations, a full count or a category, and a repeat (once, week, month, quarter or year);
  - the next date and the reminder days.
  - Screens: **Schedule counts** (new and edit), and a **Scheduled** tab on the Stocktakes list with Start now, Edit and Stop.
  - Start now takes everything from the saved schedule, checks its version, and moves the next date past today; missed rounds are skipped.
- **Campaigns.** Migration 081 adds `stocktake_campaigns` and `stocktake_sessions.campaign_id`.
  - Start stocktake takes several locations. Two or more start together in one transaction, all or none, and the message names the location that stopped it.
  - The list shows the CMP- reference and filters to one campaign.
- **Reminders.**
  - The Scheduled tab count turns red when a schedule is overdue.
  - The dashboard attention item is **Stocktakes due** or **Stocktakes overdue**.
- **One way to open a count.** `lib/stocktake-start.ts#openCount` now holds what `startStocktake` did inside its transaction (session, G14 hold, baselines). Start, campaign and schedule all use it, and the behaviour is unchanged.
- **AgentBridge.**
  - New ability `stocktake_read` (job key `agent_bridge.stocktake_read`).
  - Read tools: `list_stocktakes`, `get_stocktake_summary` and `list_stocktake_exceptions`.
  - Switched on per connection.
  - It needs `inventory.stocktakes.write` live too, so blind counting holds for assistants.
  - No write tool.
- **Company backup**: schedules and campaigns are in the backup (SQL tables) and are restored before the sessions that point at a campaign. Their people are remapped to the restorer.
- **Seed cleanup**: deletes campaigns and schedules.

## Effect on existing data

None. The new tables start empty and the new column is null. Existing stocktakes are unchanged.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Registry controls only: SelectField for locations, repeat, count and category; DateField; TextField. Places are removable chips like the product chooser.
- [x] Every write runs under `withFormPending`; Start now and Stop use `askConfirm`; one primary per form. In the Scheduled table, Start now is primary only when the schedule is due or overdue.
- [x] Tables: 10 rows a page (`Pager`); a tab count, red when overdue; nothing new in the page header except the secondary **Schedule counts** button next to **Start stocktake**.
- [x] Action cells keep the table layout: an inline group inside `stk-row-actions`, not flex on the cell.
- [ ] Layout check on staging at 1920, 1366×768 and tablet 768 after the image is published (no local preview server).

Shared consumers:
- the dashboard attention list (one new optional item);
- the AgentBridge ability form (one new switch);
- the permission catalog (one new action key);
- `startStocktake`, now calling `openCount`.

## CoreGuard impact (required)

No posting, stock or rule change:

- Schedules and campaigns are planning rows.
- Every count they start opens through `openCount`, the same path as before, so the existing rules apply unchanged:
  - **G14** holds each place, and a campaign takes one hold per place in one transaction;
  - **G15** keeps state, scope and evidence. `campaign_id` is written on insert only, and the undo diff check of G15 (migration 080) already refuses any change to it during an undo;
  - **CG-I07** and **CG-I08** check what is counted and posted.
- The assistant tools only read. G14 still refuses an assistant's stock write at a held place.

## Evidence

- `stocktake-schedule.test.ts` (5 tests: steps, month-end clamp, skipped rounds, due states, bad dates, reference) failed before `lib/stocktake-schedule.ts` existed ("Cannot find module") and passes now.
- `packages/agent-bridge/test/stocktake-tools.test.ts` (5 tests) checks:
  - the tools are listed only with the ability, and none of them writes;
  - a refusal without the ability, and when assistants are off;
  - the company's own reads only;
  - strict arguments: a UUID id, no extra fields, a known state;
  - the scope mapping and its label.
  - Four failed before the code, and the UUID check failed until the schema had a UUID pattern. All 186 agent-bridge tests pass.
- `stocktake-posting-postgres.test.ts` (pilot Postgres, real actions), 10 pass. It covers:
  - a campaign over two places, and a second campaign refused with the place named and nothing started;
  - a schedule that is due, then started (the saved place wins over the screen), next date moved, a stale version refused, stopped, and no write without the permission;
  - the assistant port: list, summary and exceptions, with another company getting NOT_FOUND.
  - The campaign, schedule and port tests were written after their code, so they did not fail first.
- `archive-modules-postgres.test.ts`: the round trip now includes a schedule, a campaign and a session in that campaign. After the restore the link is intact and the people are the restorer. Passes; `tenant-archive.test.ts` 30 pass.
- `ab04-permissions.test.ts` covers the new action key; 15 pass.
- Web typecheck is clean. Gate, lint, typecheck and tests run before the push.
