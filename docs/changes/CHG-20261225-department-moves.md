# CHG-20261225-department-moves — Move amounts between departments, and departments from outside

Status: done, v2.101.0.

- Author/agent and date: Claude (Opus 5.6), 2026-12-25. Roadmap item 14, release DP3. Design: docs/DEPARTMENTS_DESIGN.md sections 9, 10 and 14.
- Product version: 2.100.0 → 2.101.0, base 9adb574. Migration 118. CoreGuard 2.45.0 (85 checks).
- QA repository: no rule or case changed; external UX/UXW/WB refs: none; pinned QA revision unchanged.

## CoreGuard impact

- **G33 (new guard):** an entry of kind `department_move` adds up to nothing for each account, location and brand. Income and expense accounts only, no stock. Checked at commit, when all lines are there.
- **CG-D05 (new, high):** finds a move written past the guard.
- **CG-D02 revision 2:** does not list the moves, and is quiet for an account and month once nothing is left without a department.
- **Posting:** a move keeps exactly the departments it names (`departmentRule: 'as_given'`), so the usual department does not fill an empty side.
- **Amounts of existing postings do not change**, with one exception, a fault: see "Fixed".
- The tests of the rules and the posting were written before the code; the first run failed as expected (4 tests).

## What changed

- **Accounting → Journal → Move between departments.** Date, account, location, from, to (up to 20) and a reason. A table shows the month before and after. More than a department has is a warning.
- **Reverse** on the Journal page undoes a move. A person limited to some locations moves amounts of one of those only.
- **Bank reconciliation:** a Department beside the Category when a bank line becomes an entry, in both views. The company's setting applies as on any form.
- **Document Inbox and AI tools:** `department` (code or name) on a supplier bill. An unknown one is a question before the bill can be approved; one archived after approval stops the posting with a plain reason.
- **Commerce API (spec 1.6.0):** optional `department` on an order line. Unknown or archived: 422, one issue for each line, nothing stored. If it is archived while the order waits, the usual department applies.

## Fixed

- **A website refund in a company with several locations was refused** ("Select a location for this entry"), because the refund did not name one. It now takes the location and brand of its sale, and the departments of the sale's lines.
- **Two order lines with the same SKU** both took the first line's description and discount on the invoice, so the invoice could differ from the order. Each line keeps its own now.

## Tests and checks run

- CoreGuard: the full suite in two halves (955 tests), the 12 golden companies, and the properties P01 to P13 at 200 rounds; P04 and P05 as four runs of 50 rounds with different seeds (P04 passed its 20-minute limit once in a single run beside other suites), 200 in CI.
- Posting, stock and report tests on PostgreSQL: 132 pass. `coreguard-platform-paths` stopped once on a database deadlock while other suites ran beside it; alone, its 9 tests pass. `coreguard-app-login` (7) passes.
- Unit tests: auth, accounting, commerce (199), agent-bridge (197), ledger-core, ai, db, partners, print-design, statement-import. The message list in `coreguard-errors.test.ts` lacked G33 and was completed.
- Browser: `coreguard-department-moves` (2) and `coreguard-bank-recon` with a department step.
- Type checks, lint, production build, and the lab's fresh database with every migration run twice.

## UI checklist

Screens: move form, Journal, reconciliation (workbench and guided), Document Inbox bill. Shared consumers: `DepartmentField`, `FormShell`, `SelectField`, `AmountField`.

- [x] One purpose sentence and one primary action (Move amount)
- [x] No ids or enums; accounts as "6100 · Rent"
- [x] Only applicable controls: nothing about departments shows while they are off
- [x] Empty and "departments are off" states say what to do next
- [x] Registry fields only
- [x] Checked at 1920, 1366×768 and 768×1024 in the browser specs, and by looking at the pictures

Found by looking at the pictures, and fixed:
- The Now and After amounts of the move screen were cut off by the card. The spec now checks that they are inside it.
- On the reconciliation screen the second field squeezed the text beside it; the text has its own line now.
- The preview list of an inbox bill hung over the edge of the card (older fault).

## Not done

- Golden company events for departments (proposed GC-006): they need amounts certified by an accountant.
- The older bank import wizards have no department field; no page opens them any more.
- The till has no department per line.
