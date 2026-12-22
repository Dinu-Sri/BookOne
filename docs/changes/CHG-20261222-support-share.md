# CHG-20261222-support-share — Partner programme P2b-2: support share, quality gate, client health and access notices

Status: done, v2.87.0, migration 108.

- Author/agent and date: Claude (Opus 5.6), 2026-12-22. Owner: "can u do p2 and next part together", then "Start P2b-2".
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 9.2, 9.4-9.7, 10.3, 10.5, 13.1, 17; as-built note in section 28.
- Product version: 2.86.0 → 2.87.0, base 1d6a488. Migration 108. CoreGuard 2.35.0 → 2.36.0 (78 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Migration 108** (`packages/db/migrations/108_support_share.sql`): the support programme in the commission ledger, the start day, the terms a link keeps, `support_quality_reviews`, bookings and adjustments per programme, `access_notices`, `access_ending_notices`. Migration 104 no longer puts its older ledger constraint back on a database that has 108 (each file runs on every start).
- **Booking** (`lib/partner-payouts.ts`): one bill or debit note per partner, month and programme, with its own number, key and expense account (6055 by default, Control Room → Partners → Payouts → Payout settings). Bills of the referral programme keep their number and key.
- **Statements** (screen, PDF, CSV) show support share with its company and service month. **Adjustments** choose the programme.
- **Control Room:** Partners → Terms publishes support terms with their rates and levels, and can start from the last text; Partners → Settings sets the day the share starts and tells every support partner; Support → Service levels shows the last review.
- **Partner Hub:** Clients → Client health (`lib/support-health.ts`); Tickets → Quality (`lib/support-share.ts`).
- **Company:** Access → Access log: how to hear of a partner's changes; Support partner: what the partner sees without access.
- **Housekeeping** tells reviews that change something, access that ends within three days (not for access of four days or less) and changes partners made (`lib/access-notices.ts`).
- **Help:** `partners.mdx`, `partner-access.mdx`, `get-help.mdx`.

Also fixed in this release:

- **CI, "Docker web image" run of v2.86.0:** the pilot step named an S3 server at 127.0.0.1:9000 that the job never starts (since v2.13.3). The support ticket spec is the first there to store a file, so it failed and the images were not built. The four `S3_*` settings are removed from that step; files go to the web process's private folder, as in the local pilot. S3 storage itself has no browser test.
- `lib/private-files.ts`: when S3 cannot be reached, a person reads a plain message instead of the raw connection error; the error is logged.
- Partner Hub tables fit a 768 px tablet with their row buttons in sight; the Quality tab and the Control Room partner settings are padded and lined up.

## CoreGuard impact

- Money. **G26 part 5**, **CG-R08**, and revision 2 of **CG-R02**, **CG-R04**, **CG-R12**: docs/coreguard/CHANGELOG.md 2.36.0. Rules and tests were written before the app code.
- CI-12: `lib/access-notices.ts`, `lib/support-health.ts` and `lib/support-share.ts` (1 each) are in `PLATFORM_DB_ALLOWLIST.md`.
- Bills and supplier payments use the existing posting paths; no posting code changed.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Existing screens gain a tab, a card or a field; lists use `PagedTable` (10 rows); registry fields only; one primary button per card.
- Writes run under `withFormPending`; setting the start day and publishing terms ask first (`askConfirm`), because neither can be undone.
- Shared consumers: `clients-screen.tsx`, `payouts-screen.tsx`, `access-console.tsx`, `control-support.tsx`, `partners-console.tsx`. Existing behaviour and access are kept.
- Layout is checked at 1920, 1366 and 768 px in the browser specs.

## Tests and checks run

All on 2026-12-22, Windows, local test database.

- CoreGuard suite, complete, in two halves: 117 files, 820 tests, all passed.
- New: `support-share-g26.postgres.test.ts` (17) and `detectors/CG-R08.test.ts`.
- **Found and fixed before release:** one full run failed in "takes back the refunded part, once". `support_share_clawback_run()` always looked at the refund that sorts last, so a second refund of the same day whose id sorts lower, or one entered with an earlier date, was never taken back from the share. A test with fixed ids failed on the old code and passes now. The referral clawback of migration 103 goes through every refund and did not have the fault.
- Package suites: 13 of 13. Lint and typecheck: clean (without the generated `.next/types`). Web build: passed.
- Pilot with the browser lane: 14 of 14 specs. An earlier run failed once in the support spec on a text that matched two places; the locator is now exact.
- CI failure of v2.86.0 reproduced: with the CI job's `S3_*` settings the support spec fails at the same line with `ECONNREFUSED 127.0.0.1:9000`; without them it passes.
- Screens looked at: client health, Quality, support terms, share settings, access log at 1366 and 768 px.
- Lab: passed (fresh database migrated twice, guards, flows, detectors, pilot, golden companies; the browser lane and properties are reported as run elsewhere).
- Not run locally: the property tests at 200 runs (their own jobs in the image workflow).

## Deviations and what is left

- Listed in docs/PARTNER_PROGRAMME_DESIGN.md section 28, "As built, v2.87.0".
- The share earns nothing until the owner publishes the approved support terms and sets the start day. The text of version 1 is a placeholder until the lawyer approves it.
- Mail was not tested against a real mail server.
