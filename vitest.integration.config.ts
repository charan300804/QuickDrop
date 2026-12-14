import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

// Security / integration tests against a real Supabase project (see tests/integration/README.md).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
