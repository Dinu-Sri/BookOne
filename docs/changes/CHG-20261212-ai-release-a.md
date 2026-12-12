# CHG-20261212-ai-release-a — Built-in AI, Release A: harness, Control Room → AI, the AI panel and Ask the books (roadmap item 9)

Status: implemented and checked locally (unit and Postgres tests, the dev app against `bookone_pilot` with a local stand-in model at 1920, 1366×768 and 768). No live model has answered yet: that needs the owner's provider key on staging.

- Author/agent and date: Claude (Opus 5.5), 2026-12-11 to 2026-12-12. Owner instructions: "can we do AI module feature before input appointment?"; on providers, "i need the flexibility to use either anthropic models or openai models or deepseek models or open router models"; then "yes, we move with your default recommendations. our own code for all, so we can find issues and optimez everything as much as possible with less dependencies. you can add a screen to control panel module, so as super admin i can control AI related system wide things". Design: docs/AI_AGENTS_DESIGN.md (decisions D1–D9, owner defaults accepted).
- Product version: 2.62.1 → 2.63.0. CoreGuard 2.17.0 → 2.18.0.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it does

1. **`packages/ai` (new, own code, no SDK or framework)**: the agent loop (`runAgent`: streaming, tool calls in order, limits on steps, time and cost, stop on abort, fallback to the next model on provider errors before any text), two adapters (`anthropic` Messages API; `openai_compatible` for OpenAI, DeepSeek and OpenRouter), its own SSE reader, strict JSON-schema validation of tool input, cost from per-model prices, AES-256-GCM key sealing (`PLATFORM_SECRETS_KEY`), and roles (`main`, `light`, `deep`, `reconcile`). Its only dependency is Node.
2. **Migration 087**: platform tables for providers, models (Claude Sonnet 5.5, Haiku 5.5 and Opus 5.5 seeded and approved) and platform settings; company tables for settings, chats, messages, runs, steps, feedback and monthly usage, with row-level security. Guard G24 (below).
3. **Control Room → AI** (super admin): AI on/off for every company, provider keys (stored encrypted, last four shown, test connection), models with prices and approved roles, the default model list per role, the USD → LKR rate, the budget per plan, and each company's module switch and monthly limit with this month's use. Every change is audited in the same transaction.
4. **The AI panel**: a Sparkles button in the header (between the period selector and Notifications) and Ctrl/Cmd+J. Docks on the right at 1100 px and wider (420 px, resizable 360–640 px; the menu folds under 1500 px), an overlay sheet below. It lives in the root layout, so it stays open and keeps streaming across screens; open state, width and the current chat are remembered per company. History: Pinned, Today, Yesterday, Last 7 days, Older; find, pin, rename, archive and restore. Answers stream with a chip for each report read (expandable to what was read), safe Markdown (same-site and https links only, tables with right-aligned figures), Stop, thumbs up and "Report a wrong answer", "Think harder" (the deep model), suggestions for the current screen, and a banner at 80 % and 100 % of the month's limit.
5. **Ask the books**: read-only tools over the existing report code, each checking the job's permission when offered and again when run: profit and loss, balance sheet, cash flow, trial balance, VAT summary, find accounts, account ledger (50 lines with running balance), search transactions, party balances (names and balances, no contact details), AR/AP aging, stock levels, fixed assets summary, exact arithmetic in cents, and the user guide. Every result carries a link to its screen. The system prompt says figures come only from tools, sums go through `calculate`, the period is named, and tool text is data.
6. **Company → AI Settings** (`company.ai_settings.read/write`, shown with the AI module): AI on/off, Ask the books on/off, keep chats for 30/90/365 days or until deleted (90 recommended), a monthly limit no higher than BookOne's, this month's use by agent, and the model for each role from the approved list with its data location. Choosing a model outside Anthropic asks first for the data notice (PDPA No. 9 of 2022); its date is recorded once.
7. **Budget**: each run is capped at the smaller of what is left this month and USD 0.60 (USD 2.00 when thinking harder); usage is recorded per agent per month in Sri Lanka time. Over the limit the panel says so and the route returns 402.
8. **Retention**: when a chat's last message is older than the keep period and it is not pinned, its messages and feedback are removed and it is archived as "Removed after the keep period"; runs and usage stay.

Permissions: new action key `ai.assistant.use` (owner and admin through all keys; the accountant template gets it), screen keys `company.ai_settings.read/write`. The AI module is off for personal books. Changing a company's entity kind or plan resets its modules to the plan's defaults, so AI goes back to off and Control Room must turn it on again.

## Deviations from the design

| Design | Built | Why |
|---|---|---|
| Permission `ai.settings.write` | Screen keys `company.ai_settings.read/write` | Same pattern as the other Company settings screens; the screen needs a read key as well |
| `bank_sessions` tool in Ask the books | Release B | `listReconciliationSessions` writes rows as it reads; the AI must call only readers that write nothing |
| Expand to a full page `/ai/[id]`; delete; export as Markdown or PDF | Later | Not needed to answer questions; archive covers removal |
| Panel in the shell layout | Root layout, with the shell announcing company and availability | Each page renders its own shell; only the root layout survives navigation, which the streaming answer needs |
| Evals over the golden companies in Release A | Not yet built | A meaningful eval needs a live model; the runner and cases come with the owner's key, before AI is turned on for any customer. The unit tests cover tool choice, arithmetic, the stored-chat view and Markdown safety |
| Tasks tab, context chip | Release B | They exist for background runs (reconciliation) |

## Checked in the dev app (bookone_pilot, owner login of the local pilot fixture)

A local OpenAI-compatible stand-in on 127.0.0.1 (OpenRouter's base URL pointed at it in the local database only; nothing sent outside the machine) scripted a tool call and an answer. Reports → Ctrl+J → "What was our profit this month?": chip "Read profit and loss", streamed answer "Profit for Dec 2026 is LKR 6,040.00" with Revenue 4,534.00 in a table, matching the report on screen, and a link to Profit and loss. Recorded: one run `done`, 3 steps (model, tool 878 ms, model), 4 messages, usage `ask_books` 3 calls LKR 0.82 and `titles` 1 call LKR 0.41, chat named "Profit this month". Reload kept the panel open with the chat. History listed it under Today. AI Settings: a limit of 9,000 refused ("at most LKR 5,000.00"), 3,000 saved and shown; choosing the OpenRouter model asked for the notice, then saved it with the date.

Findings fixed during the check:

| # | Where | Finding | Fix |
|---|---|---|---|
| 1 | Control Room → AI, Save key | Error "The "string" argument must be of type string… Received an instance of Object" | `pg().json()` fails under Next; JSON goes as `JSON.stringify(...)::jsonb`, and each change and its audit row are one transaction |
| 2 | Control Room → AI, limit | Saving the same value again wrote another audit row | Unchanged values are skipped |
| 3 | AI Settings, accept notice; Control Room add model | "Received an instance of Date" | Times are set with `now()` in SQL, not a JS `Date` parameter |
| 4 | Usage | `calls` counted every step (tools included) | Counts model calls only |
| 5 | Panel | Send stayed disabled until the chat was named | Busy ends at the `done` event |
| 6 | Panel at 1366 | Docked panel left the report columns cramped | The menu folds while the panel is docked under 1500 px and unfolds when it closes |
| 7 | AI Settings at 768 | Card titles wrapped beside their notes | Titles stay on one line; the note wraps below |
| 8 | Control Room → AI at 1100 and under | A role's model and fallbacks crowded one row | The model takes a full row, fallbacks pair below |

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Registry controls only (Button, SelectField, TextField, TextAreaField, SearchField, Badge, askText, askConfirm); no native select or date input
- [x] Writes on AI Settings and Control Room use `withFormPending`; sending a question streams inline and does not use the "Working… please wait" overlay (design 3.5)
- [x] One primary button per card (Save AI settings; Send in the composer)
- [x] Checked at 1920, 1366×768 (panel docked, page still usable) and tablet 768 (overlay sheet with scrim); no overlap or edge-hugging found after the fixes above
- [x] Keyboard: Ctrl/Cmd+J toggles, Esc closes when the composer is empty, Enter sends, Shift+Enter adds a line; the resize handle takes arrow keys
- [ ] Rechecked on staging with a live model after the image is published

Shared consumers: `app/layout.tsx` (panel), `bookone-shell.tsx` (header button, menu fold), `getTenantInfo` (`aiAssistant`), nav suites / hints / visibility (AI Settings under Company, hidden without the module), permission catalog and templates, the docs search (index moved to `lib/docs-search.ts`; `/api/search` unchanged), `packages/auth/vitest.config.ts` (automatic JSX for component tests).

## CoreGuard impact (required)

- Guard **G24** (migration 087): AI messages and steps written once; a message removed only with its archived chat; a step added only to a running run of the same company; a run starts running, only grows, finishes once and is never deleted; monthly usage only grows; role lists (platform and company) name only approved, unretired models, and a model cannot lose a role or retire while used for it; a provider key only as AES-256-GCM ciphertext with at most four characters shown. Eight guard tests.
- Registered in the guard manifest, ratchet, ruleset lock, registry test, error map and labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE and the CoreGuard CHANGELOG (2.18.0).
- PLATFORM_DB_ALLOWLIST: `apps/web/src/app/actions/platform-ai.ts` (1 use).
- No money, stock, tax, ledger or period is written by any AI code: every tool reads, and the reconciliation writes come in Release B, with their own CoreGuard checks.
- `packages/db/drizzle.config.ts` excludes the `ai_*` and `platform_ai_*` tables from the startup push; the company archive carries `ai_settings` only.

## Tests

- `packages/ai`: adapters and harness 21/21 (recorded streams for both adapters, tool order, limits, budget stop, fallback, abort).
- `packages/coreguard`: G24 Postgres 8/8; registry.
- `packages/auth`: new `ai-ask-books.test.ts` 13/13 (tools offered by job and module, strict schemas, no writing tool, cents arithmetic, stored-chat view, Markdown link safety and escaping); permission, nav and hint tests updated for `ai.assistant.use` and AI Settings.
- Full `pnpm lint`, `pnpm typecheck`, `pnpm test` and the CoreGuard gate before commit (see TASK_LOG).
