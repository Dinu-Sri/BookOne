# Server page: is BookOne fast enough, and when do we scale

Written 2026-12-26. **The owner asked for this page on 2026-12-26. S1 to S3 are built (v2.104.0, 2026-12-26); S4 and S5 are not.** Roadmap item 23.

The owner's request: see latency (p50, p99) and throughput, know when the server gets too much traffic, and see for each measurement what it likely means and what to do.

## 1. The decision in short

**A Server page in Control Room, written in our own code. BookOne times its own requests, looks at the server once a minute, and turns the numbers into sentences: what is happening, what it likely means, what to do.**

- No new service and no new open port.
- It works the same on staging and production.
- It answers one question first: **do I need to scale?**
- It emails the operator when something needs action.

Not chosen: Grafana with Prometheus. It draws better charts, but adds services to an 8 GB server and leaves the meaning of each number to the reader.

### Words used on the page

| Word | Meaning |
|---|---|
| Requests per second | How much work arrives (throughput) |
| Typical time (p50) | Half of the requests are faster than this |
| Slow time (p95) | 95 of 100 requests are faster than this |
| Slowest 1% (p99) | 99 of 100 requests are faster than this |
| Failed | BookOne answered with an error of its own (status 500 to 599) |

The page shows the plain words, with p50, p95 and p99 beside them.

## 2. What exists today

Read from the code on 2026-12-26.

| Need | Today |
|---|---|
| Time of every request | **Missing.** `/ops/logs` (`lib/ops-log.ts`) keeps errors, a few actions slower than 2 seconds, and forms that stayed busy in the browser. Percentiles cannot be worked out from slow requests alone |
| Processor, memory, disk | **Missing.** Only Docker's own view on the server |
| Database connections | **Limited, not measured.** At most 10 for company work (`packages/db/src/db.ts`), 5 for the platform, 2 for maintenance |
| A timer in the web app | **Exists**, but starts with the first signed-in page (`startBillingBackground`), not with the server |
| Email to the operator | **Exists.** `notification_outbox` and `queueEmail`, sent by the web app; CoreGuard also sends its own |
| A process that can notice a dead web app | **Exists.** The CoreGuard worker runs separately, checks every 5 minutes and can send email |
| An outside check that the site answers | **Not set up.** Item 8 of the owner's list in `PRODUCTION_LAUNCH_PLAN.md` |

### Two limits that come before the server's size

1. **One web process.** Node.js runs most of our code on one processor core. On a server with 4 cores, BookOne can be completely busy while the server shows about 25%.
2. **Ten database connections for company work.** A request that works in a company reserves one connection (`withTenantContext`) and gives it back when it ends. When ten are in use, the next request waits.

A bigger server changes neither. The page therefore shows both beside the usual processor and memory figures.

## 3. What the operator sees

**Control Room → Server** (`/control-room/server`), after ERP Health Check in the menu. Super admin only (`requireControlRoomPage`). Screen type: Overview with `ScreenTabs` (`UI_DESIGN_RULEBOOK.md`).

### The answer at the top, on every tab

One sentence, one status word, and the time of the last measurement.

| Status | Shown when | Sentence (example) |
|---|---|---|
| **Good** | No check is above its limit | "You do not need to scale. The busiest part, database connections, is at 30% of its limit." |
| **Fix first** | Something is slow or failing, but nothing is full | "A bigger server will not help. Three pages are slow." |
| **Plan to scale** | A resource was above its Watch limit in the busiest hour on 3 of the last 7 days | "BookOne's processor core is filling up at busy hours. Plan a second web copy." |
| **Scale now** | A resource is above its Act limit, and requests are slow or waiting | "Requests are waiting for the processor. Add a second web copy." |
| **Not measured** | No measurement for 3 minutes, or fewer than 24 hours of history for a "do not scale" answer | "Measuring since 09:10. Come back tomorrow for an answer." |

The order of blame is fixed, so two operators get the same answer: failures, then slow pages, then connections, then BookOne's core, then memory, then the whole server.

### Tab 1: Checks

The main tab. **Every check is always listed, with its meaning and what to do**, problems first. The count on the tab is the number of checks that need attention.

| Column | Content |
|---|---|
| Check | Name in plain words |
| Now | The value, and its limit in small text |
| Status | Good, Watch, Act now, or Not enough data |
| What it likely means | The sentence for the present state |
| What to do | The next step for the present state; "Nothing" when good |

**Details** on a row shows the last 24 hours as a small chart, the full steps, when the check was last above its limit, and its text for all three states. So the operator can also read in advance what a warning would mean.

On a tablet or phone each check becomes a card with the same five parts. Nothing scrolls sideways.

### Tab 2: Traffic

- Period: last hour, 24 hours, 7 days, 30 days, 12 months.
- Four figures: requests per second (average and busiest minute), typical time, slowest 1%, failed.
- Two charts on the same time line: requests, and times (p50, p95, p99). Deployments are marked with their version, because a new version is the most common cause of a sudden change.
- **All, Opening pages, Saving, API** as a filter. Page files, long tasks and our own health checks are never mixed in (section 5).

### Tab 3: Slowest pages

A sortable table, 10 rows a page: page, requests, typical time, slowest 1%, failed, and **share of total time**. It is sorted by share of total time, because a page that takes 0.8 s and is opened 5,000 times a day costs more than one that takes 6 s twice.

A page's name is its pattern, such as `/sales/invoices/[id]`. Never a real address, a company or a person.

### Tab 4: Server

Now, and over the chosen period: BookOne's core, waiting for the core, BookOne's memory, all processors, server memory, disk, database size, connections in use, time waited for a connection, database answer time. Also version, running since, and number of web copies.

### Tab 5: Warnings

Every warning: what, from when to when, highest value, version running, and the note an operator added ("Raised the pool to 20"). Notes turn this into our own record of what helped.

### Tab 6: Settings

The Watch and Act limit of each check, how long it must last, who gets the emails, and a **Send a test email** button. Each limit shows its default and a way back to it. A change is written to the Control Room audit history.

The open page refreshes every 60 seconds, and only while it is visible.

## 4. The checks: likely meaning and what to do

These texts are the product. They live in one file (`apps/web/src/lib/server-checks.ts`), so the page, the emails and the help page say the same. The limits are starting points for a server with 4 cores and 8 GB; section 8 says how they are adjusted.

"Lasts" is how long the value must stay above the limit before the status changes. It returns to Good after 10 minutes below the limit, so it does not flicker.

### Speed

**1. Typical time (p50).** Watch 500 ms, Act 1.5 s. Lasts 10 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | Most people get their page quickly | Nothing |
| Watch or Act, and requests are above normal | The server is reaching its limit: everybody is slower because there is more work | Look at checks 5 to 8. The one that is not Good says what to add |
| Watch or Act, and requests are normal | More work per request, not more people. Often a new version or a growing table | Compare with the deployment mark on the chart. Open Slowest pages. If it began with a version, go back to the earlier one |

**2. Slowest 1% (p99).** Watch 2 s, Act 5 s. Lasts 15 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | Even the slow requests are acceptable | Nothing |
| Watch or Act, and typical time is Good | A few pages or large companies are slow. The server is not full | **Do not scale.** Open Slowest pages and have the first page fixed |
| Watch or Act, and typical time is also high | Everything is slow | Follow check 1 |

**3. Failed requests.** Watch 0.5%, Act 2%, and at least 5 failures. Lasts 5 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | BookOne answers without errors | Nothing |
| Watch or Act, on one page | A fault in that page | Open Slowest pages, sort by failed, and send the page name and version to development |
| Watch or Act, on many pages | The database does not answer, a setting is missing after a deployment, or memory ran out | See checks 7, 8 and 10. If it began with a deployment, go back to the earlier version |

### Traffic

**4. Requests per second.** Information only: it never warns, because much traffic with fast answers is good news.

| State | What it likely means | What to do |
|---|---|---|
| Normal for this hour | Usual use | Nothing |
| More than 3 times the usual for this weekday and hour | A busy day such as month end, a program that calls the API too often, or a robot | If speed is Good, nothing. Otherwise see in Slowest pages which page or API it is. Block robots in Cloudflare, not in BookOne |

### Limits of BookOne itself

**5. BookOne's processor core.** 100% is one full core. Watch 60%, Act 80%. Lasts 10 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | BookOne has room for more work | Nothing |
| Watch | The one web process gets busy at peak hours | Plan a second web copy (section 7, step 3) |
| Act, and the whole server is below 70% | **BookOne is full although the server is not.** A bigger server with the same core speed will not help | Add a second web copy on this server |
| Act, and the whole server is above 70% | Both are full | Get a bigger server first, then add the second copy |

**6. Waiting for the core.** How long work waits before the process gets to it (event loop delay, p99 of the minute). Watch 100 ms, Act 500 ms. Lasts 5 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | Work starts at once | Nothing |
| Watch or Act, and the core is below 60% | One heavy task stops all others while it runs: a large Excel file, a backup, a big report | See in Slowest pages what ran then. That task should move out of the web process. A second copy only softens it |
| Watch or Act, and the core is busy | Too much work for one process | Follow check 5 |

**7. Database connections in use.** Company work, of 10. Watch 70%, Act 90%, or anybody waited more than 250 ms. Lasts 5 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | Every request gets a connection at once | Nothing |
| Watch or Act, and the database answers fast | Many people work at the same time | Raise the number of connections (section 7, step 2). Free, and takes minutes |
| Watch or Act, and the database answers slowly | Slow queries keep connections busy. More connections would make it worse | Fix the first page in Slowest pages. Then look again |

**8. Database answer time.** One small question asked each minute. Watch 50 ms, Act 250 ms. Lasts 5 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | The database is healthy | Nothing |
| Watch or Act | The database waits for the processor or the disk, or a long task such as the nightly backup is running (01:30) | If it happens only at 01:30, nothing. Otherwise see checks 9, 10 and 11. If they are Good, look for slow queries |

### Limits of the server

**9. All processors.** The whole server, everything that runs on it. Watch 70%, Act 85%. Lasts 10 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | The server has power to spare | Nothing |
| Watch or Act, and BookOne's core is busy | Real growth | Get a server with more cores |
| Watch or Act, and BookOne's core is not busy | Something else is working: the database, CoreGuard, a backup, or a program that should not be there | See in Portainer which container uses it. If none does, treat it as a security question |

**10. Memory.** Two values: BookOne against its own limit (2.5 GB in production), and the whole server. Watch 80%, Act 90%. Lasts 10 minutes.

| State | What it likely means | What to do |
|---|---|---|
| Good | Enough memory | Nothing |
| BookOne is high and falls back later | A few large tasks at the same time | Watch. Raise BookOne's limit if the server has room |
| BookOne rises for days and falls only at a restart | A memory leak: a fault, not growth | Restart BookOne at a quiet hour and report it with the chart. Scaling only delays the crash |
| The server is high and BookOne is not | The database or another container needs it | Get a server with more memory. Raise the database's memory settings with it |

**11. Disk.** Watch 70%, Act 85%. Lasts 10 minutes. It also shows the days until full, from the last 14 days.

| State | What it likely means | What to do |
|---|---|---|
| Good | Enough space | Nothing |
| Watch or Act, and the database grew | Normal growth of the books | Enlarge the disk. **Never delete database files** |
| Watch or Act, and the database did not grow | Old Docker images or logs | Remove unused images in Portainer. Never remove volumes: they hold the books |

A full disk stops the database, so Act on this check always sends an email at once.

### Is it alive

**12. Restarts.** Watch: one start without a new version. Act: three within an hour.

| State | What it likely means | What to do |
|---|---|---|
| Good | BookOne restarted only for new versions | Nothing |
| Watch or Act | It crashed, ran out of memory or was restarted by hand | Read the last lines of the web log in Portainer. If memory was high before, follow check 10 |

**13. Measurements arrive.** Act: none for 5 minutes. Checked by CoreGuard, because BookOne cannot report its own death.

| State | What it likely means | What to do |
|---|---|---|
| Good | BookOne measures every minute | Nothing |
| Act | The web app is stopped or stuck, or the database does not accept data | Open BookOne. If it does not answer, restart the web container in Portainer and read its log |

### Too little traffic to judge

With 30 requests, the slowest 1% is simply the slowest one. So checks 1 to 3 need **at least 200 requests** in their window. With fewer, the window grows up to 24 hours. If that is still too few, the check says "Not enough data" and stays silent. New installations will see this often, and it is correct.

## 5. How it is measured

### Requests

`apps/web/src/instrumentation.ts` runs once when the server starts. It listens to Node's own request events (`diagnostics_channel`, `http.server.request.start`) and notes the time until the answer is closed. Every request passes there, so no page or action has to be changed and none can be forgotten.

Tried on 2026-12-26 with plain Node 22, the version of our image: a normal, a slow and an interrupted request were each timed correctly. **Still to prove in S1: the same inside `next start`.** If it does not work there, the fallback is Traefik's own metrics for the totals, with a timer in the shared action helpers for the pages.

| Group | What | In p50 and p99? |
|---|---|---|
| Opening pages | GET of a page, also Next.js data requests | Yes |
| Saving | POST to a page (server actions) | Yes |
| API | `/api/...` | Yes |
| Pages loaded ahead | Next.js prefetch | Counted, not in the times |
| Page files | `/_next/static`, images, fonts | Counted only. They are many and very fast, and would hide slow pages |
| Long tasks | AI answers, company backup and restore, report export | Own line. Slow on purpose |
| Our own checks | The container's health check, from the server itself | Left out |

An interrupted request (the person closed the page) is counted as "left early", not as failed. A rise in it often means people gave up waiting.

### Percentiles that are right

A percentile cannot be averaged: the p99 of an hour is not the average of 60 p99s. So each minute is kept as **counts in 40 time steps from 5 ms to 60 s**. Counts can be added, across minutes, pages and web copies, and the percentile is read from the sum. Each step is about 27% longer than the one before, so a shown time is within about 13% of the real one. The help text says "about".

### Pages by pattern, never by address

An address can hold an invoice id, a search text or a secret (`/i/<token>`, `/accept/<token>`, `/r/<code>`). The address is matched to the list of routes Next.js makes at build time, and only the pattern is kept. An address that matches none is counted as "Other". The part after `?` is never read.

### The server

Once a minute, from inside the web container, without access to Docker:

| Value | Source |
|---|---|
| BookOne's core | `process.cpuUsage()` |
| Waiting for the core | `monitorEventLoopDelay` of Node |
| BookOne's memory and its limit | the container's own memory files (cgroup) |
| All processors, server memory | `/proc/stat`, `/proc/meminfo` (these show the whole server) |
| Disk | `statfs` on the container's disk. S1 confirms that the database is on the same disk; if not, the page says which disk it shows |
| Connections in use, time waited | counted in `reservePgClient()` |
| Database answer time and size | `SELECT 1`, `pg_database_size` |

A value that cannot be read is shown as "Not measured", never as 0.

### What measuring costs

Times are added up in memory and written once a minute, as one batch. No request waits for a write. If the database is down, up to 10 minutes are kept in memory and the rest is dropped: measuring must never break BookOne. Target: under 1% more processor use, measured in S1. `SERVER_MONITOR=off` switches it off.

## 6. What is stored

One migration with the next free number. All tables belong to the platform and to no company. Only the platform login may read or write them, and the app login has no right to them. CoreGuard's login may read the time of the last measurement.

| Table | One row | Kept |
|---|---|---|
| `server_minutes` | One minute of one web copy: version, counts and time steps per group, failed, left early, and all server values | 14 days |
| `server_route_hours` | One page pattern in one hour: count, failed, total time, longest time, time steps | 90 days |
| `server_hours` | The hour's sum of `server_minutes`, with average and highest server values | 13 months, to compare with last year |
| `server_warnings` | One warning: check, state, start, end, highest value, version, emails sent, note | Always |
| `server_check_settings` | The changed limits of a check, by whom and when | Always |

Expected size: 14 days of minutes is about 20,000 rows for one web copy. The total should stay under 100 MB; S1 measures it. Old rows are deleted once a day in small batches.

No company, user, amount, IP address or text of a request is stored.

## 7. How to scale, in this order

The page links to these steps, and they become `docs/SCALING_GUIDE.md` in S4. Cheapest first.

| Step | When | How | Cost |
|---|---|---|---|
| 1. Fix slow pages | Check 2 warns, 5 to 11 are Good | Development fixes the first page in Slowest pages | Time only |
| 2. More database connections | Check 7 warns and the database is fast | New setting `DB_POOL_MAX` (now fixed at 10); try 20, then look at checks 8 and 9 | Free |
| 3. A second web copy | Check 5 or 6 warns, and the server has room | Two web containers behind Traefik | Memory: up to 2.5 GB more |
| 4. A bigger server | Check 9 or 10 warns | More cores or memory at the provider, short stop at night | Monthly |
| 5. The database on its own server | Check 8 stays high after step 4 | A second server, moved with a restored backup | Monthly, and a planned move |

**The limit of step 2:** PostgreSQL accepts 100 connections unless told otherwise, for all web copies, CoreGuard and backup together. The setting is refused above a safe share of that.

**On step 3, two copies are not safe yet.** Found in the code:

- `docker-compose.prod.yml` gives the web container a fixed name and Traefik one address.
- Kept in the memory of one process: prepared company backups and restore uploads (`lib/tenant-archive.ts`), stopping a running AI reconciliation (`lib/ai-reconcile.ts`), and the request limits of AgentBridge and the Commerce API.
- The billing, commerce and email timers would run twice. Email is made for this (`SKIP LOCKED`). The others must be checked one by one, because **two billing runs must never make two invoices**.

This is its own slice (S5) with its own CoreGuard rules. It should be ready **before** it is needed. Production also has 8 GB, and the limits of its containers already add up to nearly that, so step 3 may need step 4 first. S5 measures it.

## 8. Emails and limits

- **Act now** sends one email. A second follows after 24 hours if it is still so, and one when it is over. **Watch** sends none and is shown on the page only.
- The email holds the check, the value, the likely meaning, what to do and a link. It has no company names.
- Several checks in the same 5 minutes make one email, the likely cause first.
- Nothing is sent in the first 5 minutes after a start.
- It goes to `PLATFORM_ADMIN_EMAIL` unless Settings names others.
- If BookOne itself is dead, CoreGuard sends the email for check 13. If the whole server is dead, only an outside service can. The owner sets up a free uptime check on `/healthz`, a new small address that answers "ok" when the app and the database work, and shows nothing else.

**Adjusting the limits.** After 14 days, Settings shows our own normal values beside each limit, for example "Normal for you: 180 ms. Watch at 500 ms." Limits are changed by a person and never by themselves: otherwise a slowly worsening server would become the new normal.

## 9. Work, in slices

| Slice | What | Done when |
|---|---|---|
| **S1** Measure | Request timer, page patterns, server values, tables, clean-up, `/healthz` | 1,000 requests with known times give the right count, p50, p95 and p99 within 13%; no real address is in the tables; the added processor use is measured; a stopped database does not stop BookOne |
| **S2** The page | Server page with Checks, Traffic, Slowest pages and Server; all texts of section 4; the answer at the top | Each state of each check is produced with made-up values and shows its own meaning and step; desktop, laptop, tablet and phone pass the UI checklist |
| **S3** Warnings | Warnings tab, settings, emails, CoreGuard's check 13, the outside check (owner) | A test load gives one email, not ten; a stopped web container gives an email within 10 minutes |
| **S4** Know the limit | A load test on staging, limits adjusted, `SCALING_GUIDE.md`, `DB_POOL_MAX`, help page | We can say "this server handles about N requests per second", and which part fills up first |
| **S5** Second web copy | The points in section 7, step 3 | Two copies run on staging for a week, every timer does its work once, and a deployment has no stop |

S1 to S3 are the page the owner asked for, and are built one after another without a pause. S1 goes live first, so there is history when the page opens. S4 needs the owner's agreement on a date, because it slows staging for about an hour. S5 is started when the page says "Plan to scale", or earlier if the owner wants deployments without a stop.

### Rules and tests that come first

- The time steps: percentiles against known lists, sums of minutes, an empty minute, one request, times below 5 ms and above 60 s.
- Page patterns: every route of the app maps to itself, and token addresses never appear in a row.
- Checks: a table of values and expected state, meaning and step, including the "and" conditions (check 5 with the server full and not full).
- No flicker: a value that goes up and down around a limit gives one warning.
- Rights: the app login cannot read the tables; a company owner gets no Server page and no data from its actions.
- Two web copies in one minute add up, and only one of them sends the email.

### CoreGuard impact (Rule Zero)

The page writes nothing to the ledger, stock, tax or periods. Two parts touch the financial surface and are declared in their CHG:

- S1 adds a migration (`packages/db/migrations/**`). It only adds platform tables. The full CoreGuard suite and lab run, as for every migration.
- S3 adds a check to CoreGuard's own watch. It is about the server and does not change the result of a company's books.

S1 also counts inside `reservePgClient()`, which all company work passes through. It only counts and times. It must not change which connection a company gets, and the tests that keep companies apart must pass unchanged. `PLATFORM_DB_ALLOWLIST.md` gets one line for the new file.

S5 touches the billing timers, so its rules (no invoice, booking or stock movement twice) are written before its code.

## 10. Decisions

| # | Question | Decision |
|---|---|---|
| SM-D1 | Our own page, or Grafana? | **Our own page in Control Room** (owner, 2026-12-26) |
| SM-D2 | Show the likely meaning and what to do for each check? | **Yes, for every check, also when it is good** (owner, 2026-12-26) |
| SM-D3 | Measure in BookOne or in Traefik? | Recommended: **in BookOne.** One source gives totals and pages, and it works the same on staging and production. Traefik stays the fallback (section 5) |
| SM-D4 | How long to keep numbers? | Recommended: **14 days by minute, 13 months by hour** |
| SM-D5 | Which warnings send email? | Recommended: **Act now only** |
| SM-D6 | Which outside uptime service? | The owner chooses in S3. It needs an account, which only the owner makes |

SM-D3 to SM-D5 are built as recommended unless the owner says otherwise.

## 11. Not in this design

- Timing each database query. If check 8 often warns, PostgreSQL's `pg_stat_statements` is the next step.
- The speed in the visitor's browser and on their connection. The page measures the server only: a slow phone network does not appear here.
- Scaling by itself. BookOne advises, and a person decides.
- The shops' server and the website. The same page can show the shops' server after launch phase L5.
