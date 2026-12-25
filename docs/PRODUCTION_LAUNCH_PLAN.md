# Production launch plan (`bookone.lk`)

Written 2026-12-23 at v2.88.0, from a review of the stack files and the storefront code. Nothing here is built yet.
Goal: BookOne in production, as secure as is practical, with customer shops unable to reach or slow the books.

**Order: BookOne first, without shops. Shops open later, on their own server.** Shops are the only part strangers use
without signing in, so the launch does not wait for them or carry their risk.

## 1. Target

| Address | What | Runs on |
|---|---|---|
| `bookone.lk`, `www.bookone.lk` | Main website | Cloudflare Pages, own GitHub repository |
| `app.bookone.lk` | BookOne | Production VPS, through a Cloudflare Tunnel |
| `docs.bookone.lk` | Help pages | Production VPS, same tunnel |
| `mail.bookone.lk` | Sending domain for system email | Resend (DNS records only) |
| `{shop}.<shop domain>` | Customer shops (phase L5) | Shop VPS, own tunnel |
| `shop-api.bookone.lk` | The shops' only way into BookOne (phase L5) | Production VPS, locked by Cloudflare Access |
| `demo.bookone.lk` | Demo copies for visitors (after L3) | Staging VPS, own stack |
| `*.clossyan.com` | Testing | Staging VPS (the present one) |

```
Shopper → Cloudflare → Shop VPS (shop app only; no database, no files, no customer books)
                          │  one address, one API, two locks (Access token + service key)
                          ▼
User    → Cloudflare → Production VPS: Traefik → BookOne → PostgreSQL
```

## 2. Decisions

| # | Decision | Recommendation | Status |
|---|---|---|---|
| L-D1 | Domain for customer shops | A **new, separate domain**, bought before the first production shop (section 3). Changes D1 of `TAX_ECOMMERCE_WEBSITES_DESIGN.md` | **Confirmed 2026-12-23:** a separate `.com`; the owner finds the name |
| L-D2 | Where shops run | Their **own small VPS**, bought when L5 starts, not before | **Confirmed 2026-12-23:** the owner finds the second server |
| L-D3 | File storage | Cloudflare R2 instead of MinIO on the VPS: files survive the loss of the server. The app already takes any S3 address; uploads, images and company backups are tested against R2 in L3 | **Confirmed 2026-12-23:** R2, set up together |
| L-D4 | Existing companies on `bookone.clossyan.com` | Production starts empty. Real companies move with Company → Backup and restore, one at a time, checked by trial balance | **Confirmed 2026-12-23:** no real company to move; production starts empty |
| L-D5 | Mailboxes such as `hello@bookone.lk` | Cloudflare Email Routing to begin with (receives and forwards); a paid mailbox when replies must come from the address | **Confirmed 2026-12-23:** set up during L2 |
| L-D6 | Which server runs production | A server that runs nothing else: another project's break-in or memory use must not reach the books | **Decided 2026-12-23 by the owner, against the advice:** the present shared server; the owner moves the other projects away step by step. Until then: watch memory, keep Portainer private, and treat the move as open work before outside customers join |

## 3. Shop domain: subdomain or new domain?

| Choice | Works? | Problem |
|---|---|---|
| `{shop}.bookone.lk` (present design) | Yes | Browsers treat shops and BookOne as the same site, so one browser protection against forged requests does not apply between them. A shop reported for fraud can hurt the name of `bookone.lk` and its email |
| `{shop}.shops.bookone.lk` | Yes, with a paid certificate (Cloudflare's free one covers one level) | The same problems: it is still `bookone.lk` |
| `{shop}.<new domain>` | Yes, free certificate | One more domain a year. **Recommended** |

No code change is needed for the address itself: `STOREFRONT_BASE_DOMAIN` sets it. A shop's address is saved when it is made,
so the choice belongs before the first production shop. A customer's own domain (release R3) works with any of the three.

## 4. Shops: how they run

- **No new GitHub repository.** `apps/storefront` stays in this repository, because it must change together with the API it
  calls. CI already builds it as its own image, `bookone-storefront`, holding only the shop app.
- The shop VPS gets a small stack file, `docker/docker-compose.shops.yml`: the shop app and a Cloudflare Tunnel. No Traefik,
  database, file storage or open port. Portainer pulls the image, as today.
- The shop app reaches BookOne only at `shop-api.bookone.lk`, which accepts only `/api/storefront/`, only with a Cloudflare
  Access service token, and then only with `STOREFRONT_SERVICE_KEY`.

### One shop must not harm another

All shops share one shop app. That is normal for hosted shops, and it sets what can be promised.

| Risk | Today | Added by this plan |
|---|---|---|
| One company sees another's products or orders | The address decides the company on every call; the database then allows only that company's rows. Row-level security is effective only with the `bookone_app` login | The limited logins (L2); a test that shop A's session, cache and order numbers never answer for shop B |
| A company's stolen password | Reaches that company only | Two-factor for its users |
| A company puts harmful code in its shop | Not possible: BookOne's templates only, no company HTML or scripts | — |
| One shop's traffic slows other shops | **Partly open.** API limits exist per shop and per shopper, but page rendering is shared: half a CPU and 384 MB for all shops | Per-shop and per-visitor page limits in the shop app; Cloudflare rate limits and bot rules; two or more copies of the app; a very busy shop can get its own copy |
| Shop traffic slows BookOne | **Partly open.** Live stock, quotes, checkout and first image loads reach BookOne | Own VPS; a total cap on shop calls, so shops get "busy" before the books slow down; images cached at Cloudflare |
| The shop app itself is broken into | **All shops' pages are exposed**, since they share it. The books' database is not reachable with its key, which can only read catalogues, place orders and look up an order by number and phone | Own server and domain; read-only container without extra rights; key change procedure; alerts on unusual orders; web orders already wait for staff confirmation by default |

No design makes a break-in impossible. This one limits what it can reach.

## 5. Work, in phases

### L1 — Make the production stack safe (repository; Claude)

**Built in v2.89.0** (`docs/changes/CHG-20261223-production-stack.md`). How to use it: `docs/PRODUCTION_SETUP.md`.

| # | Work | Done when |
|---|---|---|
| 1 | Remove host ports 80 and 443; only the tunnel brings traffic in. Published Docker ports bypass the `ufw` firewall, so they must go from the file itself | A test finds no `ports:` in the production file |
| 2 | Separate networks: edge (tunnel, Traefik, web, docs) and data (web, database, CoreGuard). Take `storefront` out of the production stack | A test proves only web and CoreGuard share a network with PostgreSQL |
| 3 | Traefik reads Docker through a restricted socket proxy, or uses a fixed route file | Traefik no longer mounts the Docker socket |
| 4 | Choose the version: `BOOKONE_TAG` is required, no `latest`. CI already publishes `sha-` tags for web, storefront and CoreGuard | The stack refuses to start without a tag |
| 5 | Backup job: encrypted `pg_dump` every night to R2, 7 daily, 4 weekly, 12 monthly; alert when one fails or is missing. `DEPLOYMENT_WORKFLOW.md` describes a daily dump, but no stack runs one | A backup is restored into an empty database by script and CoreGuard passes on it |
| 6 | Pass `EMAIL_FROM` and `DOCS_HOST` to the containers; remove `clossyan.com` defaults from the production file, `app/layout.tsx`, the AgentBridge set-up text and the docs build | A test finds no `clossyan.com` in the production file or in production pages |
| 7 | Start-up check: production stops with a clear message if a required secret is missing or the app uses the superuser login | Unit test |
| 8 | Memory and CPU limits for web and PostgreSQL; `no-new-privileges`; fixed image versions for PostgreSQL, Traefik and cloudflared | In the file |
| 9 | Redis: no app code uses it. Remove it from the production stack after a full test run without it | Tests pass |
| 10 | Correct the rollback section of `DEPLOYMENT_WORKFLOW.md`: roll back by tag; migrations only go forward | Document reviewed |

Database logins and backups touch the CoreGuard surface: rules and tests come first (Rule Zero).

### L2 — Accounts and server (owner, step by step with Claude)

1. Two-factor on Cloudflare, GitHub, Contabo, the domain registrar, Resend and Google. These accounts control everything else.
2. Production VPS: updates, a normal user with an SSH key, no password or root login over SSH, firewall closed to the internet except SSH,
   automatic security updates.
3. Portainer: not public on 9443. Reach it through Cloudflare Access or an SSH tunnel. Do the same on the present VPS, where it was
   public when last used.
4. **Tunnel `bookone-production` with `app` and `docs` made 2026-12-23**, the rest open. Cloudflare: tunnel for `app` and `docs`; DNSSEC; HTTPS always; managed firewall rules; a rate limit on sign-in.
5. New secrets for production, never copied from testing, kept in a password manager. Losing `MFA_ENCRYPTION_KEY`,
   `PARTNER_DATA_KEY` or `PLATFORM_SECRETS_KEY` makes the data they protect unreadable.
6. The limited database logins: made by the stack itself from L1 on (service `prepare`). Only their passwords are needed.
7. **Buckets and rules made 2026-12-23** (keys still to make). R2: one bucket for files, one for backups, each with its own key; bucket lock rules keep backups from being deleted (R2 has no
   write-only key). Steps: `docs/PRODUCTION_SETUP.md` section 3.
8. Resend: verify `mail.bookone.lk` (SPF, DKIM, DMARC). Google sign-in: add the `app.bookone.lk` address.

### L3 — Rehearsal and launch of `app.bookone.lk`

**First start 2026-12-23**, version `sha-e2dc9ec`: all services healthy, `prepare` ended with code 0, no BookOne port open, `/api/storefront`
refused, the first encrypted backup stored in R2, `app` and `docs` answer. All steps below are still open. Found: the web app sent no
`Strict-Transport-Security` or other security headers (added in v2.92.0); Portainer has its own private address, and its old ports 9443 and 8000 were closed on 2026-12-24 (checked on the server: closed on the public address).

1. Deploy the chosen version. Sign up, two-factor, emails, invoice, POS, uploads, printing, AI, company backup and restore on R2.
2. Control Room → Health check: all green, `CG-P03` included.
3. **Restore test:** last night's backup into an empty database, timed and written down (`scripts/production/restore-test.ps1`).
4. **Rollback test:** previous tag and back.
5. Outside check: no open port but SSH; database, storage and Portainer not reachable; `/api/storefront` refused.
6. Uptime alert on `app.bookone.lk`; alerts for disk above 80 % and failed backups.
7. Billing settings: billing company (not VAT-registered), "How to pay", prices, AI allowance 500 and LKR 335 (new installs still start at
   1,000 and 300).
8. One real company for a week, then open to others (L-D4: nothing to move from testing).

From then on a release goes to testing first; production gets the same tag after it passes.

### L4 — Main website (can run beside L1–L3)

**First version built 2026-12-23**, now in the private repository `Dinu-Sri/bookone-website`, with its plan and open items. **Live at https://bookone.lk** on Cloudflare Pages; each push to its `main` branch publishes.

1. New GitHub repository, `bookone-website`: static pages, no database, no secret of BookOne.
2. Cloudflare Pages builds it on each push; `bookone.lk` and `www`.
3. Home, features, prices (from `docs/pricing/`), contact, terms, privacy; Sign in and Start free trial lead to `app.bookone.lk`.

### L5 — Shops

1. Owner: buy the shop domain (L-D1) and the shop VPS (L-D2); set it up as in L2.
2. `docker-compose.shops.yml` and `shop-api.bookone.lk`: Traefik route for `/api/storefront/` on that host only; the shop app sends the
   Access token; Turnstile required in production.
3. Limits per shop, per visitor and in total; two copies of the shop app; the shop tests of section 4.
4. Key change procedure without downtime (the old and new key both work for a short time).
5. Load test on testing: one shop under heavy load while a second shop and BookOne are measured. Write down the numbers and set the limits from
   them.
6. One friendly brand first, then open to all. Customers' own domains (R3) after that.

### Demo access (after L3)

A private copy of a demo company for each visitor, erased after 24 hours, on its own stack at `demo.bookone.lk`, on the
staging VPS (confirmed 2026-12-23). The demo shop for
each copy waits for L5. Design, limits and decisions: `docs/DEMO_ACCESS_DESIGN.md`.

### L6 — After launch

- An independent security test before shops open to everyone.
- Monthly: updates, restore test, access review. Quarterly: change keys that allow it.
- A one-page incident guide: who to call, how to close shops, change keys, restore.
- PostgreSQL point-in-time recovery when one day of lost work is too much. With nightly backups, up to a day's work can be lost.

## 6. Ready to launch?

- [ ] L1 released, tests green
- [ ] Only SSH open on the production VPS; Portainer private
- [ ] Limited database logins on; `CG-P03` clear
- [ ] A backup restored successfully from R2
- [ ] Rollback tried
- [ ] Email arrives from `mail.bookone.lk`, not in spam
- [ ] No storefront on the production VPS
- [ ] Billing company and "How to pay" set
- [x] Tax invoices follow gazette 2481/22 (v2.92.0) and refuse exempt goods (v2.93.0)
- [x] Terms, Privacy, Cookies, Refunds and Data Protection pages, linked from the app (v2.93.0)
- [ ] A lawyer has checked them

## 7. Cost

New costs beyond `docs/pricing/cost-model.json`: the shop domain (yearly) and, from L5, one more VPS (USD 6.93 to 7.70 a month at present prices).
Update the cost model when they are bought. Cloudflare Pages, Tunnel, Access and Email Routing have free plans; check their limits when setting up.

## 8. What is left, in order (2026-12-24)

Everything that could be done in the repository is done. These steps need the owner's accounts, or the live server. Each has its
details in `docs/PRODUCTION_SETUP.md`. Nothing here is a password to send to anyone.

| # | Step | Who | Done when |
|---|---|---|---|
| 1 | Two-factor sign-in on Cloudflare, GitHub, Contabo, the domain registrar, Resend and Google; production secrets kept in a password manager | Owner | Every account asks for a code; the secrets can be read back from the manager |
| 2 | Cloudflare: DNSSEC on, Always Use HTTPS, a rate limit on the sign-in address | Owner, with Claude's settings | The three show as on |
| 3 | Resend: `mail.bookone.lk` verified; Google sign-in accepts `app.bookone.lk` | Owner | A welcome email arrives, not in spam; Google sign-in works |
| 4 | Deploy the newest version (v2.99.1 or later) to production (`BOOKONE_TAG`), after it ran on testing | Owner | The sign-in page shows the version |
| 5 | Walk through: sign up, two-factor, an invoice, a POS sale, a file, a print, AI, company backup and restore | Owner and Claude | No open problem that stops work |
| 6 | Control Room → Health check, all green, `CG-P03` included | Claude reads, owner signs in | 0 critical and high findings |
| 7 | Restore last night's backup into an empty database (`scripts/production/restore-test.ps1`); go back one version and forward again | Owner runs, Claude checks | Time written here |
| 8 | Alerts: `app.bookone.lk` does not answer, disk above 80 %, no backup last night | Owner | A test alert arrives |
| 9 | Control Room → Billing → Settings: BookOne's own company as billing company, not VAT-registered; VAT rate 0; "How to pay". Control Room → AI → Defaults: 500 credits a month, LKR 335 | Owner | A test invoice looks right |
| 10 | A lawyer reads the five legal pages and the partner, support and reseller terms | Owner | Changes published |
| 11 | One real company for a week, then open to others | Owner | A week without a stop |
| 12 | Move the other projects off the shared server (L-D6) | Owner | Before outside customers join |

Steps 1 to 9 come before any real books. 10 and 12 come before outside customers.
