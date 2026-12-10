# CHG-20261210-withholding-complete — Withholding tax checked on staging and completed: IRD schedule, supplier tab, menu fix

Status: implemented; to be checked again on staging after the image is published.

- Author/agent and date: Claude (Opus 5.5), 2026-12-10. Owner instruction: "let's finalize all stocktake and withholding tax section fully"; scope chosen by the owner: staging check + IRD schedule (not customer WHT or several rates per supplier).
- Product version: 2.57.2 → 2.58.0. CoreGuard unchanged (2.14.0).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## Staging check (v2.57.1, ZZ-TEST v2.46 VAT, 1920×1080)

Supplier "ZZ-TEST Nimal Perera consulting and bookkeeping services" at 5 % above LKR 100,000; bills of 60,000 and 90,000 on 2026-12-10.

| Step | Result |
|---|---|
| Pay the 60,000 bill | Nothing kept (under the threshold) ✔ |
| Pay the 90,000 bill | 7,500 kept (5 % of the month's 150,000, catching up the first payment), bank 82,500 ✔ |
| Register | WHT-202612-0001, To pay to the IRD, due 2027-01-15 ✔ |
| Pay the IRD (reference ZZ-TEST IRD-WHT-2026-12-000781) | Confirm dialog, month Paid, to pay 0 ✔ |

| # | Finding | Fix |
|---|---|---|
| 1 | **Purchase → Withholding tax was never in the menu** (since v2.52.0): the sidebar looks up access by label and the label had no rule. **Company → Print designs** had the same fault (since v2.26.0) | Menu access aliases moved to `lib/nav-access-aliases.ts` with both added; new `nav-access.test.ts` fails a menu item without an access rule (failed on Print designs before the fix) |
| 2 | Supplier withholding settings below the full-height vendor form, out of sight, with their own white save | **Withholding tax** tab of the vendor form (PartyForm `extraTabs`), blue save |
| 3 | Main actions white: Save withholding tax, Record payment to the IRD | Primary |
| 4 | Certificate number looked like plain text | Link colour |
| 5 | Certificate squeezed to 760 px, Print button wrapping, "Their TIN" unclear | Sheet layout up to 1100 px, blue Print, "Company TIN" |
| 6 | Certificate "Amount of the bill 90,000 · tax 5 % 7,500" looked wrong | Basis shown: this payment, paid to the supplier in the month, tax kept in the month, tax on this certificate, and a sentence on the month catch-up |
| 7 | Long page with month links, list, form and aside | `ScreenTabs`: months and the month's figures in the head; tabs Tax kept, Pay the IRD, IRD schedule, What it posts |

## New: IRD schedule

One line per supplier for a month: TIN, NIC, address, nature of payment, rate, paid in the month, tax kept, certificates; totals; suppliers with neither TIN nor NIC named. On the **IRD schedule** tab, as a printable page (`/purchase/withholding/schedule?month=`) and as CSV (`/api/withholding/schedule?month=`).

## Effect on existing data

None.

## UI/UX impact (UI_DESIGN_RULEBOOK checklist)

- [x] Screen types: Withholding tax as an overview with tabs; certificate and schedule as print sheets; supplier settings as a tab
- [x] One primary per tab; registry controls; withFormPending kept
- [ ] Rechecked on staging at 1920, 1366×768 and tablet after the image is published

Shared consumers: `PartyForm` (customers and vendors: new optional `extraTabs`, unchanged without it), `PrintSheetButton` (optional `className`), the sidebar access map (`workspace.ts`).

## CoreGuard impact (required)

No posting changes. `lib/withholding.ts` (financial surface) gains pure schedule and CSV functions that only read deductions; the payment rule and `withholdingDue` are unchanged. Deductions stay under **G16** (append-only, remittance written once) and **CG-T03** (payment and remittance entries agree with the register); the schedule reads the same register rows those rules protect.

## Evidence

- `withholding-schedule.test.ts` 4 tests failed before the code (functions missing), pass now; `withholding.test.ts` unchanged and passing (19 together).
- `nav-access.test.ts` failed on Print designs before the alias, passes now (3).
- Web typecheck clean; full lint, typecheck and tests before push.
