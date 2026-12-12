import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** Aliases let a test run the real web server actions; the same mapping as apps/web/tsconfig.json. */
export default defineConfig({
  // Database tests need more than the 5 s default on a busy machine; most of them already set this.
  test: { testTimeout: 60_000 },
  // Web components rendered in tests use the same JSX runtime as Next.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.resolve(__dirname, '../../apps/web/src').replace(/\\/g, '/')}/` },
      { find: /^@bookone\/auth$/, replacement: path.resolve(__dirname, 'src/index.ts') },
    ],
  },
});
