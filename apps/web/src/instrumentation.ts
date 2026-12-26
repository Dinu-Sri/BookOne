/** Runs once when the server starts: measuring BookOne (docs/SERVER_MONITORING_DESIGN.md) and releasing earned revenue. A fault here never stops the start. */
export async function register(): Promise<void> {
  // The condition stays around the imports: only then are they left out of the build for the Edge runtime, which has no Node modules.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { startServerMonitor } = await import('./lib/server-monitor');
      startServerMonitor();
    } catch (error) {
      console.warn('[server-monitor] not started:', error instanceof Error ? error.message : error);
    }
    try {
      const { startDeferredAuto } = await import('./lib/deferred-auto');
      startDeferredAuto();
    } catch (error) {
      console.warn('[deferred-revenue] not started:', error instanceof Error ? error.message : error);
    }
  }
}
