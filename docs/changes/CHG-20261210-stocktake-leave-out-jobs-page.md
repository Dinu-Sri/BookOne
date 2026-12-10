# CHG-20261210-stocktake-leave-out-jobs-page — Stocktake: leave a line out before posting; Jobs page no longer fails on an unknown job

Status: ready-for-QA.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10.
- Product version: 2.51.2; base 68e1735 (v2.51.1) on master. CoreGuard unchanged (2.11.0).
- QA repository revision and companion PR/change ID: none.
- Source: staging check of v2.51.1 (2026-12-10) and the owner's web container log.
- Intended behaviour:
  1. **Stocktake.** On "Awaiting posting", the posting panel says to leave out a found item that is not a product, but lines could only be left out in counting and review — the stocktake could only be cancelled. Lines can now be left out (with a reason) while awaiting posting; the review table shows **Leave out** there. Leaving a line out then raises the stocktake's version, so a posting screen opened before is refused as stale. Posted, closed and cancelled stocktakes still cannot change.
  2. **Stocktake.** With last-purchase-price costing the damaged-stock note spoke of average costing; it now only says damaged stock moves to quarantine at cost (the blocker already explains the costing).
  3. **Company → Team → Jobs.** `?role=` with a job that is not this company's (after switching company, or an old link) threw "Job not found." and showed the server error page (digest 2462135565 in the log). The page now opens the default job (Cashier, else the first job) instead.
- Existing behaviour that must remain correct: posting rules of v2.51.0; the Jobs page for a job of this company; saving the job grid (unchanged).
- Changed paths: `apps/web/src/app/actions/stocktakes.ts` (`excludeLine`), `apps/web/src/components/inventory/stocktake-forms.tsx`, `apps/web/src/app/inventory/stocktakes/[id]/page.tsx`, `apps/web/src/lib/job-descriptions.ts` (`jobToShow`), `apps/web/src/app/company/team/jobs/page.tsx`, `scripts/coreguard/run.ts` (the pilot in CI now runs `stocktake-posting-postgres.test.ts`, added in v2.51.0 but not listed), tests.
- Checks executed: `team-jobs-page.test.ts` failed (`jobToShow` missing), then 3/3; `stocktake-posting-postgres.test.ts` extended (leave out while awaiting posting raises the version; the old version is refused) — runs in the CI pilot; workspace lint, typecheck and test; CoreGuard gate. The jobs error was reproduced on staging with an unknown `?role=` (same digest).
- Not run: the Postgres test locally (Docker Desktop did not start on this machine); it runs in CI.
- Known gaps: none new.

## UI/UX impact

- Review table on an awaiting-posting stocktake gains the existing **Leave out** row action (same control as in review). Damaged note wording. Jobs page: no visible change for valid links.
- Checklist: [x] only applicable controls (no recount or close while awaiting posting, only Leave out), [x] plain words, [x] no browser pop-ups (askText), [ ] checked on staging after deploy.

## CoreGuard impact

- Financial surface touched: `apps/web/src/app/actions/stocktakes.ts` (`excludeLine` allowed while awaiting posting and raises the version). No posting, stock or ledger write changes. A line left out is not posted: CG-I08 compares open lines only, so it stays silent; G15 still makes posted stocktakes final. `scripts/coreguard/run.ts`: one more Postgres test in the pilot (coverage only).
- Behaviour before → after (LKR): a handed-over count with a found item that is not a product could not be posted at all (only cancelled); now the item is left out and the rest posts, e.g. 1 damaged brush moved to quarantine at LKR 100.00, no journal.
