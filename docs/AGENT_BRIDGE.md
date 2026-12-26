# AgentBridge v1 (AB-06 repair on AB-05)

Unpaid domestic local-currency supplier **service/expense** invoices: connect an authorized Codex or Claude client (or use the browser), store the original, submit facts without BookOne OCR, resolve questions, review BookOne’s calculated effects, approve in the trusted human UI, and receive one durable posted bill.

Feature flags default **off**. Draft-only and posting-disable default **on**. Keep posting disabled until independent QA accepts this candidate and the owner deploys. Existing purchase screens stay usable when AgentBridge is off.

Protocol schema `ab-06.1`. Policy `ab-01.purchase-bill.unpaid-service.v1`. Product version **2.17.0**. Public developer guide: `/docs/developers/agentbridge`.

## Supported in this build

- Document Inbox at `/purchase/inbox` (hidden until the company flag is on and the job has `purchase.inbox.read`).
- Company → AgentBridge at `/company/agent-bridge` (Company nav, reachable when Document Inbox is off). Company flags, readiness, connected clients, and exactly two copyable prompts (Codex and Claude) live here. Settings use `company.purchase_settings`. `/purchase/inbox/connections` redirects here. Purchase Settings keeps a secondary link. New connections start with `read`, `upload`, `draft`. Post is explicit. Agents cannot mint human approval. Catalog mapping uses separate job keys `agent_bridge.commerce_read` / `agent_bridge.commerce_propose` and an explicit **Allow catalog mapping** checkbox on the connection. Existing purchase tokens stay purchase-only. Mapping apply stays in Company → Commerce Integrations. Copying a prompt does not create a connection. A consent-only row is **Permission granted**, not an authenticated client. Token issuance without an MCP request is **Token issued** / never used. **Active** is only after an authenticated MCP request.
- Shared service in `@bookone/agent-bridge` used by the UI, `/api/agent-bridge/v1/*`, and `/api/agent-bridge/mcp`.
- Posting goes through `createCommercialDocumentWithUser` (the existing unpaid purchase bill path). One bill per approved proposal.
- Agent-first facts: a valid upload without server OCR becomes `awaiting_facts`, not a dead-end failure. `submit_extracted_facts` binds document id, content hash and expected revision. Facts can be edited on draft/validated/awaiting_approval; a new proposal replaces the current one and revokes prior approval. Category label is taken from the selected authorized mapping. Amounts use exact decimals (never Number-invalid→0).
- Two original-file transfer paths:
  1. Bounded `contentBase64` on `submit_document` / `finalize_upload_session`.
  2. `create_upload_session` returns an authenticated BookOne review URL when the chat client cannot forward bytes. The Inbox form finalizes that session (`uploadSession`). Chat attachments are **not** sent to MCP automatically. Same-key uploads claim the tenant-scoped key before writing.
- Batch manifest: one item per file, per-item status, no implicit batch approval.
- Lookups: approved suppliers, expense accounts, own proposals. Ambiguous matches become issues; new suppliers/accounts are not created.
- Strict MCP/API schemas (`additionalProperties: false`). MCP protocol negotiate `2025-06-18`, `2025-03-26` and `2024-11-05`. A requested supported version is echoed; an unknown version returns the latest supported (`2025-06-18`). Malformed `protocolVersion` is Invalid params. Subsequent Streamable HTTP requests may send `MCP-Protocol-Version`; a missing header is treated as `2025-03-26`; an unsupported header is HTTP 400. JSON-RPC notifications return HTTP 202 with no body. Capabilities advertise tools only.
- OAuth discovery is public (no session 307). `/.well-known/oauth-protected-resource`, path-appended `/.well-known/oauth-protected-resource/api/agent-bridge/mcp`, `/.well-known/oauth-authorization-server`, `/.well-known/jwks.json`. MCP unauthenticated initialize returns 401 with `WWW-Authenticate` `resource_metadata`. Authorization code + PKCE S256 + refresh_token for public clients `bookone-codex` and `bookone-claude`. Consent always grants `read upload draft` (never post). Tenant is encoded in the authorization code; a tenant hint is a fallback only for unbound legacy codes. Authorization responses include RFC 9207 `iss`. Issuer `/authorize` aliases `/api/agent-bridge/oauth/authorize`. Loopback callbacks allow `/callback` and `/callback/<id>` on 127.0.0.1/localhost. Authorize reads `redirect_uri` from the Fetch Request URL so Next.js NextURL cannot rewrite a nested `127.0.0.1` callback to `localhost`. Token exchange matches the stored `redirect_uri` exactly (`127.0.0.1` is not `localhost`). Codes are redeemed atomically: binding mismatches do not burn the code; PKCE/expiry failures do; mint-not-ready leaves the code unused. Each authorize/token attempt records a non-secret request id and an internal reason enum (missing tenant binding, row missing/RLS-hidden, used code, client mismatch, redirect mismatch, expiry, PKCE mismatch) with boolean comparisons. Public token errors stay generic `invalid_grant`. The BookOne consent page is branded; Cancel is `access_denied` only for a validated redirect. The local “Authentication complete” page after Allow is served by Codex on loopback, not by BookOne. This diagnostic path does not claim a live Codex login.
- Effective scopes are token scopes INTERSECT current grants for the token subject. Human approval stays session-only.
- Additive migration `046_agent_bridge_facts.sql` (last error/intake mode, upload sessions, batches, facts keys, oauth codes, connection scopes/last used). Additive `047_agent_bridge_oauth_lifecycle.sql` adds `token_issued_at` so consent is not labelled authenticated. Additive `048_agent_bridge_oauth_redeem_diag.sql` stores a sanitized last-redemption diagnostic on the connection.
- AB-02/AB-03/AB-04 gates retained: fail-closed approval, unique claim, token∩live grants, lost-response reconcile, blob storage-pointer remap, explicit `agent_bridge.approve` / `agent_bridge.post` keys.

## Company screen and print designs (v2.26.0)

- Company → AgentBridge follows the calm-screen rule book: a status line, three plain switches (Allow AI assistants / Supplier bills: drafts only / Never post supplier bills from AgentBridge, same field names), compact Copy cards with the prompt folded behind "Show prompt", Connected assistants with **Change abilities** (Website product mapping, Print designs) and **Revoke access** in a confirm dialog, and Technical details folded.
- New optional ability **Print designs** (`design_read`, `design_write`; job keys `agent_bridge.design_read` / `agent_bridge.design_write`). Tools and rules: [PRINT_DESIGNS.md](PRINT_DESIGNS.md). No delete/approve/use tool.
- Optional abilities (product mapping, print designs, the cheque register and stocktakes) stop when the company switch is off.

## Withholding tax register (v2.52.0)

Read only, with the base `read` capability: `list_withholding` (optional `month` YYYY-MM) returns per month the tax kept, paid to the IRD and still to pay (`*Minor`, cents; due the 15th of the next month) and each deduction (certificate, supplier, bill, rate, tax kept, status). No tool keeps tax, changes a supplier's rate or pays the IRD (docs/WITHHOLDING_TAX_DESIGN.md section 8). Wired by `webWithholdingPort()` in `apps/web/src/lib/withholding-db.ts`.

Read only, with the base `read` capability: `list_assets` (optional `status` active, disposed or all) returns the fixed asset register: tag, name, category, acquired date, units, cost, accumulated depreciation and book value (`*Minor`, cents), status, the last month depreciated, and brand, location, area and custodian (v2.56.2). No tool adds, moves, assigns, depreciates or disposes of assets (docs/ASSETS_MODULE_DESIGN.md). Wired by `webAssetPort()` in `apps/web/src/lib/assets-db.ts`.

Read only, with the base `read` capability (v2.106.0): `list_deferred_revenue` (optional `status`) and `list_foreign_currency` (optional `month` YYYY-MM). No tool releases revenue, saves a rate, takes a payment or values a month. Wired by `webAccountsPort()` in `apps/web/src/lib/accounts-assistant.ts`.

## Cheque register (v2.48.0)

- New optional ability **Cheque register** (`cheque_read`, `cheque_write`; job keys `agent_bridge.cheque_read` / `agent_bridge.cheque_write`, granted to Owner/Admin). Turned on per connection under **Change abilities**; `cheque_write` implies `cheque_read`.
- Tools: `list_cheques` (filter `status` = pending/deposited/dishonoured/cancelled/due, `dueWithinDays`), `get_cheque_summary`, `record_received_cheque` (writes a **pending** cheque, no journal; money in `amountMinor` cents; strict schema, no status field). The web port is `webChequePort()` in `apps/web/src/lib/cheques.ts`; it runs `recordChequeFor` with the assistant name in `recorded_by_agent`.
- No deposit, dishonour, cancel or debit-note tool: those post and stay with a person on `/sales/cheques`. Design: [CHEQUE_MANAGEMENT_DESIGN.md](CHEQUE_MANAGEMENT_DESIGN.md). Tests: `packages/agent-bridge/test/cheque-tools.test.ts`.

## Stocktakes (v2.60.0): read tools

- New optional ability **Stocktakes** (`stocktake_read`; job key `agent_bridge.stocktake_read`, Owner/Admin). It is turned on per connection under **Change abilities**. The live grant needs `inventory.stocktakes.write` as well, so a count-only person's assistant never sees expected quantities (blind count).
- Tools:
  - `list_stocktakes`: `state` filter, including `open` and `scheduled` (scheduled counts with their next date and due status).
  - `get_stocktake_summary`: one count at a glance, with the documents it posted or undid.
  - `list_stocktake_exceptions`: differences, lines not counted, zero counts and lines left out.
  - `stocktakeId` is the UUID from `list_stocktakes`. The web port is `webStocktakePort()` in `apps/web/src/lib/stocktake-assistant.ts`; every query is scoped to the caller's company.
- There is no tool to start, count, approve, post, undo or cancel: a person does that on **Inventory → Stocktakes**. A count hold (guard G14) also refuses an assistant's stock writes at a held location, like any other writer. Design: [STOCKTAKE_DESIGN.md](STOCKTAKE_DESIGN.md) section 14. Tests: `packages/agent-bridge/test/stocktake-tools.test.ts`, plus the port in `packages/auth/test/stocktake-posting-postgres.test.ts`.

## Out of this build

Stock receipts, mixed stock-service, paid/part-paid invoices, foreign currency, payment execution, arbitrary journals, posted rewrites, folder watchers, autonomous posting, creating suppliers/accounts, minting human approval from an agent.

## User path without OCR

1. Upload a PDF/image in Inbox or through MCP `submit_document`.
2. Status becomes **awaiting facts**. The original stays stored. A safe reason is shown when OCR is off.
3. Enter facts in the Inbox form, or have the connected agent call `submit_extracted_facts` against the stored hash and revision.
4. BookOne calculates preview (example VAT-registered: net 1000 + VAT 180 = gross 1180; Dr6800=1000, Dr2300=180, Cr2100=1180).
5. A trusted human with `agent_bridge.approve` approves the exact revision in BookOne.
6. Commit with `agent_bridge.post` posts one bill. Same idempotency key returns the original receipt.

Failed documents can resume through the same facts form. Download the original from `/purchase/inbox/[id]/file`.

## Owner configuration

1. Apply migrations through startup `db:init` (`044`, `045`, `046`, `047`, `048`). Additive; do not drop prior AgentBridge tables.
2. On **Company → AgentBridge**, enable Document Inbox only on the intended synthetic company. Leave draft-only and posting-disable on until independent QA says otherwise. Do not enable posting on the existing live company in this candidate. Copy the Codex or Claude connection prompt from that page.
3. Grant `purchase.inbox.*`, `agent_bridge.approve`, and `agent_bridge.post` on Jobs if the tenant was seeded before catalog v2. `allows(key, 'write')` matches those exact catalog action keys (and a persisted `*.write` alias). Viewer stays read-only. Purchase module ceiling still applies.
4. Set `AGENT_BRIDGE_PUBLIC_URL` (or `AUTH_URL`) to the public HTTPS origin so review URLs and OAuth metadata are absolute.
5. MCP signing: `AGENT_BRIDGE_TOKEN_SECRET` or `AUTH_SECRET` is required (no development fallback).
6. Production access tokens: the usual Portainer Re-pull is enough. Compose mounts a named volume at `/var/lib/bookone/secrets`. BookOne generates a PKCS8 RSA key once into `AGENT_BRIDGE_OAUTH_SIGNING_PEM_FILE` (default `/var/lib/bookone/secrets/agent_bridge_oauth_signing.pem`) and serves JWKS at `/api/agent-bridge/oauth/jwks` and `/.well-known/jwks.json`. Issuer defaults to `AGENT_BRIDGE_OAUTH_ISSUER` or `AGENT_BRIDGE_PUBLIC_URL` / `AUTH_URL`. FILE still wins; a missing FILE path does not fall back to the env PEM body. BookOne-as-AS will **not** mint HMAC access tokens when `NODE_ENV=production` unless `AGENT_BRIDGE_ALLOW_HMAC=1` is an explicit labelled fixture. Do not enable HMAC on staging as a substitute for RS256. Token exchange reads tenant from the authorization code; `tenant_id` / `AGENT_BRIDGE_OAUTH_TENANT_HINT` remain optional fallbacks. Pre-registered clients only. See `docs/AGENT_BRIDGE_SIGNING_STAGING.md`.
7. Optional live OCR: `AGENT_BRIDGE_OCR_ENDPOINT`, `AGENT_BRIDGE_OCR_KEY`, and `AGENT_BRIDGE_OCR_LIVE=1`. Without opt-in, production `extractorFor()` skips OCR and the document waits for facts. Fixture extractors stay test-only.
8. After restore, MCP connections, upload sessions and oauth codes stay out of the archive. Reauthorize clients. Restored inbox flags stay draft-only and posting-stopped; restored approvals are revoked. DB-backed AgentBridge blobs are counted as stored in company data, not as missing S3.

## Environment variables

| Name | Purpose |
|------|---------|
| `AGENT_BRIDGE_PUBLIC_URL` | Public origin for review URLs, OAuth metadata, MCP 401 challenges |
| `AUTH_URL` | Fallback public origin |
| `AGENT_BRIDGE_TOKEN_SECRET` / `AUTH_SECRET` | HMAC fixture signing (tests / labelled non-production) |
| `AGENT_BRIDGE_OAUTH_ISSUER` | Production RS256 issuer (this host origin) |
| `AGENT_BRIDGE_OAUTH_AUDIENCE` | JWT audience override (default `bookone.agent-bridge`) |
| `AGENT_BRIDGE_OAUTH_JWKS_URL` | JWKS URL override (default `{issuer}/api/agent-bridge/oauth/jwks`) |
| `AGENT_BRIDGE_OAUTH_JWKS_JSON` | Optional BookOne-hosted JWKS body (otherwise derived from the signing PEM) |
| `AGENT_BRIDGE_OAUTH_SIGNING_PEM_FILE` | Absolute path to a PKCS8 RSA private key. BookOne generates a key there once when the file is missing. When set, a missing file does not fall back to the env PEM body |
| `AGENT_BRIDGE_OAUTH_SIGNING_PEM` | Optional PEM body if no `_FILE` path is set. Do not store this in Git |
| `AGENT_BRIDGE_OAUTH_KID` | JWKS key id (default `bookone-agent-bridge`) |
| `AGENT_BRIDGE_OAUTH_TENANT_HINT` | Optional tenant fallback only when a legacy code is not tenant-bound. Bound codes win. |
| `AGENT_BRIDGE_ALLOW_HMAC` | Labelled production HMAC fixtures (`1`). Off by default in production. Not a live-client pass |
| `AGENT_BRIDGE_OCR_ENDPOINT` / `AGENT_BRIDGE_OCR_KEY` / `AGENT_BRIDGE_OCR_LIVE` | Optional server OCR |
| `AGENT_BRIDGE_STORE` | `memory` only for isolated tests |

## Client setup

- Codex CLI / ChatGPT desktop / IDE: [AGENT_BRIDGE_CODEX.md](AGENT_BRIDGE_CODEX.md)
- Claude web / Desktop custom connector: [AGENT_BRIDGE_CLAUDE.md](AGENT_BRIDGE_CLAUDE.md)

Public client IDs: `bookone-codex`, `bookone-claude`. Default scopes `read upload draft`. Loopback callbacks `http://127.0.0.1/callback` and `http://localhost/callback` (any port, optional `/callback/<id>` path used by Codex CLI). Claude hosted callback `https://claude.ai/api/mcp/auth_callback`. Dynamic client registration is not implemented; pass the pre-registered client id.

## BLOCKED until the owner configures them

| Item | Why |
|------|-----|
| Live Codex surface | Needs a real Codex/ChatGPT account, public HTTPS MCP, OAuth issuer or labelled HMAC, Inbox enabled on a **fresh synthetic** company |
| Live Claude surface | Same, plus Anthropic cloud must reach the host on HTTPS port 443 |
| Production RS256 tokens | Usual Portainer Re-pull. Internal generate-once PEM on the `agent_bridge_signing` volume, or an existing FILE/env PEM. HMAC minting is 503 in production without `AGENT_BRIDGE_ALLOW_HMAC=1` |
| Live OCR/provider smoke | Adapter is implemented; remote smoke needs authorized endpoint/key and `AGENT_BRIDGE_OCR_LIVE=1` |
| Staging financial posting | Existing company Inbox OFF, draft-only ON, posting-stop ON until independent QA |
| Recovery LAST | Encrypted export/restore into an empty target after functional outcomes |
| Portainer webhook | `PORTAINER_WEBHOOK_URL` secret is empty |
| Branch protection | See `docs/AGENT_BRIDGE_BRANCH_PROTECTION.md`. YAML is not proof that GitHub rules are on |

## Rollback

Revert the product commit. Additive `046`/`047` columns remain; unused flags are harmless. Do not rewrite posted bills. Code rollback is not a data restore.

## CoreGuard

Scoped AgentBridge suites run as the **AgentBridge CoreGuard** job, including AB-06 independent acceptance (`ab06-independent`, `ab05-acceptance`, `schemas`, `oauth-pkce`). The existing **Lint typecheck build test** quality job stays unconditional and remains a publication ancestor. `build-and-push` needs `[quality, coreguard]`. Playwright is not part of turbo `pnpm test`. Live Codex/Claude, live OCR, production IdP, external MCP client and GitHub protection remain blocked registry entries.

Independent remaining-only QA: `docs/qa/CODING-AGENTBRIDGE-06-QA.md`.
