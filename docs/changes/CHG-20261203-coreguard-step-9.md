# CHG-20261203-coreguard-step-9 — Golden company replay

Status: implemented. Pushed directly to master (owner decision 2026-12-02). All answer keys are drafts without the accountant's signature.

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-03. Owner instruction: "lets finish rest of the remaining steps all at once" (2026-12-03).
- Product version and base: 2.44.0 → 2.45.0 (with Step 10); base `6077a48`.
- QA repository: no rule or case changed.
- Codebase Memory MCP: not available in this session; discovery used grep.

## CI of v2.44.0 (Step 12)

All gate rules and Production Check passed. The Docker web image workflow (run 47074087119) was green and published the web and worker images.

## What

- The 12 golden companies run event by event through the real actions (`packages/auth/test/golden-driver.ts`). After each event and each month CoreGuard's own SQL compares journal, stock, customer and supplier balances with the answer key, to the cent. BookOne's own reports are compared for each month as well.
- Every Sentinel check of the company must be silent at the end, and the checks of a backup restore must agree with the Sentinel.
- The lab suites `golden` and `restore-agreement` are real. The Health check page shows the counts per company.
- The replay runs in the lab only, not in the pilot list.

## Result

| Company | Passed | Waiver | Open difference | Waiting for a module |
|---|---|---|---|---|
| GC-001 | 42 | 2 | 2 | 1 |
| GC-002 | 23 | 0 | 0 | 0 |
| GC-003 | 16 | 0 | 3 | 7 |
| GC-004 | 11 | 0 | 0 | 14 |
| GC-005 | 14 | 0 | 0 | 9 |
| GC-006 | 14 | 0 | 1 | 14 |
| GC-007 | 14 | 0 | 0 | 16 |
| GC-008 | 7 | 0 | 0 | 12 |
| GC-009 | 18 | 0 | 0 | 13 |
| GC-010 | 17 | 0 | 1 | 5 |
| GC-011 | 19 | 0 | 2 | 11 |
| GC-012 | 3 | 0 | 0 | 23 |

A company "passes" when no event differs from the key outside the list in `packages/coreguard/src/golden/gaps.ts`. Waiting events need a module BookOne does not have, or build on such an event; they are **not tested**.

## Open differences without a waiver: the owner decides

- VAT on customer advances: GC-003 E03a and E15, GC-006 E02. CGW-0001 names GC-001 only.
- GC-001 E10: no VAT on the freight of a supplier's tax invoice. The replay claims it with a second entry.
- GC-001 E14 and GC-011 E04: one counter sale cannot be paid in two ways. The replay moves the card part with a transfer.
- GC-003 E09a: a hire deposit cannot be used for an invoice that already exists.
- GC-010 E18a: no credit note for a settlement discount. GC-011 E06: no credit note for a supplier rebate.

None of these is counted as passed. GC-001, 003, 006, 010 and 011 are not in the ratchet.

## Faults found and fixed

| Fault | Now |
|---|---|
| Purchases, goods receipts, purchase returns, bill approval, stock adjustments and opening stock always used 5100, sales used the product's own inventory account | All use the product's account |
| An account the company made itself was replaced by a guess | The chosen account is used; an unknown code is refused |
| An advance was always applied on the day it was given and through the same cash account | Date, cash account and expense account can be chosen. Without a choice it works as before |
| The customer was missing on the hire deposit line (2400) of a hire invoice | The line names the customer |
| A stock adjustment always went to 6800 | Another expense account can be chosen; 6800 stays the default |

## Limits

- Companies that use another inventory account than 5100 have their **old** purchases on 5100. Nothing is repaired automatically; the accountant can move them with a journal.
- The hire write-off still credits 5100. The transfer screen offers no locations.
- BookOne's cash flow report counts Card Clearing (1200) as cash; the keys do not. The comparison adds the key's own 1200. Question for the accountant.

## UI/UX impact

Screens: New stock adjustment, Advances (apply), Health check text. Shared consumers: the apply form serves customer, supplier and staff advances. Field names and test ids kept. External UX/UXW/WB refs: none; no QA finding closed.

- [x] One primary action per view; only fields that apply are shown
- [x] No jargon beyond the account code; sentence case
- [x] Registry controls only (SelectField, DateField, TextField, FormBackLink); accessible names kept
- [x] Nothing posted without a person; no browser pop-ups
- [ ] Checked at 1920, 1366×768 and tablet: **not done**. Only type checks and the pilot's browser lane cover it

## CoreGuard impact (required)

- Rules first: the replay was the failing test for each fault; `packages/accounting/test/coreguard-golden-faults.test.ts` failed before the engine changed.
- The comparison core and its tests were written together, so those tests did not fail first.
- Checks that watch this area: CG-L01, CG-L02, CG-I01, CG-I02, CG-I06, CG-A01, CG-A02, CG-A08; guards G01 and G10. The golden replay runs all company checks.
- No check, guard or answer key changed. CoreGuard 2.6.0 (new suites). Ratchet: 7 golden companies.
- Ledger effect of this change: other accounts for companies with own inventory accounts; nothing changes for companies on 5100.

## Evidence

- Full golden replay on the restricted login: 12 of 12 tests passed, restore agreement true for all 12.
- `golden-compare` 22, `certificate` 7 (2 failed first), engine faults 5.
- Full package tests, pilot, lab and gate: see the Step 10 record.
