import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { 'server-only': path.resolve(__dirname, 'test/server-only.ts') } },
  test: { fileParallelism: false, testTimeout: 60_000, hookTimeout: 120_000 },
});
