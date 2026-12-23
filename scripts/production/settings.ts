/**
 * What must be true of the settings before BookOne starts in production (docs/PRODUCTION_LAUNCH_PLAN.md L1). Pure, so it is
 * tested without a server. Messages name the setting and never repeat its value.
 */
type Env = Record<string, string | undefined>;

const KEYS_32_BYTES = ['MFA_ENCRYPTION_KEY', 'PARTNER_DATA_KEY', 'PLATFORM_SECRETS_KEY'];
const REQUIRED = [
  'BOOKONE_TAG', 'AUTH_URL', 'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', ...KEYS_32_BYTES, 'S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY',
  'S3_BUCKET', 'RESEND_API_KEY', 'EMAIL_FROM', 'PLATFORM_ADMIN_EMAIL', 'DATABASE_URL',
];
/** Values printed in this public repository: anyone can read them. */
const PUBLISHED = /change-me|your-key|minioadmin|test-secret-for-ci-only|logbook1219/i;

/** 64 hex digits, or base64 of 32 bytes: 256 bits. */
const isKey = (v: string) => /^[0-9a-f]{64}$/i.test(v) || (/^[A-Za-z0-9+/_-]{43}=?$/.test(v) && Buffer.from(v, 'base64').length === 32);

function httpsUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function settingProblems(env: Env): string[] {
  const get = (key: string) => env[key]?.trim() ?? '';
  const out: string[] = [];
  const say = (text: string) => out.push(text);

  for (const key of REQUIRED) if (!get(key)) say(`${key} is not set.`);

  if (get('BOOKONE_TAG') && !/^sha-[0-9a-f]{7,40}$/.test(get('BOOKONE_TAG'))) {
    say('BOOKONE_TAG must be one tested version, such as sha-1a2b3c4, never "latest".');
  }
  for (const key of ['AUTH_URL', 'BETTER_AUTH_URL', 'S3_ENDPOINT']) {
    if (get(key) && !httpsUrl(get(key))) say(`${key} must be an https address.`);
  }
  if (get('AUTH_URL') && get('BETTER_AUTH_URL') && get('AUTH_URL') !== get('BETTER_AUTH_URL')) say('BETTER_AUTH_URL must be the same as AUTH_URL.');
  if (get('BETTER_AUTH_SECRET') && get('BETTER_AUTH_SECRET').length < 32) say('BETTER_AUTH_SECRET must have 32 characters or more.');
  for (const key of KEYS_32_BYTES) {
    if (get(key) && !isKey(get(key))) say(`${key} must be 32 random bytes: openssl rand -hex 32.`);
  }
  if (get('OPS_LOG_SECRET') && get('OPS_LOG_SECRET').length < 24) say('OPS_LOG_SECRET must have 24 characters or more, or be empty to close the log page.');

  const seen = new Map<string, string>();
  for (const [key, raw] of Object.entries(env)) {
    const value = raw?.trim() ?? '';
    if (!value) continue;
    if (/(SECRET|_KEY|PASSWORD|TOKEN)$/.test(key) && PUBLISHED.test(value)) say(`${key} is an example value from the repository. Make a new one.`);
    if (/clossyan\.com/i.test(value)) say(`${key} names the testing system.`);
    if (key === 'BETTER_AUTH_SECRET' || KEYS_32_BYTES.includes(key) || key === 'OPS_LOG_SECRET') {
      const other = seen.get(value);
      if (other) say(`${key} and ${other} have the same value. Give each its own.`);
      seen.set(value, key);
    }
  }

  if (get('DATABASE_URL')) {
    let user = '';
    try {
      user = decodeURIComponent(new URL(get('DATABASE_URL')).username);
    } catch {
      say('DATABASE_URL is not a database address.');
    }
    if (user && user !== 'bookone_app') say('DATABASE_URL must use the bookone_app login, which sees one company at a time.');
  }
  return out;
}
