# CHG-20261212-ai-staging-fix — AI on staging: questions failed on Anthropic; Control Room shows why runs fail (v2.63.2)

Status: v2.63.1 checked on staging (Control Room → AI, key, test connection, the panel); the finding is fixed in v2.63.2 and checked locally; to be rechecked on staging after deploy.

- Author/agent and date: Claude (Opus 5.5), 2026-12-12. Owner instruction: "v2.63.1 is live now, check it. anthropic key also set. u may need to test 2.63.0 related tests as well. once done, proceed with phase B and finish it and push to live with any fixes u found on testing".
- Product version: 2.63.1 → 2.63.2. CoreGuard unchanged (2.18.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Checked on staging (v2.63.1 · 5250eb5, company ZZ-TEST v2.46 VAT, 1366×768)

| Step | Result |
|---|---|
| Control Room → AI, Overview | AI on, 8 companies with the module, 1 earlier run failed (provider "none") |
| Providers | Anthropic on, key saved ••••ngAA on 12 Dec 2026; the others off with no key; no secrets-key warning, so `PLATFORM_SECRETS_KEY` reaches the container |
| Test connection (Anthropic) | "Works: Claude Haiku 5.5 answered "OK" in 599 ms." |
| Header AI button, panel | Opens docked; the Orbit mark and the first-hello mascot show |
| Question "What was our profit this month, and what drove it?" | **Failed at once**: "Something went wrong while answering. Try again in a moment." with the worried mascot |

## Findings

| # | Where | Finding | Fix (v2.63.2) |
|---|---|---|---|
| 1 | Anthropic adapter | Every question sends the Ask the books tools with `strict: true`. Anthropic's strict tool schemas reject numeric, length and pattern constraints, and `account_ledger.page` had `minimum` and `maximum`, so every question with tools got a 400 before any text. Test connection sends no tools, so it passed. Release A was only run end to end against the OpenAI-compatible stand-in, which accepts them | `strictSchema` removes the keywords Anthropic rejects from what is sent (`minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `minLength`, `maxLength`, `pattern`, `maxItems`, `uniqueItems`, `minProperties`, `maxProperties`, `minItems` above 1). Property names that look like keywords are kept. Numeric bounds move into the field's description ("From 1 to 200."). Our own `validateInput` still checks the full schema before a tool runs |
| 2 | Control Room → AI | A failed run showed only as a count; the super admin could not see why without the server logs | Overview → **Recent failures**: the last 10 failed runs in 7 days with company, agent, time, model and the provider's own error text (from the model step, never the request) |

The cause of finding 1 is inferred from Anthropic's documented strict-schema limits; staging showed no error text (that is finding 2). The recheck after deploy confirms it: if a question still fails, Recent failures now shows the provider's message.

## Checked locally

- Unit: the cleaned schema for every Ask the books tool contains none of the rejected keywords; `strictSchema` keeps property names, `enum` and `required`, does not change the original schema, and writes the bounds into the description.
- Dev app (bookone_pilot), Control Room → AI at 1366×768: Recent failures lists today's three local failures with "openrouter: could not connect (fetch failed)" and the model; no overlap.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Existing `.ux-card` and `.ux-rows` kit; no new controls
- [x] Long provider messages wrap (`overflow-wrap: anywhere`)
- [x] Checked at 1366×768
- [ ] Rechecked on staging with a live model after deploy

## CoreGuard impact (required)

None. No money, stock, tax, ledger or period code; no migration. The new overview query reads `ai_runs` and `ai_steps` in `platform-ai.ts`, which is already on the platform-db allowlist (CI-12, one use, unchanged).

## Tests

- `packages/ai/test/adapters.test.ts`: new test for `strictSchema` (23 tests in the package).
- `packages/auth/test/ai-ask-books.test.ts`: every tool's schema as sent to Anthropic has no rejected keyword.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`: recorded in TASK_LOG for 2026-12-12.
