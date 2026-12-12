# CHG-20261212-ai-reconcile-agent — Built-in AI, Release B: the reconciliation agent (roadmap item 9)

Status: implemented and checked locally (unit, detector and Postgres guard tests; the dev app against `bookone_pilot` with a local stand-in model at 1920, 1366×768 and 768). No live model has run the agent yet: that happens on staging with the owner's Anthropic key after this version is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-12. Owner instruction: "v2.63.1 is live now, check it. anthropic key also set. u may need to test 2.63.0 related tests as well. once done, proceed with phase B and finish it and push to live with any fixes u found on testing". Design: docs/AI_AGENTS_DESIGN.md section 5 (Release B row of section 13).
- Product version: 2.63.2 → 2.64.0. CoreGuard 2.18.0 → 2.19.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it does

1. **The agent** (`lib/ai-reconcile.ts`, `lib/ai-reconcile-tools.ts`): on one reconciliation it reads the open bank lines and BookOne entries, the company's past reconciliations and its accounts, and records suggestions. It runs in the background of the web process (limits: 40 steps, 15 minutes, USD 3 and what is left of the month's AI limit), saves its progress, and can be stopped. One run per reconciliation at a time; a run left over by a restart is closed after 20 minutes.
2. **Tools** (strict schemas): `recon_open_items`, `recon_find_book`, `bank_sessions`, `recon_history`, `recon_accounts`, `suggest_case` (up to 25 suggestions a call) and `propose_rule`. There is no confirm, post, pay or delete tool. Each suggestion is checked before anything is written: ids the tools returned, 1 to 5 known reason codes, an explanation, the kind's shape (match one-to-many or many-to-one, create and transfer with an account of the right kind, waiting to clear with one entry, duplicate, unclear), amounts that add up exactly, and no line or entry a person has already worked on. A suggestion is written in one transaction; it replaces the rules engine's open suggestion for the same items, never a person's.
3. **The workbench**: "Reconcile with AI" (then "Run AI again") in the header, with "AI is working · n of m lines" and Stop while it runs. AI suggestions show an "AI" chip on the rows; picking one part of a group picks the whole group; the dock shows the agent's reason, "AI suggestion", **Not right** (optional reason; the line goes back to the to-do list and the reason is kept as feedback) and, for a transfer, **Record transfer** to the account the agent named. "Add in BookOne" starts with the agent's account. "Confirm sure matches" never confirms an AI match unless amount and date agree exactly.
4. **Saved rules**: the agent proposes a rule for a repeated narration ("SMS ALERT CHG" money out → 6600 Bank charges). "Rules to review" in the workbench saves or dismisses it; a saved rule is applied by the rules engine (no AI) whenever suggestions are rebuilt, shown with a "Rule" chip, and still confirmed line by line.
5. **Tasks tab** in the AI panel: the reconciliation the person is on (with Reconcile with AI), and the company's recent runs with status, progress, summary, Stop and "Review in workbench". The panel mark shows the waiting state while a task runs.
6. **Company → AI Settings**: "Reconciliation agent" (on when someone starts it, recommended; also after each statement import; off) and "Agent suggestions" (show in the workbench; trial: keep hidden and compare, with a summary of what the trial recorded). The "Reconciliation agent" model role (default Claude Sonnet 5.5).
7. **Permission** `ai.reconcile.run` (action key; owner and admin through all keys, the accountant template gets it). Reading the Tasks tab needs reconciliation read.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| A worker process for background runs | A background promise in the web process with saved progress, Stop and a stale-run sweep | Same behaviour for one-container deployments; a separate worker can take the same `execute` later |
| Auto-confirm exact AI matches | Not built (later, off by default) | As the design's "Later" list |
| Group suggestion as one case | Separate create and waiting cases sharing the same AI detail, picked together | The workbench's confirm actions work on one case type each; the group stays together in the UI and on "Not right" |

## Checked in the dev app (bookone_pilot, Pilot Alpha owner)

A local OpenAI-compatible stand-in on 127.0.0.1 (OpenRouter's base URL pointed at it in the local database only; restored afterwards; nothing sent outside the machine) played the agent on an imported 8-line December statement, including one deliberately wrong suggestion. Result: run `done`, 8 steps, "7 of 8 suggestions recorded" (the wrong one refused), rule proposed. Then: the CEFT group confirmed (two bank lines to the 45,000 sale); an SMS charge added to 6600 from its suggestion (G24 allowed it with the person as `confirmed_by`); the transfer to cash recorded; "Not right" on the interest suggestion (event `ai_rejected` and feedback −1 with the reason); the rule saved and applied to both remaining SMS lines on rebuild; Tasks tab start and Stop; trial mode recorded 4 hidden suggestions and nothing on the board.

Findings fixed during the check:

| # | Where | Finding | Fix |
|---|---|---|---|
| 1 | Workbench, group confirm | After confirming several bank lines to one entry, the entry's own open case stayed on the to-do list | The many-to-one confirm clears open cases of the entry as well as the lines (`voidOpenCasesOwning`) |
| 2 | Tasks tab, agent button | `started_at.toISOString is not a function` (times come back as text) | Times read through `iso()` |
| 3 | Deploy order | The schema sync adds `ai_run_id` before migration 088, without its reference | 088 adds the foreign key when it is missing |
| 4 | Dock | A matched AI suggestion showed the generic text | Shows the agent's reason |
| 5 | Transfer dialog | Named the account by code only | Code and name |
| 6 | "Not right" dialog | Reason field touched the text above | Spacing |
| 7 | Task summary | "1 matches", "1 transfers" | Singular forms |
| 8 | Panel and workbench | A run started or stopped in one did not show in the other until the next poll | Both listen for the same event |
| 9 | Workbench at 768 (also before this release) | The stacked cards kept the one-screen height, so the BookOne card covered the bank list | Stacked layouts grow with their cards |
| 10 | Pilot clean-up | AI runs were deleted before the reconciliation cases that name them | Runs and chats are deleted after the cases |

Not fixed (noted): the import success screen's three links wrap unevenly at 1366 (before this release).

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Registry controls only (Button, SelectField, TextField, Badge, ConfirmDialog); no native select or date input
- [x] Writes use `withFormPending` (start, stop, not right, rules, transfer); the run itself reports progress in place
- [x] One primary button per card or dock; AI chips use the Orbit violet tokens (`--ai-soft`, `--ai-ink`, `--ai-line`) next to the existing status badges
- [x] Checked at 1920, 1366×768 and 768; overlap at 768 fixed (finding 9)
- [ ] Rechecked on staging with a live model after the image is published

Shared consumers: `reconciliation-compare.tsx` (header, toolbar, dock, rows), `bank-reconciliation.ts` (rebuild with saved rules, bulk confirm, compare rows, many-to-one confirm), `bank-import-studio.ts` (start after import when set), the AI panel, AI Settings, the permission catalog and templates, the company archive (AI cases restore as plain history; runs, trial rows and rules stay with the original company), the pilot clean-up, the schema push filter.

## CoreGuard impact (required)

- Guard **G24** extended (migration 088): `trg_g24_ai_cases` — an AI case names its running reconcile run of the same company and reconciliation, starts suggested or needs review with nothing confirmed or added, keeps its run, is confirmed by a person in a later transaction than the one that wrote it, and an entry is added from it only then; `trg_g24_run_links` — a run on a reconciliation is the reconcile agent's, of the same company, and keeps it. Five Postgres guard tests. Registered in the manifest.
- New checks CG-X01 (critical), CG-X02 (high), CG-X03 (warning), area "AI agents"; six detector cases. Ratchet 61 checks; ruleset lock regenerated.
- Error map, labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE and the CoreGuard CHANGELOG (2.19.0) updated. Financial surface +2 (80).
- Nothing the AI runs writes money: an entry or transfer is recorded only by the existing workbench actions when a person confirms.

## Tests

- `packages/coreguard`: `ai-g24-reconcile.postgres.test.ts` 5/5; CG-X01–X03 detector tests 6/6; registry.
- `packages/auth`: new `ai-reconcile.test.ts` (tools offered, strict schemas, suggestion checks, signs, prompt); `tenant-archive.test.ts` (AI cases restore as plain history); permissions test for `ai.reconcile.run`.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit (see TASK_LOG).
