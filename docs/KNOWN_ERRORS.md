# BookOne v2 — Known Errors & Fixes

> This file documents recurring errors and their solutions. Update when new issues are discovered.

---

## CoreGuard guard errors (`COREGUARD Gxx:`, SQLSTATE 23514)

**Symptom:** A save fails with one of the messages below; `/ops/logs` has an `error` row with status `COREGUARD Gxx` and the original database message.
**Cause:** A CoreGuard database guard (migrations `062_coreguard_guards.sql`, `063_coreguard_functions.sql`; guide [docs/coreguard/IMPLEMENTATION_GUIDE.md](coreguard/IMPLEMENTATION_GUIDE.md) §6.1) refused the write and rolled back the whole transaction. The guard is right: **fix the app, never the guard** (guide §4.7).
**Fix:** `apps/web/src/lib/coreguard-errors.ts → userMessageForError` shows the user message and logs the original. Find the writer from the logged message and make it atomic, exact and append-only.

| Code | Meaning | User message |
| --- | --- | --- |
| G01 | Entry doesn't balance exactly / has no debit or credit line / has an invalid line (checked at COMMIT) | This entry doesn't balance, so nothing was saved. |
| G02 | Line side not `debit`/`credit`, or amount NaN / ≤ 0 | An amount, date or side in this entry is not valid, so nothing was saved. |
| G03 | Line/entry/account/party of another company, group account or archived account | This entry refers to an account or contact that can't be used here. |
| G04 | Delete, or change to a financial field of a posted row; `reversed_by` set twice; period lock changed other than locked → unlocked; ledger maintenance without authorisation | Posted entries can't be changed. Post a reversal instead. |
| G05 | Entry or stock movement dated in a locked month; ledger write not in READ COMMITTED; close/reopen outside `coreguard.lock_period`/`unlock_period` rules | This month is closed. Reopen it (with a reason) or use an open date. |
| G06 | Invalid ISO date, flag not `0`/`1`, NaN or non-positive amount | An amount, date or side in this entry is not valid, so nothing was saved. |
| G07 | Transaction saved without a journal entry (checked at COMMIT) | This entry could not be saved completely, so nothing was saved. Please try again. |
| G08 | Never refuses: it adds a hash of every posted entry to the company's chain (Step 11, migration 067). A broken chain is finding CG-L13 | (no message) |
| G09 | Lines added to an entry (or an entry to a transaction) outside the DB transaction that created it | This entry could not be saved completely, so nothing was saved. Please try again. |
| G10 | Control-account line (`ar`, `ap`, advances) without a party (from Step 7, migration 065) | Choose the customer, supplier or staff member for this entry. |
| G13 | A cheque moved out of order (deposited before its date, returned before a deposit, changed after it was returned or cancelled), what is written on it changed, or a cheque deleted (migration 074) | This cheque can't change that way. A cheque is deposited on or after its date, returned only after a deposit, and a returned or cancelled cheque stays as it is. |
| G14 | A stock write (sale, receipt, POS, transfer, adjustment, rental, import) at a location while a stocktake is counting there (migration 075) | This location is being counted. Sales, receipts, transfers and adjustments there wait until counting finishes. |
| G15 | A stocktake count or expected quantity changed or deleted, a count entered outside counting or for an old baseline, a stocktake moved out of order or changed after it was closed or cancelled (migration 075) | A stocktake can't change that way. Counts and expected quantities stay as they were entered, and a closed or cancelled stocktake stays as it is. |
| G16 | Tax kept from a supplier payment changed or deleted, a deduction written as already paid, or a month paid to the IRD changed or paid before the tax was kept (migration 077) | Tax kept from a payment stays as it was recorded, and a month paid to the IRD stays paid. To correct a payment, undo it and pay again. |
| G17 | A posted depreciation or disposal changed or deleted, an asset depreciated before its first month or after disposal, more units disposed than it has, or the cost or life of an asset with history changed (migration 078) | An asset's depreciation and disposals stay as they were posted, and its cost and life stay fixed once it has them. Record a correction as a new entry. |
| G18 | An asset placed at a location of another brand, or with another company's brand, location, area or custodian; an asset's history, label code or signed acceptance changed or deleted (migration 079) | An asset's history, label codes and signatures are kept as recorded, and an asset at a location of a brand belongs to that brand. Move it to change where it is. |
| G19 | An asset verification round deleted, changed after it closed or was cancelled, moved out of order (closed before review, review before every asset has a result), its frozen list changed, a result entered outside counting or a decision outside review, a decision that does not fit the result, or closed with a difference undecided or a write-off or move not done (migration 082) | A verification round stays as it was approved or cancelled. Results are entered while it is counted, decisions in review, and it closes when every difference is decided and its write-offs and moves are done. |
| G20 | An input VAT apportionment changed or deleted (other than recording its undo once), a ratio outside 0 to 1, claimed and not claimed VAT that do not add up to the document's VAT or are not the half-up share of the ratio, a year-end adjustment that is not the year's share less what was claimed, or what a posted purchase's VAT is for changed (migration 083) | A VAT claim on a shared or exempt cost stays as it was posted, at the share its ratio gives. Undo the purchase and enter it again to change it. |
| G22 | A loyalty points row changed or deleted, points that move the wrong way for their kind, points for someone who is not the company's customer, points used twice or from another customer, or points expired before their date (migration 085) | Loyalty points stay as they were recorded. Points are used once, only from the customer's own points, and expire on or after their date. Correct them with an adjustment. |
| G24 | An AI message or step changed, a finished AI run changed or deleted, AI usage lowered, a role given a model not approved for it (or a model in use losing its role or retired), or a provider key stored other than encrypted (migration 087); an AI reconciliation suggestion written outside a running reconcile run, confirmed without a person or in the same step that wrote it, or an entry added from it before a person confirms it (migration 088); AI credits given, charged or used other than as the ledger allows, changed or deleted (migration 098) | The AI's record stays as it happened: messages and steps are kept as written, a finished run as it finished, and each AI role uses only models approved for it. The AI only suggests: a person confirms each of its suggestions. AI credits are a ledger: added, used oldest first and expired, never rewritten. |
| G26 | A posting (transaction, journal entry, stock movement, settlement or document) into a company that is read-only or suspended; a company status other than active, read_only, suspended or archived; read-only or suspended without a reason; the access history changed or deleted (migration 090); a BookOne price changed, deleted or backdated, a wholesale or monthly AI pack price; a subscription with an unknown status, a trial without an end or a second trial, a non-full or complimentary status without a reason, reseller billing before P3, a subscription for an extra company, a subscription or add-on deleted, an add-on changed or ended twice, the subscription history changed (migration 096); a BookOne invoice unlike its sales invoice in the billing company, changed, deleted, voided after payment or for a complimentary subscription, lines that do not add up; a payment to BookOne without its allocated receipt, more than is due, changed or deleted; a refund over what was paid; the dunning history changed (migration 097) | This company is read-only or suspended, so nothing can be posted in it. Pay BookOne's open invoice or contact BookOne support to make it active again. |
| G29 | A tax invoice number that is not `YYMMM_CODE_SERIAL` for the month of the invoice, or a number or date changed after it was given (migration 110) | A tax invoice keeps the number and the date it was issued with. To correct it, credit it and post a new one. |
| G30 | A product exempt from VAT on a document with a tax invoice number (migration 111) | A tax invoice can list only goods and services that carry VAT. Take the exempt items off and sell them on a separate commercial invoice. |
| G25 | A channel of a brand at another brand's location (or a location changing brand under it), a channel's brand set after its first posted order, a website not on a BookOne website channel of its brand, a website's brand or channel changed, a closed website reopened, a website or address deleted, an address of another company's website or with its host changed, a removed address made live again, or an order's price quote changed (migration 089) | A website stays on its brand, its channel and its addresses, and an order keeps the price quote it was placed at. A channel of a brand sells from that brand's locations; choose its brand before its first order. |
| G12 | A change or delete of an expert review record (decision, citation, owner resolution, CA answer, key sign-off) (migration 073) | Expert review records are permanent. Add a new decision instead. |
| G11 | Allocation where payer ≠ debtor without a flagged third-party payment (from Step 8, migration 066) | This payment is from a different party than the invoice. Record it as a third-party payment with a reason and reference. |
| other / `cg_*` unique index | Unknown `COREGUARD` code, or a CoreGuard unique index (`cg_one_live_entry_per_tx`, `cg_period_locks_active_uidx`, …) | Nothing was saved because the books would have become inconsistent. The error has been logged. |

---

## Error: Named bank dates rolled over (BUG-0012 remainder / F-010)

**Symptom:** `parseStatementDate('30 Feb 2026')` returned `2026-03-02`. ISO/slash impossible dates were already rejected.  
**Cause:** Named-month text fell through to `Date.parse`, which overflows to the next month.  
**Fix:** Parse day/month-name/year components and require a real calendar date. Do not use Date.parse.

---

## Error: Sales credit increased reported income (BUG-0016)

**Symptom:** Invoice 600 + credit 100 posted net revenue 500 in the ledger; Reports income showed 700.  
**Cause:** `getReports` summed normal-side-positive revenue balances, so debit-normal Sales Returns 4100 added to sales.  
**Fix:** Statement balances use credit−debit for revenue (and liability/equity) and debit−credit for assets/expenses. Journals unchanged.

---

## Error: Receipt download signed a foreign tenant key (BUG-0013)

**Symptom:** `getReceiptDownloadUrl` forwarded Tenant B's storage key while the actor was Tenant A.  
**Cause:** The action required a session then signed the caller-supplied key with no prefix/ownership check.  
**Fix:** Sign only `tenants/{currentTenantId}/receipts/{userId}/{file}`. Product/style/rental object URLs use the same tenant prefix check.

---

## Error: Tenant helper saw no own rows under NOBYPASSRLS (BUG-0014)

**Symptom:** `withTenantContext` returned 0 own account rows for a restricted role; a direct transaction on the same role saw 3.  
**Cause:** `set_config(..., true)` is transaction-local and ran as its own autocommit query; the callback used a different pooled connection.  
**Fix:** Reserve one connection, set session `app.current_tenant_id`, run `db()`/`pgClient()` from AsyncLocalStorage on that connection, clear the GUC, then release. Do not grant BYPASSRLS.

---

## Error: Invoice accepted another company’s SKU (BUG-0018)

**Symptom:** C-115/215 posted an invoice using a foreign-tenant product UUID; the line stored that id.  
**Cause:** Missing product lookup fell through as a service line and still saved `productId`.  
**Fix:** Require every non-null product id to be a live product of the current tenant. Missing product errors instead of becoming a service. Trigger 041 blocks the same on insert/update.

---

## Error: Failed posting left a transaction and empty journal (BUG-0019)

**Symptom:** C-116/216 journal-line insert failed; a transaction and empty journal remained. Locked-period finance (RT-018/118) still created a party audit.  
**Cause:** `withTenantContext` pins a connection without BEGIN; inserts autocommitted. `ensureParty` ran before the period check.  
**Fix:** Preflight locked periods. Wrap document/party/journal/stock/cost/audit in one `db().transaction` on the reserved connection.

---

## Error: Viewer approved and posted a purchase bill (BUG-0020)

**Symptom:** RT-020/120 Viewer posted an existing pending bill. Create already denied.  
**Cause:** `approvePurchaseDocument` / `rejectPurchaseDocument` did not assert purchase write, Viewer hard-deny, or dimension scope.  
**Fix:** Same permission/read-only/module/dimension rules as create, before any GL or status change. Owner approval unchanged.

---

## Error: Empty module screens after reserved tenant connection (v2.2.3)

**Symptom:** After Portainer pull of v2.2.3, login showed Accounting/Sales/Purchase groups with no child screens. Web log: `TypeError: Cannot read properties of undefined (reading 'parsers')` on `app/page.js`. Init-db `42701`/`42P07` “already exists, skipping” is expected and not this bug.  
**Cause:** `postgres.js` `reserve()` does not copy pool `options`. `drizzle(reserved)` reads `client.options.parsers`. `loadAccessForUser` swallowed that and returned null, so every nav item was `none`.  
**Fix:** `adaptReservedForDrizzle` copies pool `options` and implements `begin`/`savepoint` on the reserved client before Drizzle constructs.

---

## Error: Concurrent reverse posted twice (BUG-0015)

**Symptom:** Two overlapping `reverseTransactionById` calls both succeeded; cash/income went to −123.45.  
**Cause:** Eligibility was read outside the write transaction; both saw an unreversed original.  
**Fix:** `SELECT … FOR UPDATE` plus writes in one tenant transaction; unique index `transactions_one_reversal_per_original_uidx`.

---

## Error: Viewer could allocate a payment at the exported action (BUG-0010)

**Symptom:** QA B-007 called `allocateDocumentPayment` as Viewer and the invoice paid amount, payment journal, allocation, and audit row persisted. Wrapper `receiveCustomerPayments` already denied the same actor (B-012).  
**Cause:** Write permission lived only on the receive/pay wrappers. The exported allocation function checked period lock, tenant, and balance, then posted.  
**Fix:** `allocateDocumentPayment` asserts `sales.payments.write` for AR documents and `purchase.payments.write` for AP documents, plus dimension scope and posted-state, before any insert.

---

## Error: Revenue account accepted as payment tender (BUG-0011)

**Symptom:** QA B-011 paid an invoice with account `4000`; balanceDue changed and a payment journal posted.  
**Cause:** Allocation resolved any tenant account by code, including revenue.  
**Fix:** Tender must be tenant-owned, active, non-void, type asset, and a liquid code (`1000` / `11xx` / `12xx`). Custom cashbook banks stay eligible. Invalid accounts throw before the financial transaction.

---

## Error: Bank date parser accepted impossible dates (BUG-0012)

**Symptom:** QA F-004: `parseStatementDate('2026-02-30')` returned that ISO with confidence 1.  
**Cause:** `YYYY-MM-DD` matched a regex and was returned as-is, so JavaScript date rollover never ran.  
**Fix:** Parsed year/month/day must exist on the real calendar (including leap years) for ISO and slash formats. Invalid values return `{ iso: '', confidence: 0 }`; statement preview/commit already skip empty dates.

---

## Error: Docker web image published while quality was red (BUG-0008)

**Symptom:** Production Check Tests green, Lint/typecheck/build red, GHCR `bookone-web:latest` still updated. Manual **Run workflow** skipped the wait job.  
**Cause:** `docker-web.yml` waited only for the Tests job, used `if: always()` on Build & push, and skipped the wait on `workflow_dispatch`.  
**Fix:** `build-and-push` `needs: [quality]`. Job `quality` runs unmasked `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` with no job `if`. Publisher has no `always()` / `failure()`. Failed, cancelled, skipped, missing, or timed-out quality blocks publish. Isolated test: `packages/auth/test/release-gate-workflow.test.ts`.

---

## Error: `minio/minio` cannot be pulled

**Symptom:** Portainer stack pull hangs or fails on MinIO; Docker Hub says the repository does not exist.  
**Cause:** Docker Hub removed `minio/minio` (2026). `pull_policy: never` only works if that image is already on the VPS.  
**Fix:** Staging/prod compose uses `chainguard/minio:latest` with `pull_policy: missing`. Same `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` and `S3_ENDPOINT=http://minio:9000`.

---

## Error: Database Connection Refused

**Symptom:** `Error: connect ECONNREFUSED 127.0.0.1:5432`  
**Cause:** PostgreSQL container not running, or `DATABASE_URL` pointing to wrong host  
**Fix:**
```bash
docker compose up -d postgres
# Check DATABASE_URL in .env matches docker compose service name
# Inside Docker: postgres://user:pass@postgres:5432/bookone
# Local dev:    postgres://user:pass@localhost:5432/bookone
```

---

## Error: RLS Policy Not Applied

**Symptom:** Cross-tenant data leakage, or empty results when data exists  
**Cause:** `app.current_tenant_id` not set before query, or RLS policy not created for new table  
**Fix:**
```sql
-- Check if RLS is enabled
SELECT tablename, rowsecurity FROM pg_tables WHERE tablename = 'transactions';

-- Enable RLS on table
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- Create policy
CREATE POLICY tenant_isolation ON transactions
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);
```

---

## Error: Journal Entry Not Balanced

**Symptom:** `JournalBalanceError: Debits=1000, Credits=950`  
**Cause:** Bug in `generateJournalEntry()` — a case is missing a line or has wrong amounts  
**Fix:** Check the case in `packages/accounting/src/journal-engine.ts` for the transaction type that caused it. Verify each `case` has exactly matching debit/credit pairs.

---

## Error: Migration Failed — Relation Already Exists

**Symptom:** `error: relation "transactions" already exists` during migration  
**Cause:** Running a migration that was already applied, or migration numbering conflict  
**Fix:**
```bash
# Check which migrations have been applied
pnpm db:status

# If migration was already applied, skip it
# If conflict, create a new migration with a later timestamp
```

---

## Error: Cloudflare Tunnel 502 Bad Gateway

**Symptom:** `bookone.clossyan.com` returns 502  
**Cause:** Next.js container not running, Traefik routing issue, or cloudflared misconfiguration  
**Fix:**
```bash
ssh user@vps
docker compose -f docker/docker-compose.prod.yml ps    # Check container status
docker compose -f docker/docker-compose.prod.yml logs web --tail=50  # Check app logs
docker compose restart cloudflared    # Restart tunnel
```

---

## Error: Portainer pull denied for `ghcr.io/dinu-sri/bookone-web`

**Symptom:** Stack update fails with `pull access denied` / 401 for `ghcr.io/dinu-sri/bookone-web:latest`.  
**Cause:** GHCR packages default to private until visibility is Public or Portainer has a `read:packages` credential. Updating before **Docker web image** is green also fails because the tag does not exist yet.  
**Fix:** Wait for the Action to finish. Then either set the `bookone-web` package Public (GitHub → Packages → settings) or add a Portainer registry `ghcr.io` with a PAT (`read:packages`). Do not add `build:` back onto `web`.

---

## Error: Portainer web build fails at `pnpm install --frozen-lockfile --ignore-scripts`

**Symptom:** Stack update fails with `process "/bin/sh -c pnpm install --frozen-lockfile --ignore-scripts" did not complete successfully: exit code: 1`  
**Cause (historical):** Portainer used to compile `Dockerfile.web` on the VPS. Production Check going green did not publish an image. Alpine frozen-lockfile failed after Wave 1b.  
**Fix:** Web is now `ghcr.io/dinu-sri/bookone-web:latest` with no compose `build:`. If this error returns, compose still has a `build:` block — remove it. The image is built in GitHub Actions, not on the VPS.

---

## Error: Portainer Stack Won't Deploy

**Symptom:** Stack deploy fails with "unable to pull image" or similar  
**Cause:** Docker Hub rate limit, network issue, or compose file syntax error  
**Fix:**
```bash
ssh user@vps
cd /opt/bookone
docker compose -f docker/docker-compose.prod.yml config   # Validate compose file
docker compose pull                                      # Pull images manually
docker compose up -d                                     # Start manually (bypass Portainer)
```

---

*Last updated: 2026-10-12 | Add new errors as they're discovered*
