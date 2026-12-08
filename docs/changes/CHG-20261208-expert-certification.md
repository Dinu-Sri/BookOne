# CHG-20261208-expert-certification — Expert certification of the golden companies

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-08. Owner instruction: "yes start it with defaults approved" (2026-12-08), on docs/EXPERT_CERTIFICATION_DESIGN.md. Defaults approved: 1 approval certifies an event; a declaration on first sign-in, no signed agreement; standards are uploaded PDFs or links.
- Product version and base: 2.46.2 → 2.47.0; base `3adeee6`. CoreGuard 2.7.0 → 2.8.0 (guard G12).
- QA repository: no rule or case changed. External UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Item | Now |
|---|---|
| Control Room → Health check | New button **Expert reviews** |
| Control Room → Expert reviews (`/control-room/expert-reviews`) | Tabs: **Companies** (status of the 12 golden companies, sign-off of an answer key once every event is certified), **Experts** (invite with email, a temporary password and how long it works: 24 hours, 3, 7 or 30 days, or no time limit; revoke; suspend or restore), **Standards library** (add a PDF and/or a link; archive), **Disputes** (every decision on a disputed event, and the owner's settlement: keep the key or correct it) |
| Invitation | Emailed when email is set up; otherwise the screen says so and offers **Copy link and password**. Re-inviting stops older open invitations (works as a password reset) |
| Reviewer sign-in (`/review/login`) | Own page and own cookie, apart from company users. The temporary password works once and leads to set-up. 5 wrong passwords lock the account for 15 minutes |
| Set-up and profile (`/review/setup`, `/review/profile`) | Full name, mobile, own password (12+ characters), qualifications (Degree, Masters, PhD, CA Sri Lanka, CIMA, ACCA, AAT Sri Lanka, CMA Sri Lanka, other, with institution, year and membership number), areas of expertise, and the declaration |
| Golden companies (`/review`, `/review/companies/[code]`) | The 12 companies with counts (certified, disputed, not reviewed, CA questions answered) and each company's events with status and the reviewer's own decision |
| Event (`/review/companies/[code]/events/[id]`) | Expected entry with account names, stock movements and workings; what happened (the facts given to BookOne); the rules applied with their text and source (SL-07 Inventory cost (FIFO), LKAS 2 …); every earlier decision with the expert's name, qualifications, reasoning, proposed entry and citations; and the decision form: Approve / Do not approve, reasoning, the entry it should be (when not approved), and citations (standard from the library, pages, section, note) |
| Questions for the CA (`/review/companies/[code]/questions`) | Each question with earlier answers and an answer form with optional citations |
| Standards library (`/review/library`) | Download the PDF or open the link. PDFs are served only to a signed-in reviewer or the super admin |
| Rule texts | `packages/coreguard/golden/rules.v1.json` (67 rules), written from the model files by `golden/_model/rules_json.py` |

Status of an event: the newest decision of each expert counts; one approval certifies it; an open "not approved" makes it disputed until the owner settles it; when the answer key of an event changes (fingerprint), earlier decisions show as "Answer key changed since" and it needs a fresh review.

## Effect on existing data

New tables only (`review_experts`, `review_invites`, `review_sessions`, `review_qualifications`, `review_sources`, `golden_event_reviews`, `golden_review_citations`, `golden_event_resolutions`, `golden_ca_answers`, `golden_key_signoffs`). No company data is read or changed. The schema push no longer prompts on new tables: tables outside `tablesFilter` (auth_*) are left out of the pulled snapshot (`withoutFilteredTables`), which removed a startup risk.

## UI/UX impact

- [x] Purpose sentence and exactly one primary action per view (Record decision, Save answer, Send invitation, Add to library, Finish setting up)
- [x] No jargon, ids or enums on the main surface (status words: Not reviewed, In review, Certified, Disputed, Changed since review; value labels read "VAT", "COGS", nested values as "Rate bp: 1000 · Account: 2160")
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (Revoke only for an open invitation; Sign off only enabled when every event is certified; "What the entry should be" only for Do not approve)
- [x] Status words plus Badge tone
- [x] Money with 2 decimals (answer keys are in cents; shown in LKR)
- [x] Empty, finished and error states say what to do next (empty library, no disputes, no one invited, expired temporary password)
- [x] Nothing posted: this feature writes no ledger rows
- [x] No browser pop-ups (askConfirm for suspend and sign-off)
- [x] Registry controls only (SelectField, TextField, TextAreaField, DateField, FormBackLink, Button, Badge); file input as on the other upload screens
- [x] Client writes use `withFormPending`
- [x] Layout looked at (owner rule 2026-12-08), local dev server on the test database at 1366×768 and tablet: the review pages had no gap between the page heading and the first card (`.ux-page` only spaces children inside `.workspace`); fixed with `.review-body` grid spacing. Financial year showed "[object Object]"; fixed with a test. Nested input values showed as raw JSON; fixed. No overlaps or edge-hugging controls found on login, companies, company, event, questions and profile.
- [x] Control Room → Expert reviews checked on staging (v2.47.2 · 8d90fae, Chrome 1920 wide): three findings fixed in v2.47.3, see Staging check below. Recheck of the fixes after the v2.47.3 image is published.

Shared consumers: `.ux-*` classes unchanged; new `.review-*` classes are used only by these screens. `sendAuthEmail` is now exported from `@bookone/auth` (unchanged behaviour). The Health check page gains one link; its other actions are unchanged.

## CoreGuard impact (required)

- New guard **G12** (migration `073_expert_review.sql`): decisions, citations, owner resolutions, CA answers and key sign-offs are append only; maintenance (`coreguard.maintenance_reason()`) may clean up. Listed in the manifest (CG-P01 watches its triggers), the ratchet guards, KNOWN_ERRORS, the error map and the guide's guard tables.
- The ten review tables have row-level security with no company policy: the company login (`bookone_app`) sees and adds nothing; the platform login (BYPASSRLS) is the only way in. Every file that uses it is in `PLATFORM_DB_ALLOWLIST.md` (CI-12).
- No money, stock, tax, ledger or period code changed. CG-T01, CG-L01 and the golden replay are not affected (they read no review table).
- Tests first: `golden-review.test.ts` (27: fingerprints, status, invites, lock-out, decision and set-up rules, the 12 companies and 334 events, readable financial year), `review-g12.postgres.test.ts` (19: insert allowed, update and delete refused with G12 on all five tables, expert and library tables editable, company login sees nothing, maintenance can clean up, migration re-runs), `push-snapshot-filter.test.ts` (db).

- v2.47.1 and v2.47.2 (CI fix): the 073 migration comment was reworded so the push-filter test no longer reads it as a table; no SQL statement changed, guard G12 and the row-level security are as above. The auth guard-message test now includes G12.

## Staging check (v2.47.2, 2026-12-08)

On https://bookone.clossyan.com, signed in as the owner. All four tabs load (migration 073 ran on start). Added "ZZ-TEST LKAS 2 Inventories" (link) to the library: listed, admin "Open" redirects to the link, an unknown id gives 404, `/review` without a reviewer session goes to sign-in. "Suggest one" fills a 16-character password. No invitation was sent (it would email a real address).

| Finding | Fix (v2.47.3) |
|---|---|
| "Sign off" shown on all 12 companies and looked clickable although none can be signed off | Shown only when every event is certified and every CA question answered; the action checks the same, and refuses a second sign-off of the same key version |
| The invite and library forms sat in the 300 px side column: titles wrapped, placeholders cut, the date field and file picker ran past the card edge, and with a row in the list the form was clipped on its left | Forms full width above their lists, fields in three columns (two below 1100 px, one below 700 px) |
| The tab strip showed a vertical scrollbar (the active underline sat 1 px below the strip) | `.ux-tabs` draws its line inside the strip and hides vertical overflow; shared with the company settings tabs, which had the same 1 px overflow |

## Evidence

- CoreGuard full suite: 311 of 312 passed on the first run; the failure was the ratchet test's own hard-coded guard list, updated for G12; registry, review and G12 tests then 55 of 55.
- Web, CoreGuard, auth and db type checks clean (web `.next` generated types excluded).
- Local browser run: reviewer signed in, read GC-001 E05 and GC-004 E03, recorded a not-approved decision with a citation, saw it listed with qualifications and the company status change to Disputed.
- v2.47.1: CI failed on two auth-package tests that were not run locally (guard message list without G12; the migration comment parsed as a table). Fixed; then lint, typecheck and every workspace test passed locally. The CI gate also needs this record in the same diff as the migration (CI-1), added in v2.47.2. From now on the gate is run locally against the previous commit, as CI does.
