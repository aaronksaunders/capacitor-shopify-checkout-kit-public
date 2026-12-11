// Checks that the built package loads in plain Node, without a bundler. Node's ESM loader does not
// guess file extensions, so a relative import written without `.js` in `src/` works in Vite and
// TypeScript but fails here.
//
//   npm run build && npm run check:esm   (in packages/assistant)
//
// Exits non-zero when the package does not load or an expected export is missing.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

// The package refers to itself by name, so resolution goes through `exports` as it does in an app.
const assistant = await import('capacitor-shopify-assistant');

/** Every runtime export of the package, by the `typeof` it must have. Types leave nothing to check. */
const EXPECTED = {
  function: [
    'createAssistant',
    'createSessionTokenSource',
    'createAuthorizedFetch',
    'createCartController',
    'createStorefrontCartApi',
    'localStorageStorage',
    'StorefrontError',
    'SessionTokenError',
    'contractJson',
    'toVariantGid',
    'fromVariantGid',
  ],
  object: ['addToCartDef', 'checkoutDef', 'CLIENT_TOOL_NAMES'],
  string: ['DEFAULT_STOREFRONT_API_VERSION'],
};

for (const [type, names] of Object.entries(EXPECTED)) {
  for (const name of names) assert.equal(typeof assistant[name], type, `${name} is not exported as a ${type}`);
}

// The React entry loads too, and its stylesheet was copied into the build.
const react = await import('capacitor-shopify-assistant/react');
for (const name of ['AssistantChat', 'DefaultLayout', 'ProductCard', 'QuantityStepper', 'RichText', 'productLink']) {
  assert.equal(typeof react[name], 'function', `react: ${name} is not exported as a function`);
}
assert.ok(existsSync(new URL('../dist/react/styles.css', import.meta.url)), 'react/styles.css is missing');

console.log('PKG_ESM_IMPORT_OK');
