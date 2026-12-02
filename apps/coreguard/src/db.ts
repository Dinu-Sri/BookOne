/** Connection pools: monitor (reads the books) and writer (coreguard.* only). postgres.js reconnects after a restart. */
import postgres from 'postgres';
import type { Config, Identity } from './config';

export type Ctx = {
  monitor: postgres.Sql;
  writer: postgres.Sql;
  identity: Identity;
  config: Pick<Config, 'workerId' | 'notifyEmails' | 'emailFrom' | 'resendKey' | 'concurrency'>;
  log: (message: string) => void;
};

export const openPool = (url: string, max: number, name: string): postgres.Sql =>
  postgres(url, { max, onnotice: () => {}, connect_timeout: 10, idle_timeout: 60, connection: { application_name: name } });

/**
 * The lab login must not reach the main database (guide Step 4). Connects with it to the main database and
 * accepts only "permission denied"; a success or any other error refuses the start, because isolation is unproven.
 */
export async function assertLabIsolation(labUrl: string, mainUrl: string): Promise<void> {
  const url = new URL(mainUrl);
  const lab = new URL(labUrl);
  url.username = lab.username;
  url.password = lab.password;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {}, connect_timeout: 10 });
  let outcome: string;
  try {
    await sql`SELECT 1`;
    outcome = 'the lab login can connect to the main database';
  } catch (error) {
    const e = error as { code?: string; message?: string };
    if (e.code === '42501') return;
    outcome = `expected "permission denied", got ${e.code ?? ''} ${e.message ?? String(error)}`;
  } finally {
    await sql.end({ timeout: 5 });
  }
  throw new Error(`Lab isolation check failed: ${outcome}. Run step 3 of scripts/coreguard/create-db-logins.sql.`);
}
