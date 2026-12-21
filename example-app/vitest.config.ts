// Unit tests and coverage thresholds for the sample app (`npm run test:coverage`).
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts, whose `root` is `src/`.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Run the package's installed copy through Vite too, so `vi.mock` reaches the native plugins it imports.
    server: { deps: { inline: ['capacitor-shopify-biometric-sign-in'] } },
    coverage: {
      provider: 'v8',
      // The non-UI logic. main.ts mostly wires the DOM to the plugin: main.test.ts checks the
      // behaviour it adds on top, and Maestro covers the rest on a device.
      include: ['src/storefront.ts', 'src/log.ts'],
      thresholds: { lines: 90, branches: 85, perFile: true },
      reporter: ['text'],
    },
  },
});
