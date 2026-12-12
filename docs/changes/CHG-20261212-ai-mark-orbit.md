# CHG-20261212-ai-mark-orbit — BookOne's AI mark "Orbit" with run states and mascot moments; AI keys reach the web container

Status: implemented and checked locally (unit tests and the dev app against `bookone_pilot` with a local stand-in model at 1920, 1366×768 and 768).

- Author/agent and date: Claude (Opus 5.5), 2026-12-12. Owner instructions: "in our system, i like to have a unique icon like claude have … rich animations in different stages, when thinking, using tools, waiting … also there is a small animated mascot"; after three concepts, "lets move with bead"; after three Bead variations, "lets build orbit. set its speed to 0.75x for all animations except idle. it should be 1x. by the way, how should i set platform key in the portainer".
- Product version: 2.63.0 → 2.63.1. CoreGuard unchanged (2.18.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## What it does

1. **`components/ai/ai-mark.tsx` (new, own code, no animation library)**: the "Orbit" mark, three violet abacus beads on a ring, drawn into an SVG by one shared `requestAnimationFrame` loop that stops when no mark is mounted. States: idle (breathing), thinking (circling with trails), tool (gold spark in the middle), writing (beads chase, stretched), waiting (dashed ring, for Release B approvals), done (beads merge, a tick draws, small burst), error (beads fall, red, shake). Mascot moments: the centre bead gets a face and the beads circle it: first hello, limit reached (sleepy, floating z), something failed (worried), and for later releases all matched and month closed. Idle runs at 1x; every other state and moment at 0.75x (owner). With "reduce motion" it draws one still frame per state. Small marks (20 px) get a thicker ring and larger beads so the ring stays visible.
2. **Where it shows**: the header's AI button (replaces the sparkles icon and follows the run through a new `activity` panel signal), the panel header next to the chat title, the welcome screen (64 px; the mascot says hello once per browser), a status line under a running answer ("Thinking…", "Reading your books…", "Writing…"), the over-budget block (sleepy mascot) and the failure note (worried mascot).
3. **Failed runs are shown as failed**: a run that ends with an error status (provider or server failure) arrives as a normal `done` event with a note; the panel now marks it failed (`runFailed`) and shows the worried mascot, where before the note looked like any other.
4. **AI variables reach the web container**: `docker-compose.staging.yml` and `docker-compose.prod.yml` list each web variable by name and did not pass `PLATFORM_SECRETS_KEY`, so setting it in the Portainer stack would not have reached the app. Both now pass `PLATFORM_SECRETS_KEY` and the optional `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` and `OPENROUTER_API_KEY` (`OPENAI_API_KEY` was already there). `docs/PORTAINER_SETUP.md` and `.env.example` document them.
5. Design: docs/AI_AGENTS_DESIGN.md section 3.6 (new).

## Checked in the dev app (bookone_pilot, owner login of the local pilot fixture)

- A slow local stand-in provider (pauses between chunks) so each state could be seen. Recorded sequence for "What was our profit this month?": Thinking → Writing ("Let me read the report.") → Reading your books → Thinking → Writing → done (merge and tick); the header mark followed each step.
- First hello mascot on a new empty chat; once per browser (`bookone.ai.hello`).
- Provider stopped: the note "Something went wrong while answering. Try again in a moment." showed with the worried mascot. **Found and fixed**: before the fix this note had no failed state.
- Owner limit set to LKR 1: the over-budget block showed the sleepy mascot with floating z. Limit removed afterwards.
- **Found and fixed**: at 20 px the ring was half a pixel wide and the three beads read as a down arrow; the ring is now at least 1.3 screen pixels and beads are 1.3x on marks of 28 px or less.
- **Found and fixed**: the mark was blank until the next animation frame after mounting; it now draws its first frame at once.
- Layout: 1366×768 (docked), 768 (sheet over scrim) and 1920 (docked, on AR aging); no overlap or edge-hugging. Viewport reset afterwards.
- Pilot database restored: company roles `{}`, owner limit NULL, the stand-in model retired with no roles, OpenRouter disabled with its real base URL. The test chats stay (G24, append-only).

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] No new controls; existing registry Buttons keep their variants; the mark is decorative (`aria-hidden`) and the status text beside it is in the thread's `aria-live` region
- [x] `prefers-reduced-motion`: one still frame per state, no loop
- [x] Checked at 1920, 1366×768 and 768; no overlap or edge-hugging
- [x] Colours: the mark's violet is its own identity and is not used for controls; brand blue stays on buttons
- [ ] Rechecked on staging with a live model after the image is published

## CoreGuard impact (required)

None. No money, stock, tax, ledger or period code changed; no migration; no guard changed. The compose files only pass extra environment variables to the web container.

## Tests

- `packages/auth/test/ai-mark.test.ts` (new, 8 tests): the state rules (`runMarkState`: thinking, tool while a report is read, writing, the done/error flash, a stale flash never shows during a new run), `runFailed` (error fails; done, stopped and over budget do not), and the markup (decorative 96-unit SVG at the asked size).
- `packages/auth/test/ai-ask-books.test.ts`: unchanged, passes.
- `pnpm lint`: exit 0. `pnpm typecheck`: exit 0. `pnpm test`: the first run had three AgentBridge tests time out at 5 s while generating RSA keys on a busy machine (package not touched here); both files pass on their own (14/14) and the full run with `--continue` passes (11 of 11 tasks).
