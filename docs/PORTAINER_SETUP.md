# BookOne v2 — Portainer Stack Setup

> **How to deploy on your VPS via Portainer using the GitHub repo and environment variables.**

---

## Overview

The deployment flow:

```
GitHub Repo (Dinu-Sri/BookOne, master branch)
    ↓  Action "Docker web image" pushes ghcr.io/dinu-sri/bookone-web:latest
    ↓  Portainer pulls that image (compose has no web build)
    ↓  Traefik routes bookone.clossyan.com → Next.js container
    ↓  Cloudflared tunnel → Cloudflare → public internet
```

Wait for **Docker web image** to go green, then stack **Update** with **Re-pull image and redeploy** ON. Infra uses `pull_policy: missing`, so postgres/redis/minio stay on the images already on the host.

### GHCR pull access

The git repo is public. The GHCR package can still be private on first publish.

1. After the first green Action, open GitHub → Packages → **bookone-web** → Package settings → Change visibility → **Public** (simplest for this public repo), **or**
2. Portainer → Registries → Add:
   - Name: `GHCR`
   - Registry URL: `ghcr.io`
   - Username: your GitHub username
   - Password: a PAT with `read:packages`

If Update fails with `pull access denied` / 401 for `ghcr.io/dinu-sri/bookone-web`, the package is still private and the registry credential is missing.

---

## Step 1: Provision VPS

Requirements:
- Ubuntu 22.04 or 24.04
- 4 vCPU, 8GB RAM, 50GB SSD (minimum)
- Docker + Portainer CE installed

```bash
# Install Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER

# Install Portainer CE
docker volume create portainer_data
# Never publish 9443 or 8000 to the internet: Docker opens published ports past the server's firewall.
# 172.17.0.1 is the server's internal Docker address; a Cloudflare Tunnel with Access leads to it.
docker run -d -p 172.17.0.1:9443:9443 --name portainer \
  --restart=always \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v portainer_data:/data \
  portainer/portainer-ce:latest

# Open it through the Cloudflare address (Access login first), or over SSH:
#   ssh -L 9443:172.17.0.1:9443 USER@SERVER   then https://localhost:9443
```

---

## Step 2: Create Portainer Stack

In Portainer:
1. Go to **Stacks** → **Add stack**
2. Name: `bookone`
3. Build method: **Repository**
4. Repository URL: `https://github.com/Dinu-Sri/BookOne.git`
5. Repository reference: `refs/heads/master`
6. Compose path:
   - **Staging (web + optional docs profile):** `docker/docker-compose.staging.yml`
   - **Production (web + docs only):** `docker/docker-compose.prod.yml`
7. Enable **GitOps updates** (auto-pull on webhook)

> **Multi-service hosts & env tables:** see [`PORTAINER_MULTI_SERVICE.md`](./PORTAINER_MULTI_SERVICE.md).

---

## Step 3: Environment Variables (Add in Portainer Stack)

Below each variable, I explain what it is and how to get/generate it.

### Database

| Variable | Value | How to Get |
|----------|-------|------------|
| `DB_HOST` | `postgres` | Internal Docker service name |
| `DB_PORT` | `5432` | Default |
| `DB_USER` | `bookone` | Choose a username |
| `DB_PASSWORD` | `your-strong-password` | Generate: `openssl rand -base64 32` |
| `DB_NAME` | `bookone` | Choose a database name |
| `DATABASE_URL` | `postgres://bookone:your-strong-password@postgres:5432/bookone` | Build from above values |

### Authentication

| Variable | Value | How to Get |
|----------|-------|------------|
| `BETTER_AUTH_SECRET` | `output-of-openssl` | Generate: `openssl rand -base64 32` |
| `MFA_ENCRYPTION_KEY` | `output-of-openssl` (optional) | Two-factor secrets at rest: `openssl rand -base64 32`. Unset = derived from `BETTER_AUTH_SECRET`. Set it once and keep it: changing it (or the auth secret when it is unset) makes everyone set up their authenticator again. |
| `PARTNER_DATA_KEY` | `output-of-openssl` (optional) | Partner NIC, registration and bank account numbers at rest: `openssl rand -base64 32`. Unset = derived from `BETTER_AUTH_SECRET`. Set it once and keep it: changing it (or the auth secret when it is unset) makes the stored numbers unreadable, and partners must enter them again. |
| `BETTER_AUTH_URL` | `https://bookone.clossyan.com` | Your domain |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` | Google Cloud OAuth client |
| `GOOGLE_CLIENT_SECRET` | `...` | Google Cloud OAuth client secret |
| `PLATFORM_ADMIN_EMAIL` | `you@example.com` | Comma-separated emails that get Control Room on signup/login |

### Redis

| Variable | Value | How to Get |
|----------|-------|------------|
| `REDIS_URL` | `redis://redis:6379` | Internal Docker service name |

### File Storage (MinIO / S3)

| Variable | Value | How to Get |
|----------|-------|------------|
| `S3_ENDPOINT` | `http://minio:9000` | Internal Docker service name |
| `S3_ACCESS_KEY` | `minioadmin` | Change in production! |
| `S3_SECRET_KEY` | `minioadmin` | Change in production! `openssl rand -base64 32` |
| `S3_BUCKET` | `bookone` | Bucket will be auto-created |

### AI (v2.63.0 and later)

| Variable | Value | How to Get |
|----------|-------|------------|
| `PLATFORM_SECRETS_KEY` | 64 hex characters | Generate once: `openssl rand -hex 32`. Encrypts the provider keys saved in Control Room → AI. Keep a copy in your password manager; if it changes, every saved provider key must be entered again. Use a different value for staging and production. |
| `ANTHROPIC_API_KEY` | optional | Only if you prefer the stack to Control Room. A key saved in Control Room → AI is used first. |
| `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENROUTER_API_KEY` | optional | Same as above, per provider. |

Provider keys are normally added in **Control Room → AI** (written once, shown only as the last four characters), not here. After adding or changing `PLATFORM_SECRETS_KEY`, update the stack so the web container restarts with it. Control Room → AI shows a warning while the key is missing or the wrong size.

### Observability

| Variable | Value | How to Get |
|----------|-------|------------|
| `SENTRY_DSN` | `https://...@sentry.io/...` | Create project at https://sentry.io |
| `NEXT_PUBLIC_POSTHOG_KEY` | `phc_...` | Create project at https://app.posthog.com |
| `NEXT_PUBLIC_POSTHOG_HOST` | `https://app.posthog.com` | Or `https://eu.posthog.com` for EU |

### Cron / Scheduled Jobs

| Variable | Value | How to Get |
|----------|-------|------------|
| `CRON_SECRET` | `output-of-openssl` | Generate: `openssl rand -base64 32` |

### Email (Resend)

| Variable | Value | How to Get |
|----------|-------|------------|
| `RESEND_API_KEY` | `re_...` | Get from https://resend.com |
| `EMAIL_FROM` | `BookOne <noreply@bookone.clossyan.com>` | Your sender address |

### TLS / Let's Encrypt

| Variable | Value | How to Get |
|----------|-------|------------|
| `LETSENCRYPT_EMAIL` | `your-email@gmail.com` | Your email for Let's Encrypt notifications |

### Cloudflare Tunnel

| Variable | Value | How to Get |
|----------|-------|------------|
| `CLOUDFLARE_TUNNEL_TOKEN` | `eyJ...` | Get from Cloudflare Zero Trust → Tunnels → Create Tunnel |

---

## Step 4: Set Up Cloudflare Tunnel

1. Go to [Cloudflare Zero Trust](https://one.dash.cloudflare.com/)
2. **Networks** → **Tunnels** → **Create a tunnel**
3. Name: `bookone`
4. Choose **Docker** as environment — copy the token (That's your `CLOUDFLARE_TUNNEL_TOKEN`)
5. **Public Hostname** tab:
   - Subdomain: `bookone`
   - Domain: `clossyan.com`
   - Type: `HTTP`
   - URL: `traefik:80`
6. Save — now `bookone.clossyan.com` tunnels to your VPS

**Important:** The `docker-compose.prod.yml` already has the `cloudflared` service configured. You just need to set `CLOUDFLARE_TUNNEL_TOKEN` in the Portainer stack environment.

---

## Step 5: Deploy

1. In Portainer, click **Deploy the stack**
2. Wait for all services to show **Running** (green)
3. Check logs if anything fails: Portainer → Stacks → bookone → click a container → Logs

---

## Step 6: Verify

```bash
# Check if the app responds
curl -I https://bookone.clossyan.com
# Should return HTTP 200

# Check Traefik dashboard (optional)
curl http://VPS_IP:8080
```

---

## Database migrations (automatic on every web start)

You do **not** need to SSH and run migrations manually.

When Portainer pulls / rebuilds and the `bookone-web` container starts, `docker/entrypoint.sh` runs automatically:

1. **Wait for Postgres**
2. **`drizzle-kit push`** — applies Drizzle schema (tables/columns from `packages/db/src/schema`)
3. **`scripts/init-db.ts`** — applies every `packages/db/migrations/*.sql` only (RLS + schema SQL). **No demo seed.**
4. **Start Next.js** on port 3100

In Portainer → Containers → `bookone-web` → **Logs**, you should see:

```
=== BookOne — Startup Init ===
[1/3] Waiting for Postgres & pushing Drizzle schema...
[2/3] SQL migrations — no seed...
Applied 012_sales_tax_invoice.sql.
Migrations complete (no seed data).
[3/3] Starting BookOne web...
```

Re-applying migrations is safe: SQL uses `IF NOT EXISTS` / policy checks.

**Requirement:** GitOps must **rebuild** the web image (not only restart an old image). In the stack, keep “Re-pull image” / rebuild from Dockerfile enabled so new migration files are inside the image.

---

## GitOps: Auto-Deploy on Push

Portainer can auto-update when you push to GitHub:

1. In Portainer, go to your `bookone` stack
2. Enable **GitOps updates**
3. Copy the **Webhook URL**
4. Go to GitHub → Repo → Settings → Webhooks → Add webhook
5. Paste the webhook URL, content type: `application/json`
6. Just the `push` event
7. Now every `git push origin master` triggers Portainer to pull + redeploy!

---

## Quick Reference: Generate All Secrets

Run these commands and copy the outputs:

```bash
# Auth secret
openssl rand -base64 32

# DB password
openssl rand -base64 32

# MinIO secret key
openssl rand -base64 32

# Cron secret
openssl rand -base64 32
```

---

*Last updated: 2026-06-14*
