/** Docker HEALTHCHECK: healthy while this worker's heartbeat is under 2 minutes old. There is no HTTP server. */
import { loadConfig } from './config';
import { openPool } from './db';

async function main(): Promise<boolean> {
  const config = loadConfig();
  const sql = openPool(config.writerUrl, 1, 'coreguard-healthcheck');
  try {
    const [row] = await sql`SELECT last_beat_at > now() - interval '2 minutes' AS ok FROM coreguard.heartbeats WHERE worker_id = ${config.workerId}`;
    return Boolean(row?.ok);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
