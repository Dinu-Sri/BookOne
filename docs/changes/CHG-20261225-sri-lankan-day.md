# CHG-20261225-sri-lankan-day — "Today" is the day in Sri Lanka everywhere

Status: done, v2.99.1, migration 116.

- Author/agent and date: Claude (Opus 5.6), 2026-12-25. Owner: "Fix dates first". Roadmap item 22.
- Product version: 2.99.0 → 2.99.1, base fc7a907. Migration 116. CoreGuard 2.43.0 → 2.43.1 (83 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## The problem

About 50 forms and actions, and nine database functions, took "today" from the UTC clock. From 00:00 to 05:30 in Sri Lanka that is the day before. A POS sale, reversal, cheque, rental payment or stock document made then got yesterday's date, and on the first of a month the month and tax period before.

## What changed

- `apps/web/src/lib/sri-lanka-day.ts` is the one place for "today", "this month" and the day of a moment. Every form, action and report default uses it.
- **Fixed at any hour:** "This month" in the date range picker of the lists began on the last day of the month before.
- Reports and lists that name a period ("this month", "this financial year") use the Sri Lankan day; the dashboard still follows the time zone in Company details.
- BookOne's own billing (price versions, renewals, overdue days, reminders, partner terms and payout accounts) uses `colombo_today()`: migration 116 and the queries in `platform-billing.ts` and `platform-invoices.ts`.
- Entries already posted are not changed. A wrong date is corrected with a reversal, as before.

## CoreGuard impact

- No new rule. G26 (`trg_g26_prices`) now compares with the Sri Lankan day, which is never earlier than the UTC day, so it refuses no less than before. Tests written first: `sri-lanka-day.postgres.test.ts` (no database function uses the UTC day), `sri-lanka-day.test.ts` (days, months and financial years around midnight, and a scan that refuses the UTC day anywhere in the app).
- No amount, account or side changes. Only the default date of an entry made between 00:00 and 05:30.

## Tests and checks run

- **At about 01:00 Sri Lanka time**, with the clocks of the app and the database moved back so the UTC day was the day before: the pilot's posting, stock, bank, sign-in and billing tests, the 12 golden companies, ledger-core (33) and commerce (191) pass. Tests that used the UTC day themselves now use the Sri Lankan day; no expected amount changed.
- At normal time: the full CoreGuard suite (938), auth unit tests (568), accounting (415), the posting and stock tests (130), type checks, lint, production build.
- New browser test `coreguard-sri-lanka-day`, in the CI browser job: at 00:30 on 1 April the date range picker and Simple Entry use 1 April.
- Browser `coreguard-third-party`: one of its two tests waited 5 seconds for a save that took longer beside the CoreGuard suite; the value was saved. `coreguard-health` needs a Control Room login and was skipped here. CI runs both.
- Lab: a fresh database with every migration run twice (the second time on the owner login) passes.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- No screen, control or text changed; only the default dates.
