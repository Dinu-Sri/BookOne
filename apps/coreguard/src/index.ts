/** CoreGuard worker (guide Step 4, §6.8). Boot: environment, lab isolation, wait for this version's migrations, then loops. */
import { loadConfig, loadIdentity } from './config';
import { assertLabIsolation, openPool, type Ctx } from './db';
import { startWorker } from './worker';

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

/** The web container applies the migrations. Checking guards before it has finished would report false findings. */
async function waitForMigrations(ctx: Ctx, maxMs = 5 * 60_000): Promise<void> {
  const until = Date.now() + maxMs;
  for (;;) {
    let seen: string;
    try {
      const [row] = await ctx.writer`SELECT product_version FROM coreguard.migration_runs ORDER BY id DESC LIMIT 1`;
      if (row?.product_version === ctx.identity.productVersion) return;
      seen = `the latest migrations are from ${row?.product_version ?? 'no version'}`;
    } catch (error) {
      seen = error instanceof Error ? error.message : String(error);
    }
    if (Date.now() >= until) {
      log(`Starting without this version's migrations: ${seen}.`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  const identity = loadIdentity();
  log(`CoreGuard ${identity.coreguardVersion}, BookOne ${identity.productVersion} (${identity.productSha.slice(0, 7)})`);
  if (config.labUrl) {
    await assertLabIsolation(config.labUrl, config.monitorUrl);
    log('The lab login cannot reach the main database.');
  }
  const ctx: Ctx = {
    monitor: openPool(config.monitorUrl, config.concurrency + 1, 'coreguard-monitor'),
    writer: openPool(config.writerUrl, config.concurrency + 3, 'coreguard-writer'),
    identity,
    config,
    log,
  };
  let stopWorker: () => Promise<void> = async () => {};
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    log('Stopping.');
    stopWorker()
      .then(() => Promise.all([ctx.monitor.end({ timeout: 5 }), ctx.writer.end({ timeout: 5 })]))
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  await waitForMigrations(ctx);
  if (stopping) return;
  const lab = !config.labEnabled ? 'off' : config.labUrl ? 'ready' : 'not configured';
  stopWorker = startWorker(ctx, { lab, concurrency: config.concurrency }).stop;
  log('Running.');
}

main().catch((error) => {
  console.error(`CoreGuard worker did not start: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
