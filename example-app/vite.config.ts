// Builds the sample app's web assets into `dist/`, which `cap sync` copies into the native projects.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: './src',
  // `root` is `src/`, so point Vite back here to read `example-app/.env`.
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    // Keep a single copy of Capacitor core, whatever the plugin resolves.
    dedupe: ['@capacitor/core'],
  },
  build: {
    outDir: '../dist',
    minify: false,
    emptyOutDir: true,
  },
});
