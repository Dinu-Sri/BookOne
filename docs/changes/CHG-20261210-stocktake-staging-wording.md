# CHG-20261210-stocktake-staging-wording — Stocktake: plain costing names, no-location help, write-down quantity

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10.
- Product version: 2.51.3; base 57360f8 (v2.51.2) on master. CoreGuard unchanged (2.11.0).
- Source: staging check of v2.51.2 (2026-12-10). The first real posting on staging was STK-20261210-0001 at online web, counted under FIFO: 5 expected, 3 good, 1 damaged with NRV 40. It created ADJ-20261210-0003 (1 short at LKR 100), TRF-20261210-0001 (1 to "online web · Damaged") and WDN-20261210-0001 (LKR 60), and one balanced journal: Dr 6800 100 / Cr 5100 100 and Dr 6800 60 / Cr 5100 60. Stock levels: online web 3, online web · Damaged 1, Default unchanged. History: "Owner approved their own count".
- Intended behaviour (wording only):
  1. The blocker for a costing-method change named the methods by code ("last → fifo"). It now uses the Inventory settings names ("Last cost to FIFO lots"), says why, and says to cancel and start a new count.
  2. The Start stocktake side note said stock with no location is not counted. Since v2.51.0 it is counted as "Default (no location)"; the note now says that.
  3. The posted write-down line showed "1.0000 written down"; it shows "1".
  4. The post confirmation said "change on online web's count date"; it says "change on the count date".
- Existing behaviour that must remain correct: every rule of v2.51.0/v2.51.2; the blocker still blocks.
- Changed paths: `apps/web/src/lib/stocktake.ts` (`postingBlockers` message), `apps/web/src/components/inventory/stocktake-forms.tsx`, `apps/web/src/app/inventory/stocktakes/new/page.tsx`, `packages/auth/test/stocktake.test.ts`.
- Checks executed: the new `stocktake.test.ts` case failed first (message lacked "Last cost to FIFO lots"), then 25/25 passed; workspace lint, typecheck and test; CoreGuard gate.
- Known gaps: Stock Levels values every row at last purchase cost, so the written-down damaged unit shows LKR 95.71 instead of 40 (as before this release; a separate follow-up). The 768 layout of the posted view was not seen on staging because the Chrome window stays maximised; the posting panel is covered by `ui-stocktake.spec.ts` at 768.

## UI/UX impact

- Text only. Checklist: [x] plain words, [x] no codes shown to users, [x] no layout change; posted view checked on staging at 1920 and 1366×768: no overlaps, aligned, nothing against the edges.

## CoreGuard impact

- Financial surface touched: `apps/web/src/lib/stocktake.ts`, message text only. No rule, check, posting or amount changes. Guards that still apply unchanged: G15 (posted stocktakes are final) and CG-I08 (a posted stocktake's documents match its count); the costing-change blocker still refuses posting exactly as before. Before → after (LKR): none.
