import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The production stack file keeps the promises of docs/PRODUCTION_LAUNCH_PLAN.md phase L1. These are text checks on
 * docker/docker-compose.prod.yml, so they run without Docker; the rehearsal in docs/PRODUCTION_SETUP.md runs the real thing.
 */
const root = path.resolve(__dirname, '../../..');
const read = (...parts: string[]) => readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n');
const file = read('docker/docker-compose.prod.yml');
/** Without comments: a comment may name what is not there. */
const yaml = file.replace(/^\s*#.*$/gm, '');

function blocks(section: string): Record<string, string> {
  const body = new RegExp(`^${section}:\\n([\\s\\S]*?)(?=^\\S|$(?![\\s\\S]))`, 'm').exec(yaml)?.[1] ?? '';
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/^ {2}([\w-]+):[^\n]*\n((?: {3,}[^\n]*\n|\s*\n)*)/gm)) out[m[1]!] = m[2]!;
  return out;
}

const services = blocks('services');
const networks = blocks('networks');

function networksOf(name: string): string[] {
  const m = /^ {4}networks:(?: \[([^\]]*)\]|\n((?: {6}- [^\n]*\n)+))/m.exec(services[name] ?? '');
  return (m?.[1] ?? m?.[2] ?? '').split(/[,\n]/).map((s) => s.replace(/^\s*-?\s*/, '').trim()).filter(Boolean);
}

const on = (network: string) => Object.keys(services).filter((s) => networksOf(s).includes(network)).sort();

describe('production stack', () => {
  it('opens no port on the server: traffic comes through the tunnel only', () => {
    expect(Object.keys(services).length).toBeGreaterThan(5);
    expect(yaml).not.toMatch(/^\s+ports:/m);
    expect(yaml).not.toMatch(/network_mode:\s*["']?host/);
    expect(yaml).not.toMatch(/privileged:\s*true/);
  });

  it('puts the database on a network of its own without internet', () => {
    expect(networksOf('postgres')).toEqual(['data']);
    expect(networks.data).toMatch(/internal: true/);
    expect(on('data')).toEqual(['backup', 'coreguard', 'postgres', 'prepare', 'web']);
  });

  it('runs no shop and no unused service beside the books', () => {
    for (const name of ['storefront', 'redis', 'minio']) expect(Object.keys(services)).not.toContain(name);
  });

  it('gives no service access to Docker: a container list shows the secrets of every container', () => {
    expect(yaml).not.toMatch(/docker\.sock|DOCKER_HOST|providers\.docker/);
    expect(services.traefik).toMatch(/--providers\.file\.filename=/);
  });

  it('sends only the app and the help pages to the web app', () => {
    const routes = [...services.traefik!.matchAll(/^\s+rule: (.*)$/gm)].map((m) => m[1]!);
    expect(routes).toHaveLength(2);
    expect(routes[0]).toMatch(/Host\(`\$\{WEB_HOST:\?[^}]*\}`\) && !PathPrefix\(`\/api\/storefront`\)/);
    expect(routes[1]).toMatch(/Host\(`\$\{DOCS_HOST:\?[^}]*\}`\) && \(/);
    expect(routes[1]).not.toMatch(/\/api`/);
  });

  it('runs one chosen version of BookOne, and fixed versions of everything else', () => {
    expect(yaml).not.toMatch(/:latest/);
    for (const [name, text] of Object.entries(services)) {
      const image = /^ {4}image: (\S.*)$/m.exec(text)?.[1] ?? '';
      expect(text, name).not.toMatch(/^ {4}build:/m);
      if (image.includes('/bookone-')) expect(image, name).toMatch(/:\$\{BOOKONE_TAG:\?/);
      else expect(image, name).toMatch(/@sha256:[0-9a-f]{64}$/);
    }
  });

  it('never gives the web app or the shops API a login that owns or bypasses the books', () => {
    const web = services.web!;
    expect(web).toMatch(/- DATABASE_URL=postgres:\/\/bookone_app:/);
    expect(web).not.toMatch(/DB_PASSWORD|DB_OWNER_PASSWORD|MIGRATION_DATABASE_URL|POSTGRES_PASSWORD/);
    expect(web).toMatch(/prepare:\n\s+condition: service_completed_successfully/);
    expect(web).toMatch(/- BOOKONE_ENV=production/);
  });

  it('refuses to start without its secrets instead of falling back to an empty value', () => {
    for (const name of [
      'BETTER_AUTH_SECRET', 'MFA_ENCRYPTION_KEY', 'PARTNER_DATA_KEY', 'PLATFORM_SECRETS_KEY', 'CLOUDFLARE_TUNNEL_TOKEN', 'WEB_HOST',
      'DB_PASSWORD', 'DB_OWNER_PASSWORD', 'DB_APP_PASSWORD', 'DB_PLATFORM_PASSWORD', 'DB_MAINTENANCE_PASSWORD', 'DB_MONITOR_PASSWORD',
      'DB_MONITOR_WRITER_PASSWORD', 'DB_BACKUP_PASSWORD', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'RESEND_API_KEY', 'EMAIL_FROM',
      'BACKUP_AGE_RECIPIENT', 'BACKUP_S3_ACCESS_KEY', 'BACKUP_S3_SECRET_KEY',
    ]) {
      expect(yaml, name).toMatch(new RegExp(`\\$\\{${name}:\\?`));
      expect(yaml, name).not.toMatch(new RegExp(`\\$\\{${name}(:-[^}]*)?\\}`));
    }
  });

  it('knows nothing of the testing domain', () => {
    expect(file).not.toMatch(/clossyan/);
    expect(read('apps/web/src/app/layout.tsx')).not.toMatch(/clossyan/);
  });

  it('limits memory and privileges of every service', () => {
    expect(/^x-service: &service\n((?: {2}[^\n]*\n)+)/m.exec(yaml)?.[1]).toMatch(/no-new-privileges:true/);
    for (const [name, text] of Object.entries(services)) {
      expect(text, name).toMatch(/memory: \d+M/);
      expect(text, name).toMatch(/^ {4}<<: \*service$/m);
      expect(text, name).not.toMatch(/security_opt/);
    }
  });
});

describe('start-up in production', () => {
  const entry = read('docker/entrypoint.sh');

  it('checks the settings and leaves the schema to the prepare job', () => {
    const production = /if \[ "\$BOOKONE_ENV" = "production" \]; then\n([\s\S]*?)\nelse\n/.exec(entry)?.[1] ?? '';
    expect(production).toMatch(/scripts\/production\/check-web\.ts/);
    expect(production).not.toMatch(/push-additive|init-db/);
    expect(entry).toMatch(/^set -e$/m);
  });

  it('stops the release when the schema update fails', () => {
    const prepare = read('scripts/production/prepare.ts');
    expect(prepare).toMatch(/push-additive\.ts/);
    expect(prepare).toMatch(/init-db\.ts/);
    expect(prepare).toMatch(/process\.exit\(1\)/);
  });
});

describe('backup', () => {
  const dir = 'docker/backup';

  it('is encrypted with a public key, so the server cannot open its own old backups', () => {
    const script = read(dir, 'backup.sh');
    expect(script).toMatch(/set -eu/);
    expect(script).toMatch(/pipefail/);
    expect(script).toMatch(/pg_dump [\s\S]*\| age -r "\$BACKUP_AGE_RECIPIENT"/);
    expect(services.backup).not.toMatch(/IDENTITY|AGE-SECRET-KEY/);
    expect(script).not.toMatch(/rclone (delete|purge|sync|move)/);
  });

  it('restores only into an empty database', () => {
    expect(read(dir, 'restore.sh')).toMatch(/is not empty/);
  });

  it('is built by CI with the other images, after the same checks', () => {
    const ci = read('.github/workflows/docker-web.yml');
    expect(ci).toMatch(/build-and-push-backup:\n(?: {4}[^\n]*\n)*? {4}needs: \[quality, coreguard\]/);
    expect(ci).toMatch(/- docker\/backup\/\*\*/);
    for (const name of readdirSync(path.join(root, dir))) expect(read(dir, name), `${name} must use LF`).not.toMatch(/\r/);
  });
});
