import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { settingProblems } from '../../../scripts/production/settings';
import { schemaFingerprint, SCHEMA_SOURCES } from '../../../scripts/production/fingerprint';
import { loginStatements, passwordProblems } from '../../../scripts/production/logins';

const hex = (c: string) => c.repeat(64);
const good: Record<string, string> = {
  BOOKONE_TAG: 'sha-1a2b3c4',
  AUTH_URL: 'https://app.example.lk',
  BETTER_AUTH_URL: 'https://app.example.lk',
  BETTER_AUTH_SECRET: 'Q'.repeat(20) + 'w'.repeat(20),
  MFA_ENCRYPTION_KEY: hex('a'),
  PARTNER_DATA_KEY: hex('b'),
  PLATFORM_SECRETS_KEY: hex('c'),
  S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  S3_BUCKET: 'files',
  RESEND_API_KEY: 'r',
  EMAIL_FROM: 'BookOne <noreply@mail.example.lk>',
  PLATFORM_ADMIN_EMAIL: 'owner@example.lk',
  DATABASE_URL: 'postgres://bookone_app:x@postgres:5432/bookone',
  OTHER_DATABASE_URL: 'postgres://bookone_platform:y@postgres:5432/bookone',
};
const without = (key: string) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));

describe('production settings', () => {
  it('accepts a complete set', () => expect(settingProblems(good)).toEqual([]));

  it.each(['BETTER_AUTH_SECRET', 'MFA_ENCRYPTION_KEY', 'PARTNER_DATA_KEY', 'PLATFORM_SECRETS_KEY', 'S3_BUCKET', 'RESEND_API_KEY', 'EMAIL_FROM', 'DATABASE_URL'])(
    'names a missing %s',
    (key) => expect(settingProblems(without(key)).join('\n')).toContain(key),
  );

  it.each([
    ['a moving version', { BOOKONE_TAG: 'latest' }, 'BOOKONE_TAG'],
    ['plain http', { AUTH_URL: 'http://app.example.lk' }, 'AUTH_URL'],
    ['the testing domain', { AUTH_URL: 'https://bookone.clossyan.com' }, 'testing'],
    ['two different public addresses', { BETTER_AUTH_URL: 'https://other.example.lk' }, 'BETTER_AUTH_URL'],
    ['a short key', { MFA_ENCRYPTION_KEY: 'abc' }, 'MFA_ENCRYPTION_KEY'],
    ['one key used twice', { PARTNER_DATA_KEY: hex('a') }, 'same value'],
    ['an example value', { BETTER_AUTH_SECRET: 'change-me-generate-with-openssl-0123' }, 'example'],
    ['the published log password', { OPS_LOG_SECRET: 'logbook1219' }, 'OPS_LOG_SECRET'],
    ['the owner login in the web app', { DATABASE_URL: 'postgres://bookone_owner:x@postgres:5432/bookone' }, 'bookone_app'],
    ['file storage without https', { S3_ENDPOINT: 'http://minio:9000' }, 'S3_ENDPOINT'],
  ])('refuses %s', (_, change, says) => {
    expect(settingProblems({ ...good, ...change }).join('\n')).toContain(says);
  });

  it('never repeats a secret in its message', () => {
    const text = settingProblems({ ...good, MFA_ENCRYPTION_KEY: 'short-secret-value', DATABASE_URL: 'postgres://postgres:hunter2hunter2@db/x' }).join('\n');
    expect(text).not.toMatch(/short-secret-value|hunter2/);
  });
});

describe('production logins', () => {
  const file = readFileSync(path.resolve(__dirname, '../../../scripts/coreguard/create-db-logins.sql'), 'utf8');
  const names = ['bookone_owner', 'bookone_app', 'bookone_platform', 'bookone_maintenance', 'coreguard_monitor', 'coreguard_monitor_rw', 'bookone_backup'];
  const passwords = Object.fromEntries(names.map((n, i) => [n, `${String.fromCharCode(97 + i)}`.repeat(32)]));

  it("runs the owner's own script: same logins, each with its own password", () => {
    const { roles, rights } = loginStatements(file, 'book"one', passwords);
    for (const n of names) {
      expect(roles).toContain(`ALTER ROLE ${n} `);
      expect(roles).toContain(`'${passwords[n]}'`);
    }
    expect(roles).toMatch(/ALTER ROLE bookone_app LOGIN NOSUPERUSER NOBYPASSRLS/);
    expect(roles + rights).not.toMatch(/<[A-Za-z_ ]+>|coreguard_lab/);
    expect(rights).toContain('"book""one"');
    expect(rights).toMatch(/OWNER TO bookone_owner/);
    expect(rights).not.toMatch(/PASSWORD/);
  });

  it('gives the backup login reading only', () => {
    const { roles, rights } = loginStatements(file, 'bookone', passwords);
    expect(roles).toMatch(/GRANT pg_read_all_data TO bookone_backup/);
    expect(roles).toMatch(/ALTER\s+ROLE bookone_backup\s+SET default_transaction_read_only = on/);
    expect(rights).not.toMatch(/(INSERT|UPDATE|DELETE)[^;]*TO [^;]*bookone_backup/);
  });

  it('refuses weak, shared or unsafe passwords without printing them', () => {
    expect(passwordProblems(passwords)).toEqual([]);
    expect(passwordProblems({ ...passwords, bookone_app: 'short' })[0]).toContain('bookone_app');
    expect(passwordProblems({ ...passwords, bookone_app: `${'x'.repeat(30)}'@` })).toHaveLength(1);
    expect(passwordProblems({ ...passwords, bookone_app: passwords.bookone_owner! }).join()).toContain('same');
    expect(passwordProblems({ ...passwords, bookone_app: 'short' }).join()).not.toContain('short');
  });
});

describe('the schema step is skipped only when nothing about the schema changed', () => {
  const root = path.resolve(__dirname, '../../..');

  it('changes with a new or changed migration or table, and with nothing else', () => {
    const copy = mkdtempSync(path.join(tmpdir(), 'bookone-schema-'));
    try {
      for (const source of SCHEMA_SOURCES) {
        mkdirSync(path.dirname(path.join(copy, source)), { recursive: true });
        cpSync(path.join(root, source), path.join(copy, source), { recursive: true });
      }
      const first = schemaFingerprint(copy);
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(schemaFingerprint(root)).toBe(first);
      writeFileSync(path.join(copy, 'README.md'), 'x');
      expect(schemaFingerprint(copy)).toBe(first);
      writeFileSync(path.join(copy, 'packages/db/migrations/999_new.sql'), 'SELECT 1;');
      const second = schemaFingerprint(copy);
      expect(second).not.toBe(first);
      writeFileSync(path.join(copy, 'packages/db/src/schema/tenants.ts'), '// changed');
      expect(schemaFingerprint(copy)).not.toBe(second);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it('covers every file the two schema scripts read', () => {
    for (const source of ['packages/db/src/schema', 'packages/db/migrations', 'packages/db/drizzle.config.ts', 'packages/db/src/push-filter.ts', 'packages/db/scripts/push-additive.ts', 'scripts/init-db.ts']) {
      expect(SCHEMA_SOURCES).toContain(source);
    }
  });
});
