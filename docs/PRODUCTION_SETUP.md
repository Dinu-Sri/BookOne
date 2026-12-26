# Setting up the production server

For the owner, step by step with Claude (phases L2 and L3 of [PRODUCTION_LAUNCH_PLAN.md](PRODUCTION_LAUNCH_PLAN.md)). The stack is
`docker/docker-compose.prod.yml`. Testing (`bookone.clossyan.com`) keeps its own file, `docker/docker-compose.staging.yml`.

**Never send a password or key in a chat.** Make each one on your own computer, keep it in your password manager, and paste it into
Portainer yourself.

## 1. What runs

| Service | Work | Can reach |
|---|---|---|
| `cloudflared` | The only way in, from Cloudflare | Internet, Traefik |
| `traefik` | Sends `app.` and `docs.` to the web app; refuses `/api/storefront`. Its routes are in the stack file, so it has no access to Docker | Web |
| `prepare` | At each deploy: makes the database logins and updates the schema, then ends | Database only |
| `web` | BookOne | Internet, database (limited logins) |
| `coreguard` | Checks the books | Database (read only), email |
| `backup` | 01:30 every night: encrypted copy to R2 | Database (read only), R2, email |
| `postgres` | The books | Nothing outside |

No port is open on the server. BookOne is closed while `prepare` runs: well under a minute for most versions, some minutes for one that
changes the database, and about ten minutes the very first time. **Deploy outside working hours.** If `prepare` fails, the new web app does
not start: read the log of `bookone-prepare`, and go back by setting the earlier `BOOKONE_TAG`.
If a setting is missing or unsafe, `web` stops and its log names the setting.

## 2. Make the secrets

**The easy way:** on your own computer with Docker Desktop running, in the repository's folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/production/new-secrets.ps1 -Tag <tag> -S3Endpoint https://<account id>.r2.cloudflarestorage.com
```

It makes the twelve secrets and the backup key in the folder `bookone-production` of your Windows user, outside OneDrive, and shows none of
them. Fill in the empty lines of `bookone-production.env` (tunnel token, R2 and Resend keys, your address), then in Portainer choose
**Load variables from .env file**. It never overwrites a file. The rest of this section is the same by hand.

Database passwords, eight different ones, letters and digits only:

```bash
openssl rand -hex 24
```

Keys, one each for `BETTER_AUTH_SECRET`, `MFA_ENCRYPTION_KEY`, `PARTNER_DATA_KEY` and `PLATFORM_SECRETS_KEY`:

```bash
openssl rand -hex 32
```

Keep the last three for as long as BookOne runs. Without them, authenticator apps, partners' identity and bank details, and saved
AI keys cannot be read, even from a backup.

**The backup key.** Backups are locked with a public key and opened with a private one. On your own computer, not on the server:

```powershell
docker run --rm ghcr.io/dinu-sri/bookone-backup:<tag> age-keygen | Out-File -Encoding ascii bookone-backup.key
```

The line with `public key: age1…` (about 2,000 characters with the present kind of key, `age1pq1…`) goes into the stack as `BACKUP_AGE_RECIPIENT`. The file itself goes into your password manager, with a second
copy somewhere else, for example printed in a safe. **If it is lost, no backup can be opened.** The server never has it, so a person who
breaks into the server or into R2 cannot read old backups.

## 3. Cloudflare R2

1. Two buckets: one for files (`bookone-files`) and one for backups (`bookone-backups`). Both private: no public address.
2. Three keys (R2 → Manage API tokens), each for one bucket only:

   | Key | Bucket | Permission | Setting |
   |---|---|---|---|
   | Files | files | Object Read & Write | `S3_ACCESS_KEY`, `S3_SECRET_KEY` |
   | Backups | backups | Object Read & Write | `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` |
   | Copying files | files | Object Read only | `FILES_READ_S3_ACCESS_KEY`, `FILES_READ_S3_SECRET_KEY` |

3. R2 has no "write but not delete" key. Protect the backups with rules on the backup bucket (Settings):

   | Folder | Bucket lock: nothing can be deleted or changed for | Lifecycle: delete after |
   |---|---|---|
   | `daily/` | 7 days | 8 days |
   | `weekly/` | 28 days | 29 days |
   | `monthly/` | 365 days | 366 days |
   | `files/` | 30 days | never |

The database copy is encrypted by BookOne. The copy of uploaded files in `files/` is encrypted by Cloudflare only.

## 4. Settings of the stack

| Setting | Value |
|---|---|
| `BOOKONE_TAG` | The version to run, for example `sha-1a2b3c4`. Never `latest` |
| `WEB_HOST`, `DOCS_HOST` | `app.bookone.lk`, `docs.bookone.lk` |
| `CLOUDFLARE_TUNNEL_TOKEN` | From the production tunnel. Its public hostnames point to `http://traefik:80` |
| `DB_PASSWORD`, `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD`, `DB_PLATFORM_PASSWORD`, `DB_MAINTENANCE_PASSWORD`, `DB_MONITOR_PASSWORD`, `DB_MONITOR_WRITER_PASSWORD`, `DB_BACKUP_PASSWORD` | The eight database passwords |
| `BETTER_AUTH_SECRET`, `MFA_ENCRYPTION_KEY`, `PARTNER_DATA_KEY`, `PLATFORM_SECRETS_KEY` | The four keys |
| `S3_ENDPOINT` | `https://<account id>.r2.cloudflarestorage.com` |
| `S3_BUCKET`, `BACKUP_S3_BUCKET` | Bucket names |
| R2 keys | See section 3 |
| `BACKUP_AGE_RECIPIENT` | The public key, `age1…` |
| `RESEND_API_KEY`, `EMAIL_FROM` | A Resend key for the production domain; `BookOne <noreply@mail.bookone.lk>` |
| `PLATFORM_ADMIN_EMAIL` | The operator's address. Backup failures and CoreGuard alerts go there too |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: Google sign-in |
| `BACKUP_PING_URL` | Optional but advised: the address of an outside monitor (for example healthchecks.io) that alerts you when no backup arrives. An email from the server cannot tell you that the server is gone |

To change a database password, change it here and redeploy: `prepare` sets it. The exception is `DB_PASSWORD`, the superuser's: change it
in PostgreSQL first (`ALTER ROLE`), then here.

## 5. A new version, and going back

1. The version runs on testing and passes.
2. Set `BOOKONE_TAG` to its `sha-` tag and redeploy.
3. To go back, set the earlier tag and redeploy. The database keeps the newer schema: migrations add and never remove, so the version
   before still works with it. **A migration that says in its change record that it cannot be used by the version before needs a backup
   first and is not undone by the tag.** From v2.92.0, a version before 2.92.0 cannot post tax invoices (guard G29); the rest works.

## 6. Restore

Try this once a month, on a computer that is not the production server. It needs Docker, a backup file from R2 and the private key.

1. In Cloudflare, open the backup bucket and download the newest `bookone-….dump.age` into the folder that holds `bookone-backup.key`
   (`bookone-production` in your user folder).
2. Start Docker Desktop.
3. From the repository's folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/production/restore-test.ps1
```

It restores into a throw-away database, checks every company's books with CoreGuard, says how long it took and removes the copy.
Write the date and the time in `docs/PRODUCTION_LAUNCH_PLAN.md`. Delete the downloaded backup afterwards.

By hand, step by step, if the script cannot be used. Files `backup.dump.age` and `bookone-backup.key` are in the present folder (PowerShell):

```powershell
docker network create restore-test
```

```powershell
docker run -d --name restore-db --network restore-test -p 127.0.0.1:55440:5432 -e POSTGRES_PASSWORD=restore-test-only -e POSTGRES_DB=bookone_test postgres:16-alpine
```

Wait ten seconds, then:

```powershell
docker run --rm --network restore-test -v "${PWD}:/in:ro" ghcr.io/dinu-sri/bookone-backup:<tag> /usr/local/lib/bookone/restore.sh /in/backup.dump.age /in/bookone-backup.key postgres://postgres:restore-test-only@restore-db:5432/bookone_test
```

It must end with `Restored. Companies: <number>`. Then let CoreGuard check every company's books in the copy, from the repository's folder:

```powershell
npx tsx scripts/coreguard/sentinel-cli.ts --db postgres://postgres:restore-test-only@localhost:55440/bookone_test --all
```

`CG-P03 web login unknown` is normal here, because the test copy has no logins. Anything else must also show in Control Room.
Remove the container, the network, the backup file and the key file afterwards: the
restored copy holds customers' books.

**If the server is lost:** set up a new one with the same settings; start only `postgres`; run `restore.sh` on the stack's data network against
the empty database with the `DB_USER` login; then start the whole stack. `prepare` gives the tables and rights back to the logins. Up to
a day of work since the last backup is lost.

## 7. After the first start

- Portainer: `bookone-prepare` ended with code 0; `web`, `postgres` and `backup` are healthy.
- The log of `bookone-backup` says `is stored`, and the file is in R2.
- Control Room → Health check is green, `CG-P03` included.

## 8. Shops: own web addresses and card payments

**Own addresses** (`www.brand.lk` opens the brand's shop) use Cloudflare for SaaS. They stay off, and the Domains tab says so, until both keys are set.

1. Cloudflare → the zone of the shop addresses → **SSL/TLS → Custom Hostnames**: turn it on. Check the price of extra hostnames there.
2. DNS: add `origin` as a public hostname of the tunnel, and set `origin.bookone.lk` as the **fallback origin**. Add a proxied CNAME `customers` → `origin.bookone.lk`.
3. The tunnel must also pass on addresses it does not know: its last rule (catch-all) points to `http://traefik:80`, not to 404.
4. Make an API token with only **SSL and Certificates: Edit** on this one zone. Put it in `CLOUDFLARE_SAAS_API_TOKEN` and the zone's ID in `CLOUDFLARE_SAAS_ZONE_ID`, in Portainer. Redeploy `web` and `storefront`. `CLOUDFLARE_SAAS_TARGET` is only needed when the CNAME target is not `customers.<shop domain>`.

With the zone ID set, the staging stack's shop router takes every address no other router claims. The production stack gets its shop service in phase L5; until then only the settings are there.

**Card payments** need no server setting. Each brand enters its own PayHere account on its website. PayHere must be able to reach `https://<WEB_HOST>/api/shops/payhere/notify` (POST, no sign-in): do not put Cloudflare Access or a bot challenge on that path.
