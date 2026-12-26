# CHG-20261226: Control Room → Server (roadmap 23, slices S1 to S3)

Status: done, v2.104.0. Design: `docs/SERVER_MONITORING_DESIGN.md`. Asked by the owner on 2026-12-26.

## What

- **BookOne measures itself.** `apps/web/src/instrumentation.ts` starts it once. It counts every request from Node's own events and writes once a minute: count, failed, left early and 40 time steps per group; the same per page pattern and hour; processor, memory, disk, database connections and database time. No request waits for it. With a stopped database it keeps ten minutes and drops the rest. `SERVER_MONITOR=off` switches it off.
- **Control Room → Server** (`/control-room/server`, super admins only): one answer to "do I need to scale?" on every tab; 13 checks with their value, state, likely meaning and what to do; traffic with p50, p95 and p99; pages by their share of the total time; the server; warnings with notes; limits and who gets the emails.
- **Emails** only for Act now: one for everything that starts within five minutes, again after a day, and one when it is over.
- **`/healthz`** answers "ok" when the app and its database answer, for an outside uptime service.
- **CoreGuard tells when BookOne is silent** (CG-P06), because a dead web app cannot.

Example: the processor core is at 96% for 20 minutes and requests wait. The page says "Scale now. Requests are waiting for BookOne's processor core. Add a second web copy." It also says that a bigger server with the same core speed will not help. Before, nobody was told.

## CoreGuard impact (Rule Zero)

- No posting, stock, tax, period or ledger rule changes. Nothing here reads or writes a company's data.
- Migration `122_server_measurements.sql`: six platform tables with row-level security and no policy, no right for the login of company work, and `server_last_measured()` for CoreGuard's reader only.
- **New check CG-P06** (critical, platform scope): no measurement for more than 5 minutes while measuring is on. Run every 5 minutes by the worker (`freshness`) and mailed at once. It is about the server and changes no company's status. CoreGuard 2.48.0, 89 checks.
- The worker's mail about the platform names the finding and no longer says "books disagree".
- `reservePgClient()` counts connections in use and the wait for one. Which connection a company gets is unchanged; the tests that keep companies apart run unchanged.
- Platform login: `server-monitor.ts` and `server-status.ts` are in `PLATFORM_DB_ALLOWLIST.md`.

## Privacy

Addresses are matched to the list of page patterns made at build time, and only the pattern is kept (`/i/[token]`). What matches none is "Other". What comes after `?` is never read. No company, person, amount or IP address is stored. Tests check it in the tables.

## Differences from the design

- Processor and memory of the whole server come from Node's `os` module, which reads the same files as the design names.
- The email for a new Act now waits five minutes, so that several checks make one email. A problem that ends sooner makes none.
- `failed` needs five failures in its window before it warns: one failed request at night is not 2% of the traffic.

## Not built

- S4: the load test on staging, `docs/SCALING_GUIDE.md` and `DB_POOL_MAX`. It slows staging for about an hour, so it needs a date from the owner.
- S5: a second web copy.
- The outside uptime service needs an account that only the owner can make. Point it at `https://app.bookone.lk/healthz`.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- Overview screen with `ScreenTabs`, registry fields, `PagedTable` (10 rows). The 13 checks stand on one page on purpose: the design says that every check is always listed.
- New shared `LineChart` (registry): one axis, crosshair, arrow keys, gaps stay gaps; the numbers are also in a table. The three times use one hue from light to dark; the palette check of the chart guide passes.
- Below 1100 px each check becomes a card; nothing scrolls sideways.
- New classes `.srv-*` use existing colours. Shared consumers: `nav-suites.ts`, `nav-visibility.ts`, `middleware.ts` (`/healthz` is public).
- UX refs: none; QA baselines unchanged.

## Tests and checks run

On 2026-12-26, on the final code unless a line says otherwise. These results are for both changes of v2.104.0.

- Unit suites of all packages and both apps: 1,632 passed. Web type check clean; lint and type check of the other packages 20 of 20.
- CoreGuard suite: 999 passed, in two halves (before the last screen fixes, which touch no rule).
- App-login 7 passed. Platform paths 9 passed.
- Posting: 141 passed, 9 skipped. Three files met a deadlock because the platform-paths file ran beside them, which `scripts/coreguard/run.ts` never does; each passed alone.
- Golden: 12 of 12 companies. GC-001 needed 283 s on a fully loaded computer and first hit its limit of 240 s; it passed from a copy of the test with a longer limit, with 47 of 47 checks.
- Properties: every one with its own test passed (P01, P03 to P10, P12), 200 runs each: 3, 6, 7 and 12 with one seed; 1, 4, 8, 9 and 10 in four seeds of 50; 5 in eight seeds of 25. On the loaded computer the usual time limits (240 to 900 s) were too short for P04, P05 and P08, so the runs were split, and 1, 3, 4, 6, 8, 10 and 12 used, for some or all runs, a copy of the test with only a longer limit. No run failed for another reason.
- Browser: 24 of 24 on a production build and a fresh database. Two earlier runs found the faults listed under "Found by the tests" in `CHG-20261226-services-section.md`; two steps of the new server spec were also corrected (it sent a test email before an address was saved).
- Cost of measuring: about 0.01 ms of processor time per request. Taking and giving back a database connection costs the same as before (26.1 ms and 26.1 ms, same loaded computer).
