// Unit tests and coverage thresholds for the biometric sign-in package
// (`npm test` in packages/biometric-sign-in).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    restoreMocks: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // types.ts only holds types.
      exclude: ['src/__tests__/**', 'src/types.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 85 },
    },
  },
});
