# CHG-20261208-cheque-management — Cheque management (roadmap item 2), AgentBridge cheque tools, ERP docs for v2.46–v2.48

Status: implemented. Pushed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-08. Owner instruction: "yes pls go aheard. also make sure to update the erp docs with new features as well. indepth. also any necessary needed connections for agent system of ours as well. new features should have the agent access through api mechasnism as needed as well. so in our plans, those things should be included as well . docs, coregurds, test, agentbridge, ui test, likwise" (2026-12-08).
- Product version and base: 2.47.3 → 2.48.0; base `9af3db0`. CoreGuard 2.8.0 → 2.9.0 (guard G13, check CG-A13, CG-A05 revision 2).
- QA repository: no rule or case changed. External UX/UXW/WB refs: none; pinned QA revision unchanged.
- Design: [CHEQUE_MANAGEMENT_DESIGN.md](../CHEQUE_MANAGEMENT_DESIGN.md). Golden rule HW-03; GC-010 events E07, E11, E12, E13b.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Roadmap | `docs/ROADMAP_REMAINING.md` has a "Definition of done for every item": design, CoreGuard, tests, AgentBridge access, ERP docs, UI test with the layout check, release |
| Cheque register (`/sales/cheques`) | Tabs To deposit / All waiting / Deposited / Returned / Cancelled, an at-a-glance panel (to deposit, overdue > 7 days, due in 7 days, returned not paid), Record cheque. Nav item **Cheques** under Sales (permission `sales.payments`) |
| Record cheque (`/sales/cheques/new`) | Customer, number, bank, branch, date on the cheque, amount, received on, for invoice, note. No journal |
| Cheque page (`/sales/cheques/[id]`) | Facts and only the action that applies: **Deposit cheque** (waiting and dated today or earlier), **Cancel cheque** (waiting), **Cheque returned by the bank** (deposited); links to receipts, the returned item and the debit note |
| Deposit | Bank account (11xx), date not before the cheque date, allocation to the customer's open items (pre-filled), "Left to choose". Runs the existing receive-payment action: Dr bank / Cr 1300 per invoice |
| Returned cheque | Date, reason, bank fee (Dr 6600 / Cr bank), optional recharge to the customer. Posts Dr 1300 / Cr deposit bank and a new AR item `returned_cheque` (CHQ-RTN-0001); the recharge is a `customer_debit_note` (DN-C-0001), Dr 1300 / Cr income account, no VAT |
| Customer debit notes (`/sales/debit-notes`, `/new`, `/[id]`) | Also usable alone (late-payment charge) |
| AR lists | `returned_cheque` and `customer_debit_note` count as AR invoice types in receive payment, aging, statements, `posted-obligations`, `commercial-docs`, `documents`, and CoreGuard `AR_INVOICE_TYPES` |
| AgentBridge | New abilities `cheque_read` / `cheque_write` (job keys `agent_bridge.cheque_read` / `agent_bridge.cheque_write`, module sales). Tools `list_cheques`, `get_cheque_summary`, `record_received_cheque` (pending only, strict schema, `amountMinor` cents, assistant name stored). Company → AgentBridge → Change abilities: **Cheque register** switch. No deposit/return/cancel/debit-note tool |
| ERP docs (`apps/web/content/docs`) | New: `sales/cheques.mdx`, `sales/advances.mdx` (advance VAT), `getting-started/accuracy.mdx` (guards, Sentinel, golden companies, expert certification). Rewritten/extended: `sales/returns.mdx` (discount credit notes, 4060, VAT on unlinked credit notes), `purchase/bill.mdx` (freight VAT, supplier rebate), `pos/index.mdx` (Mixed payment), `inventory/rental.mdx` (use the hire deposit for an invoice), `developers/agentbridge.mdx` and `developers/errors.mdx` (cheque tools). `docs/AGENT_BRIDGE.md` section |

## Effect on existing data

New table `cheques` (migration `074_cheques.sql`) only. Existing documents, receipts and entries are unchanged. GC-010's four cheque events are no longer waiting on a module; its answer key is unchanged except `requiresModule` removed and `knownGaps` empty.

## UI/UX impact

Registry controls only (SelectField, TextField, AmountField, DateField, TextAreaField, Button, Badge, FormBackLink); writes use `withFormPending`; the returned-cheque form confirms with `askConfirm`. Calm-screen `.ux-*` kit; new `.cheque-*` classes used only by these screens.

- [x] Purpose sentence and exactly one primary action per view (Record cheque, Deposit cheque, Cheque returned by the bank, Cancel cheque, New debit note)
- [x] No jargon, ids or enums on the main surface (status words Waiting, Deposited, Returned, Cancelled)
- [x] Sentence case; no uppercase labels
- [x] Only applicable actions shown (deposit only when due, cancel only waiting, returned only deposited)
- [x] Status words plus Badge tone
- [x] Money with 2 decimals
- [x] Empty, finished and error states say what to do next (empty tabs, deposit before the date names the date, duplicate cheque names it)
- [x] Nothing posted without a person (assistants only write a waiting cheque)
- [x] No browser pop-ups (askConfirm)
- [ ] Checked at 1920, 1366×768 and tablet with the layout check: on staging after the v2.48.0 image is published (see Staging check)
- [x] Registry controls only; test ids and accessible names of existing controls unchanged (AgentBridge abilities form gains one switch)

Shared consumers: `sourceDocumentHref` / new `customerItemHref` (aging, payments, receive-payments form) open the new document types on their own pages; `receiveCustomerPayments` is reused unchanged by the deposit. The AgentBridge abilities form and `setAgentBridgeConnectionAbilities` gain an optional `cheques` field; omitted it changes nothing.

## CoreGuard impact (required)

- **G13** (migration 074, trigger `coreguard.trg_g13_cheques`): no delete; party, number, bank, cheque date, amount, direction fixed; only pending→deposited, pending→cancelled, deposited→dishonoured; deposit needs account, date ≥ cheque date and receipts; dishonour needs its transaction, returned document and a date ≥ deposit; same cheque twice refused (unique index unless cancelled). Error map, labels, KNOWN_ERRORS, IMPLEMENTATION_GUIDE, ratchet guards updated. Not a `NNN_coreguard_*` file, so the ruleset lock covers it through the check registry, as for 073.
- **CG-A13** (high): deposited/dishonoured receipts exist, not voided, sum to the amount; dishonour entry and returned item match; pending/cancelled cheques have no entries. 4 detector cases.
- **CG-A05 revision 2**: a `returned_cheque` document's bank line is not money paid (the first golden replay found "CHQ-RTN-0001 entry differs from total"); new detector case failed against revision 1.
- `AR_INVOICE_TYPES` extended; CG-A01/A02/A03/A08 and CG-T01 see the new documents (no VAT on them).
- Golden review fingerprint ignores `requiresModule`, so removing it does not invalidate expert decisions (test added).
- Financial surface: `apps/web/src/lib/cheques.ts`, `apps/web/src/app/actions/cheques.ts`, `packages/db/src/schema/cheques.ts` (59 entries).
- Tests first: accounting posting builders (9), G13 database tests (11), CG-A13 (4), CG-A05 case, golden-review fingerprint, AgentBridge cheque tools (6), ab04 job keys — each failed before the code.

## Evidence

- Accounting cheque tests 9/9; G13 database tests 11/11; CoreGuard detectors CG-A13 4/4 and CG-A05 4/4; registry, gate and golden-keys tests 39/39; golden-review 28/28.
- GC-010 golden replay: every event matches its key, all Sentinel checks silent, with E07, E11, E12, E13b and E16 performed.
- AgentBridge package 173/173 (35 files); auth package 270 passed, 85 skipped (database tests run separately).
- Full workspace `pnpm lint && pnpm typecheck && pnpm test`: exit 0 (accounting 359, agent-bridge 173, auth 270 + 85 database-skipped, commerce 78, statement-import 48, print-design 25, coreguard 90 + 239 database-skipped, worker 14, ledger-core 10, db 7).
- CoreGuard full suite on Postgres 16: 329/329.
- Golden replay on the restricted app login: 12/12 companies match their keys.
- Gate `npx tsx scripts/coreguard/gate.ts --base HEAD~1` run on the commit before push.
- Not run locally: the browser specs and the three screen sizes (staging check below).

## v2.48.1 — CI fix (CoreGuard 2.9.1)

The image workflow of v2.48.0 (run 48116586089) failed in "Pilot custom-bank": `coreguard-health.spec.ts` expected Database guards "All in place" and the Health check showed "1 missing". G13 had a label on the Health check and was in the ratchet, but its trigger `cg_g13_cheques` and function `trg_g13_cheques` were not in the guard manifest (`packages/coreguard/src/guards/manifest.ts`). So the page expected nothing for G13 and called it missing, and CG-P01 did not watch the G13 trigger. Production Check passed; no image of v2.48.0 was published.

- Fix: both added to the manifest (migration 074). CG-P01 hash changed, so CoreGuard 2.9.1 and the lock is regenerated; no check revision changed.
- Test first: a registry test that every ratchet guard has a manifest trigger and every new trigger exists in the migrations failed on G13, then passed.
- Checks: registry and CG-P01 on Postgres 15/15; full workspace lint, typecheck and test; CoreGuard Postgres suite; gate against the previous commit.

## Staging check (v2.48.1) and v2.48.2 layout fixes

Checked on https://bookone.clossyan.com (v2.48.1 · d724b32), company ZZ-TEST v2.46 VAT, 2026-12-09, in Chrome at 1920, 1366 and 768 wide (1366 and 768 in a fixed-width frame, because the window could not be resized).

- Health check: Database guards "All in place"; G13 "Yes".
- Record cheque 100231 (People's Bank, LKR 12,500, dated today, for INV-20261208-0001) → Due; deposit to 1100 Commercial Bank → Deposited, invoice open 58,000 → 45,500.
- Mark returned (Insufficient funds) with bank fee 250 charged as a debit note → Returned; CHQ-RTN-0001 LKR 12,500 and DN-C-0001 LKR 250 listed under Returned cheques and debit notes; the invoice stays paid; both appear as payable rows on the next cheque's deposit.
- Post-dated cheque 100232 (2026-12-24) → Waiting, no deposit form; cancelled with a reason → Cancelled, nothing posted.
- Tabs (To deposit, All waiting, Deposited, Returned, Cancelled) and At a glance totals match.
- Not checked: the AgentBridge "Cheque register" ability switch. It appears on a connected assistant's row (Change abilities), and staging has no connected assistant; connecting one needs an OAuth sign-in from Claude or Codex. Covered by unit tests and typecheck only.
- Left on staging: cheque 100233 (HNB, LKR 5,000, Due) used to preview the fixes.

Layout problems found and fixed in v2.48.2 (UI only; CoreGuard impact: none, no money, stock, tax, ledger or period code changed):

1. At a glance: "count · LKR amount" broke over two lines ("1 · LKR" / "12,500.00"). Fix: `.cheque-glance dd { white-space: nowrap }`; the label wraps instead.
2. At a glance: "Post-dated:" note touched the totals. Fix in the shared kit: `.ux-guide > .ux-statement + p { margin-top: 14px }` (same gap for every side guide with a statement followed by a note).
3. Deposit table: a visible "Pays on INV-…" label wrapped above each amount box although the row names the item. Fix: label kept for screen readers only (`.cheque-pay-field > label`).
4. Cancel this cheque: the button sat level with the hint text, below the "Why" box. Fix: `.cheque-inline-action` aligns to the top with 22px padding; measured centre of input and button equal (977.8px).
5. Returned cheques and debit notes at 768: dates broke as "2026-" / "12-09". Fix: date cell does not wrap.

Fixes 1–4 previewed on staging by injecting the same CSS; 5 follows from the same rule. UI checklist: registry primitives unchanged (TextField, AmountField, SelectField, DateField); no native select or date input; existing `.ux-*` kit extended, no new design system; access and business behaviour unchanged.

Seen, not changed (shared, not part of cheques): the DateField month title wraps to two lines ("December" / "2026"); at 768 the sidebar stays open.

## Not in this version

Cheques issued to suppliers, cheque printing, VAT on debit notes, two-step bank clearing, re-presenting the same cheque.
