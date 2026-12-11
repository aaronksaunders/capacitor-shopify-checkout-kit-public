// Vite build for the Ridgeline demo app (`npm start`, `npm run build`) and its unit tests (`npm test`).
// Tests run in jsdom and cover the logic in src/lib, src/cart, src/checkout, src/account and
// src/assistant, and render tests of some screens (src/pages/*.test.tsx), with Ionic stubbed.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // Relative asset URLs, so the bundle loads from Capacitor's local web server on both platforms.
  base: './',
  // The bundle loads from the device, not the network, so one large chunk is fine.
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 2000 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
