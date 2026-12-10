# CHG-20261210-withholding-tax — Withholding tax on supplier payments (roadmap item 3)

Status: implemented; database tests and golden replay to run in CI / on a machine with Postgres (see Known gaps).

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "can we do everything upto asset module stage at once including the fix for the stock levels valuation too" (2026-12-10).
- Product version: 2.51.4 → 2.52.0; base 33dbe43. CoreGuard 2.11.0 → 2.12.0 (guard G16, check CG-T03).
- Design: [WITHHOLDING_TAX_DESIGN.md](../WITHHOLDING_TAX_DESIGN.md). Golden rule IT-06; GC-006 events E12x, E12, E20, E22.
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.
- Codebase Memory MCP: not available in this session; discovery used grep.

## What changed

| Area | Now |
|---|---|
| Supplier (Parties → Vendors → Edit) | New card **Withholding tax**: keep tax yes/no, rate %, monthly threshold, what it is for (`parties.wht_rate_bp`, `wht_threshold`, `wht_kind`) |
| Pay Vendors | Works out the tax for each supplier with a rate (month total of full bill amounts above the threshold × rate, less tax already kept that month, capped at the payment); shows tax kept and "Paid from bank". The server works it out again and refuses a different amount: "Payment to … above LKR 100,000.00 in the month needs 5 % WHT (LKR 7,500.00). Nothing is posted." Date and account now use the registry DateField and SelectField (the form had a native date input and select) |
| Posting | Per bill: Dr 2100 (full bill) / Cr bank (paid) / Cr 2180 Withholding tax payable (kept). Allocation = full bill. 2180 created on first use (`purchase_settings.wht_account_code`, default 2180) |
| Register (Purchase → Withholding tax, `/purchase/withholding`) | Month tabs, list of deductions (certificate WHT-YYYYMM-0001, date, supplier, bill, bill amount, rate, tax kept, status), side panel kept / paid / to pay by the 15th, **Pay … to the IRD** (bank, date, IRD reference): Dr 2180 / Cr bank for the month's open deductions |
| Certificate (`/purchase/withholding/[id]`) | Printable: payer and TIN, supplier and TIN, kind, bill, date, amount, rate, tax kept, paid to supplier, IRD date and reference |
| Undo | Reversing a payment whose tax was paid to the IRD, or the IRD payment itself, is refused with a plain message (`withholdingReversalProblem`) |
| AgentBridge | Read tool `list_withholding` (base `read` capability, optional month): months and deductions in cents. No tool keeps tax, changes a rate or pays the IRD |
| ERP docs | New `purchase/withholding-tax.mdx`; `developers/agentbridge.mdx` and `docs/AGENT_BRIDGE.md` sections |
| Navigation | Purchase → **Withholding tax** (permission `purchase.payments`, same as Pay Vendors) |

## Effect on existing data

Additive migration `077_withholding_tax.sql`: three nullable/defaulted supplier columns, one settings column, new table `withholding_deductions`. Suppliers start with no rate, so every existing payment flow is unchanged until a rate is set.

## UI/UX impact

Registry controls only on the new and changed screens (SelectField, DateField, TextField, AmountField, Button, Badge, FormBackLink); writes use `withFormPending`; the IRD payment confirms with `askConfirm`. Calm-screen `.ux-*` kit; new `.wht-*` classes mirror `.cheque-*`.

- [x] Purpose sentence and one primary action per view (Save withholding tax, Record payment, Record payment to the IRD, Print certificate)
- [x] No codes or enums on the main surface (status words To pay to the IRD, Paid to the IRD, Payment undone)
- [x] Sentence case; money with 2 decimals; amounts right-aligned in tables
- [x] Only applicable actions (IRD form only when the month has tax to pay and the job can write)
- [x] Empty and error states say what to do next (no tax yet → set a rate on a supplier; date before the last deduction names it)
- [x] Nothing posted by an assistant
- [x] Pay Vendors repaired: native date and select replaced (UI-02 baseline shrinks)
- [ ] Checked at 1920, 1366×768 and tablet with the layout check: on staging after the image is published (not possible locally: Docker Desktop's engine does not start on this machine)

Shared consumers: `allocateDocumentPaymentBody` and `allocatePaymentBatch` (receipts unchanged: `withheld` only applies to AP bills and a receipt batch refuses withholding); `createReversingEntry` gains a check that is silent for every entry without a paid deduction.

## CoreGuard impact (required)

- **G16** (migration 077, trigger `cg_g16_withholding`, function `trg_g16_withholding`): deductions never deleted; start unpaid; payment, supplier, bill, account, dates, gross, rate, amount, kind and certificate fixed; the IRD payment written once, on or after the deduction date, never changed. Manifest, ratchet, registry test, error map, labels, `KNOWN_ERRORS.md`, `IMPLEMENTATION_GUIDE.md` updated.
- **CG-T03** (high, revision 1): register ≠ books (tax credited in the payment entry, entry debits the full bill, IRD payment clears what it paid, no supplier payment credits the WHT account without a deduction). Five detector cases.
- Unchanged checks that now see these entries: CG-A04 (allocation ≤ the AP control line, which is the full bill), CG-A02/A08 (supplier balances settle by the full bill), G11/G10 (party on the AP line).
- Financial surface: `apps/web/src/lib/withholding.ts`, `packages/db/src/schema/withholding.ts` (66 entries). Ruleset lock regenerated.
- Tests first: `withholding.test.ts` (15, failed first: module missing), registry and error-map tests (failed first on G16/CG-T03), `withholding-tools.test.ts` (failed first: tool missing).
- Golden: GC-006 E12x, E12, E20, E22 no longer wait for a module (`requiresModule` and the WHT known gap removed; answer key amounts unchanged). Driver: supplier rate from the key's party note and company WHT rate; `supplier_payment` sends the tax kept (bills − amount paid); new `tax_payment` handler pays the previous month to the IRD; refusal line for "needs 5 % WHT".

## Evidence

- `withholding.test.ts` 15/15; `stock-level-value.test.ts` 4/4; coreguard registry 10/10; coreguard-errors 6/6; AgentBridge 177/177 (package run; in the parallel workspace run two RSA key tests timed out at 5 s with the CPU at 100 %, and pass alone).
- Workspace `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm test` all other packages green (accounting 35 files, auth 47 files + 11 database-skipped, coreguard 6 + 56 database-skipped, commerce, ledger-core, statement-import, db, print-design, worker).
- CoreGuard gate against the previous commit.

## Known gaps

- Not run locally: the G16 Postgres tests (`withholding-g16.postgres.test.ts`), the CG-T03 detector cases and the GC-006 golden replay. Docker Desktop's engine does not answer on this machine. The G16 and CG-T03 tests run in the CI step "CoreGuard guards, flows and Sentinel detectors"; the golden replay (`COREGUARD_PILOT=1`) runs where Postgres is available.
- Screens not yet seen in a browser (staging check after redeploy).
