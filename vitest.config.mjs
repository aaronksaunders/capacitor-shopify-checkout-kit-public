// Unit tests and coverage thresholds for the plugin's TypeScript (`npm test`).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // index.test.ts asserts on the `registerPlugin` call made at import time.
    clearMocks: false,
    include: ['src/**/*.test.{ts,mjs}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // definitions.ts only holds types.
      exclude: ['src/definitions.ts', 'src/__tests__/**'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 85 },
    },
  },
});
