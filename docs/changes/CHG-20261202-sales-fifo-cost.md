# CHG-20261202-sales-fifo-cost — cost of sales is the exact cost of the FIFO lots

Status: implemented; CI passed on `de45835` (Production Check and Docker web image). Version: 2.37.3. Committed directly to master (owner decision 2026-12-02).

- Author/agent and date: Claude Code (Opus 5.5), 2026-12-02. Base `8932148`. QA companion change: none.
- Owner instruction (2026-12-02): "yes. fix sales", answering "Fix the same cent rounding in the cost of sales?".
- Before/after with an example: FIFO company, lots 1 × 250.00 and 10 × 260.00, sell 3. Before: cost of sales 770.01 (256.67 × 3) while the lots fell by 770.00. After: 770.00.
- What changed: the sale journal uses the lots' total. The document line and stock movement keep the rounded unit cost.
- Not changed: last-cost and average-cost companies; invoices posted before this version.
- Sales returns restock at the document line's rounded unit cost, in the journal and in the lot alike. Returning the whole example sale therefore restores 770.01 against a cost of 770.00.
- **Correction to CHG-20261202-writeoff-fifo-cost:** purchase returns do not use the rounded unit cost. They credit inventory at the billed price, while the lots leave in FIFO order. If the oldest lot has another cost, ledger and lots differ (GC-001 E24 takes the billed lot, L02). Read in the code, not run; not changed.
- Also read in the code, not run: a sale with two lines of the same product consumes lots for both lines before on-hand changes. With negative stock allowed, if the first line empties the lots, `seedLotsFromOnHand` can create a lot that does not exist. Not changed.

## Checks executed (throwaway `postgres:16-alpine`, Windows 11, `--testTimeout=60000`)

- Red on the old code: the new case in `coreguard-stock-documents-postgres.test.ts` (real `createCommercialDocument`) and the one in `document-posting.test.ts` both got 770.01.
- Green: all of `@bookone/auth` with the database 266/266; `@bookone/accounting` 320/320. The case also checks that ledger inventory minus lot value is unchanged and that the Sentinel has 0 findings. Web `tsc`: no error in source.
- The `createDocument` cases now look only at their own customer's document, because the new case adds another sales invoice.

## CoreGuard impact (required when the diff touches the financial surface)
- Financial surface files touched: `apps/web/src/app/actions/commercial-docs.ts`, `packages/accounting/src/engine/document-posting.ts`.
- Guards/checks that cover this: CG-L01, I01, I02; unchanged. Added: none (inventory GL against stock value is CG-I03, Step 11).
- Golden events, tolerances, waivers: none. CoreGuard version: 2.0.0.

## UI/UX impact

Not applicable: no screen changes.
