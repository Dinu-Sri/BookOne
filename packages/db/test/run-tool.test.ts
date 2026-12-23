import { describe, expect, it } from 'vitest';
import { runNodeTool } from '../src/run-tool';

const writes = (mb: number) => ['-e', `process.stdout.write('x'.repeat(${mb} * 1024 * 1024))`];

describe('runNodeTool', () => {
  it('lets a slow tool write more than the 1 MB Node allows by default', () => {
    const run = runNodeTool(writes(3), process.cwd());
    expect(run.ok).toBe(true);
    expect(run.output.length).toBe(3 * 1024 * 1024);
  }, 30_000);

  it('says why a tool was stopped, and the code of one that failed', () => {
    expect(runNodeTool(writes(3), process.cwd(), 1024 * 1024)).toMatchObject({ ok: false, reason: 'was stopped (ENOBUFS)' });
    expect(runNodeTool(['-e', 'process.exit(3)'], process.cwd())).toMatchObject({ ok: false, reason: 'exited 3' });
  }, 30_000);
});
