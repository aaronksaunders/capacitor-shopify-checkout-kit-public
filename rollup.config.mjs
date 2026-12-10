// Bundles the compiled ESM into the no-bundler (`dist/plugin.js`) and CommonJS builds (`npm run build`),
// plus the CommonJS builds of the `capacitor-shopify-checkout-kit/events` (`dist/events.cjs.js`) and
// `capacitor-shopify-checkout-kit/analytics` (`dist/analytics.cjs.js`) subpaths.
// The events build requires `./plugin.cjs.js` instead of bundling its own copy, so the plugin is
// registered once however an app mixes the two entry points. Bundlers use `dist/esm/` (the
// package.json `exports` `import` conditions), not these files.
/** Whether a module ID is the main entry, as imported (`./index`) or resolved (`dist/esm/index.js`). */
const isIndex = (id) => /(^|[\\/])index(\.js)?$/.test(id);

export default [
  {
    input: 'dist/esm/index.js',
    output: [
      {
        file: 'dist/plugin.js',
        format: 'iife',
        name: 'capacitorShopifyCheckoutKit',
        globals: {
          '@capacitor/core': 'capacitorExports',
        },
        inlineDynamicImports: true,
      },
      {
        file: 'dist/plugin.cjs.js',
        format: 'cjs',
        inlineDynamicImports: true,
      },
    ],
    external: ['@capacitor/core'],
  },
  {
    input: 'dist/esm/events.js',
    output: {
      file: 'dist/events.cjs.js',
      format: 'cjs',
      // Rollup hands `paths` the resolved file, dist/esm/index.js.
      paths: (id) => (isIndex(id) ? './plugin.cjs.js' : id),
    },
    external: (id) => id === '@capacitor/core' || isIndex(id),
  },
  {
    // analytics.ts only imports types, so this build has no dependencies at all.
    input: 'dist/esm/analytics.js',
    output: { file: 'dist/analytics.cjs.js', format: 'cjs' },
    external: ['@capacitor/core'],
  },
];
