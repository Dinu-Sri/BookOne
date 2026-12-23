import { spawnSync } from 'node:child_process';

/**
 * Runs a Node command line tool and waits for it. Node kills a child whose output passes `maxBuffer` (1 MB when not set), and a
 * progress spinner writes more the slower the machine is, so a slow server must not end the startup schema step that way.
 */
export function runNodeTool(args: string[], cwd: string, maxBuffer = 256 * 1024 * 1024): { ok: boolean; reason: string; output: string } {
  const res = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer });
  const cause = (res.error as NodeJS.ErrnoException | undefined)?.code ?? res.signal;
  return {
    ok: res.status === 0,
    reason: res.status === null ? `was stopped (${cause ?? 'unknown'})` : `exited ${res.status}`,
    output: `${res.stdout ?? ''}${res.stderr ?? ''}`,
  };
}
