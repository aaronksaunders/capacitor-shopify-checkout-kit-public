// Checks that the built package loads in plain Node, without a bundler. Node's ESM loader does not
// guess file extensions, so a relative import written without `.js` in `src/` works in Vite and
// TypeScript but fails here.
//
//   npm run build && npm run check:esm   (in packages/biometric-sign-in)
//
// Exits non-zero when the package does not load or the factory is missing.
import assert from 'node:assert/strict';

// The package refers to itself by name, so resolution goes through `exports` as it does in an app.
const library = await import('capacitor-shopify-biometric-sign-in');

assert.equal(typeof library.createBiometricSignIn, 'function', 'createBiometricSignIn is not exported');

console.log('PKG_ESM_IMPORT_OK');
