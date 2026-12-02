import path from 'node:path';
import { defineConfig } from 'vitest/config';

/** Aliases let a test run the real web server actions; the same mapping as apps/web/tsconfig.json. */
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.resolve(__dirname, '../../apps/web/src').replace(/\\/g, '/')}/` },
      { find: /^@bookone\/auth$/, replacement: path.resolve(__dirname, 'src/index.ts') },
    ],
  },
});
