/** Environment and identity (guide §6.8, §6.9). Throws plain messages; never prints a connection string. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { COREGUARD_VERSION } from '@bookone/coreguard';

const ROOT = path.resolve(__dirname, '../../..');

export type Config = {
  monitorUrl: string;
  writerUrl: string;
  labUrl: string | null;
  labEnabled: boolean;
  concurrency: number;
  workerId: string;
  notifyEmails: string[];
  emailFrom: string;
  resendKey: string;
};

export type Identity = { productVersion: string; productSha: string; coreguardVersion: string; rulesetHash: string };

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): Config {
  const need = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is not set. Create the CoreGuard logins with scripts/coreguard/create-db-logins.sql and set it in Portainer.`);
    return value;
  };
  const monitorUrl = need('COREGUARD_DATABASE_URL');
  const writerUrl = need('COREGUARD_WRITER_DATABASE_URL');
  const labUrl = env.COREGUARD_LAB_DATABASE_URL?.trim() || null;
  if (labUrl) {
    const labUser = new URL(labUrl).username;
    if ([monitorUrl, writerUrl].some((url) => new URL(url).username === labUser)) {
      throw new Error('The lab database URL uses the same login as a monitor URL. The lab needs its own login.');
    }
  }
  const concurrency = Number(env.COREGUARD_CONCURRENCY || '2');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error('COREGUARD_CONCURRENCY must be a whole number from 1 to 8.');
  return {
    monitorUrl,
    writerUrl,
    labUrl,
    labEnabled: env.COREGUARD_LAB_ENABLED === '1',
    concurrency,
    workerId: env.COREGUARD_WORKER_ID?.trim() || 'coreguard',
    notifyEmails: (env.COREGUARD_NOTIFY_EMAILS ?? '').split(',').map((e) => e.trim()).filter(Boolean),
    emailFrom: env.EMAIL_FROM?.trim() || 'BookOne <noreply@bookone.clossyan.com>',
    resendKey: env.RESEND_API_KEY?.trim() ?? '',
  };
}

export function loadIdentity(env: Env = process.env, root = ROOT): Identity {
  const versionFile = path.join(root, 'VERSION');
  const lock = JSON.parse(readFileSync(path.join(root, 'packages/coreguard/ruleset.lock.json'), 'utf8')) as { rulesetHash: string };
  return {
    productVersion: existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : 'unknown',
    productSha: env.BUILD_SHA?.trim() || 'dev',
    coreguardVersion: COREGUARD_VERSION,
    rulesetHash: lock.rulesetHash,
  };
}
