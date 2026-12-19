import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src'), 'server-only': path.resolve(__dirname, 'test/server-only.ts') } },
  // Templates are .tsx with the automatic JSX runtime (Next's own setting), for tests that draw them.
  esbuild: { jsx: 'automatic' },
  test: { include: ['test/**/*.test.ts'] },
});
