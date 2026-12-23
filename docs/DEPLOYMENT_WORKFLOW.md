# BookOne v2 — Deployment Workflow

**How code goes from local VS Code → GitHub → production VPS via Portainer**

---

## Infrastructure

| Component | Location | Notes |
|-----------|----------|-------|
| **Domain** | `bookone.clossyan.com` | Managed via Cloudflare |
| **Tunnel** | Cloudflare Tunnel (`cloudflared`) | Routes traffic to VPS without opening ports |
| **VPS** | Linux (Ubuntu 22.04+) | Docker + Portainer CE |
| **Reverse Proxy** | Traefik (in Docker) | Auto-SSL via Let's Encrypt, routes to containers |
| **App Container** | `bookone-web` | Next.js (standalone output) |
| **DB Container** | `bookone-postgres` | PostgreSQL 16 |
| **Cache Container** | `bookone-redis` | Redis 7 |
| **Storage Container** | `bookone-minio` | MinIO S3-compatible |

---

## Deployment Method: Portainer GitOps (Direct from GitHub Repo)

```
Developer pushes to GitHub master branch
    ↓
GitHub Action "Docker web image" runs unmasked `pnpm lint`,
  `pnpm typecheck`, `pnpm build`, `pnpm test` in job `quality`
    ↓
Only if that job succeeds, it builds Dockerfile.web and pushes
  ghcr.io/dinu-sri/bookone-web:latest
    ↓
Wait until that Action is green (quality + Build & push)
    ↓
Portainer Update (Re-pull ON) pulls the GHCR image and restarts web
    ↓
Traefik detects new container, routes traffic
    ↓
Cloudflare Tunnel → Traefik → Next.js container → bookone.clossyan.com
```

**Key:** The VPS does not compile Next.js. Staging and prod `web` use `image: ghcr.io/dinu-sri/bookone-web:latest` with `pull_policy: always` and no `build:`. Infra images stay `pull_policy: missing`. Do not Update until **Docker web image** is green, or the GHCR tag will not exist yet.

**Publication gate:** job `quality` has no `if` and no `continue-on-error`. `Build & push` `needs: [quality]` with no `always()` / `failure()` bypass. Manual **Run workflow** (`workflow_dispatch`) still runs quality first. If quality is failed, cancelled, skipped, missing, or timed out, GitHub does not run the publisher. Isolated contract: `packages/auth/test/release-gate-workflow.test.ts`. This does not wait on bookone-qa; release certification still needs same-SHA external QA.

### Portainer Stack Configuration

1. Stack type: **Repository**
2. Repository URL: `https://github.com/Dinu-Sri/BookOne.git`
3. Reference: `refs/heads/master`
4. Compose path:
   - Staging: `docker/docker-compose.staging.yml` (web + optional docs profile)
   - Production: `docker/docker-compose.prod.yml` (web + docs)
5. Environment variables: Portainer stack UI — see `docs/PORTAINER_SETUP.md` and **`docs/PORTAINER_MULTI_SERVICE.md`**

Images: slim `Dockerfile.web` (no Chromium), separate `Dockerfile.docs`. Browser tests live in https://github.com/Dinu-Sri/bookone-qa.

---

## Deployment Steps (Checklist)

### Pre-Deploy (Local)

```bash
# 1. Install dependencies
pnpm install

# 2. Lint
pnpm lint

# 3. Type check
pnpm typecheck

# 4. Build
pnpm build

# 5. Test
pnpm test
```

Browser/E2E checks run from https://github.com/Dinu-Sri/bookone-qa against the named candidate (not `pnpm test:e2e` in this repo).

### Deploy

```bash
# 1. Commit and push
git add -A
git commit -m "type: description"
git push origin master

# 2. Trigger Portainer redeploy (auto via webhook, or manual)
#    - Go to Portainer → Stacks → bookone → Redeploy

# 3. Verify
curl -I https://bookone.clossyan.com
# Should return HTTP 200

# 4. Check logs
ssh user@vps
docker compose -f /opt/bookone/docker/docker-compose.prod.yml logs -f --tail=50
```

### Post-Deploy (schema changes)

**No manual migrate step.** On every `bookone-web` container start, `docker/entrypoint.sh` runs:

1. `pnpm --filter @bookone/db db:migrate` (`drizzle-kit push`)
2. `pnpm exec tsx scripts/init-db.ts` (all `packages/db/migrations/*.sql` + seed)

After a Portainer GitOps pull/rebuild, check web logs for `Migrations ok` and `Init complete`.

Only if logs show a DB error (wrong `DATABASE_URL`, etc.) fix env and redeploy the web service.

### Post-Deploy (if new env vars)

```bash
# 1. Update .env on VPS
ssh user@vps
nano /opt/bookone/.env

# 2. Restart container
docker compose -f docker/docker-compose.prod.yml restart web
```

---

## Environment Variables (VPS)

The `.env` file on the VPS at `/opt/bookone/.env` contains all production secrets. Template in `.env.example` (this repo). NEVER commit actual values.

---

## Cloudflare Tunnel

Cloudflare Tunnel runs as a separate Docker container (`cloudflared`) on the VPS. It creates a secure tunnel from Cloudflare's edge to the Traefik reverse proxy.

```
Internet → Cloudflare → cloudflared tunnel → Traefik → bookone-web:3000
```

The tunnel configuration maps `bookone.clossyan.com` to the internal Traefik service.

---

## Production (`app.bookone.lk`)

Set-up, settings, backups, restore and going back to an earlier version: [PRODUCTION_SETUP.md](PRODUCTION_SETUP.md). The rest of this page
describes the testing system.

## Backup Strategy

Production: an encrypted copy every night, to a bucket outside the server (`docker/backup/`). Testing has no scheduled backup; take one by hand
before a risky change:

```bash
docker exec bookone-postgres pg_dump -U bookone -Fc bookone > bookone_$(date +%Y%m%d).dump
```

## Rollback Procedure

1. Production: set `BOOKONE_TAG` to the last good version (`sha-…`, listed under the package on GitHub) and redeploy. Testing always takes
   `latest`: put the `sha-` tag in the `image:` lines of its stack for the time being.
2. The database keeps the newer schema. Migrations only go forward and only add, so the version before still works with it; there is no
   `db:rollback` command. Undo a bad migration with a new one.
3. Then revert the commit on `master` and release the correction as a new version.

---

*Last updated: 2026-12-23*
