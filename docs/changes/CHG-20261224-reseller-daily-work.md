# CHG-20261224-reseller-daily-work — Partner programme P3b: the reseller's daily work

Status: done, v2.98.0, migration 114.

- Author/agent and date: Claude (Opus 5.6), 2026-12-24. Owner: "finalize product launch, reseller daily work at once".
- Design: docs/PARTNER_PROGRAMME_DESIGN.md 11.10; as-built note in section 28.
- Product version: 2.97.0 → 2.98.0, base 81924cc. Migration 114. CoreGuard 2.41.0 → 2.42.0 (81 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What changed

- **Partner Hub → Clients → New client**: a company with a package, waiting for its owner. The owner's email names the reseller, what it may do and that it cannot see the books. Joining accepts the reseller and starts the trial. Send again, Withdraw.
- **Partner Hub → Clients → Manage**: Package, Add-ons, People, Changes. No screen shows a figure of the books.
- **Company**: Subscription says who manages the package and what is not in it, with **Let it manage** for older links; Team lists the people the reseller asks for (Approve, Decline); Company details and E-commerce say whom to ask for another company or website.
- **Tickets and client health** cover the clients a reseller manages. Get help names the reseller.
- **Launch items**: "+ VAT" beside BookOne's prices only while the VAT rate is above 0; Control Room → AI honours `?tab=`; `PRODUCTION_LAUNCH_PLAN.md` section 8 lists what is left.
- **Fixed: invitation links did not open.** `/invite/…` set a cookie while the page was drawn, which Next.js 15 refuses, so every team invitation failed in a production build. Continue is now a server action and `/invite/complete` a route. Found by the new browser spec, which joins through the real link.
- **Fixed:** saving support hours (Control Room → Support) and a visit through a referral link with campaign tags could fail with a JSON error, depending on which database client the server had used first. Both now send JSON as text.
- **Fixed:** Company details → Your companies listed only the open company since v2.44.0 (row security). It lists every company the signed-in person is an active member of, as the company switcher does.
- `createCompany` (Company details → Add a company) uses the shared `lib/new-company.ts`; what it saves is unchanged.

## CoreGuard impact

- Rules and tests were written before the app code. **G26 part 6** (add-ons on a reseller's bill), **G27** (authority, package, people, tickets, history) and new check **CG-R14**: docs/coreguard/CHANGELOG.md 2.42.0.
- No posting code changed. An add-on reaches the ledger only through the wholesale invoice of v2.88.0.
- CI-12: `lib/reseller-work.ts` and `lib/new-company.ts` are in `PLATFORM_DB_ALLOWLIST.md`.
- AgentBridge: nothing new is offered to agents.

## UI checklist (docs/UI_DESIGN_RULEBOOK.md)

- New screens use `ScreenTabs`, `PagedTable` (10 rows), registry fields and `FormBackLink`; one primary button per card; writes run under `withFormPending`; removing a module or add-on, and approving a person, ask first.
- Shared consumers: `hub-reseller.tsx`, `company-reseller.tsx`, `clients-screen.tsx`, `ticket-form.tsx`, `team-people-screen.tsx`, `client-health.tsx`. A company without a reseller sees no change, except the VAT words.
- Layout checked at 1920, 1366 and 768 px in `coreguard-reseller-daily.spec.ts`.

## Tests and checks run

- CoreGuard: full suite, 919 tests. 917 passed at once; `CG-I03` and `CG-T05` lost one test each to a connection timeout to the test database on an overloaded computer, and both files passed when run again.
- New: `reseller-daily-g27.postgres.test.ts` (21), `CG-R14.test.ts` (5).
- Other packages: all pass. `new-company-fifo.test.ts` (new companies start on FIFO) now names `lib/new-company.ts`, where the insert moved; its rule is unchanged.
- Browser, on a production build and the restricted database login: `coreguard-reseller-daily`, `coreguard-resellers`, `coreguard-support` (now saves the support hours), `coreguard-partner-slice-3b` (now opens a referral link with campaign tags), `coreguard-partner-payouts` (now waits for both bills: housekeeping can be booking at the same moment). All pass.
- Type checks of every package; production build of the web app; CoreGuard lab: migrations, guards, flows, detectors, the 12 golden companies and restore pass. Its pilot first failed on "an invited person joins the company of the invite": the test relied on the page setting the cookie, and finishing without a remembered invitation reported success. The code now asks the person to open the link again, the test presses Continue, and the whole pilot passes (86 of 86). The lab itself was not run a second time; its browser and property suites run in CI.

## Deviations and what is left

- The company approves each person and removes people itself; design 11.5 gave this to the reseller, which would have let a reseller put its own person into the books.
- The first design's reseller admin grant is not used and is refused.
- The reseller terms are placeholder text until the lawyer approves them.
- Mail was read from the outbox in tests, not sent through a real mail server.
