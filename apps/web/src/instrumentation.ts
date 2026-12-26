/** Runs once when the server starts. Measures BookOne (docs/SERVER_MONITORING_DESIGN.md); a fault here never stops the start. */
export async function register(): Promise<void> {
  // The condition stays around the import: only then is it left out of the build for the Edge runtime, which has no Node modules.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { startServerMonitor } = await import('./lib/server-monitor');
      startServerMonitor();
    } catch (error) {
      console.warn('[server-monitor] not started:', error instanceof Error ? error.message : error);
    }
  }
}
