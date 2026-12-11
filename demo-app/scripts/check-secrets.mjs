// Secrets check for the demo app: demo-app/.env (a symlink to example-app's .env) and its variants
// must be ignored, and no tracked or about-to-be-tracked file in demo-app/ or the demo Maestro flow
// may hold anything shaped like a Shopify token. Prints only file names, never matched values.
//
//   node demo-app/scripts/check-secrets.mjs      (from the repository root)
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const PATTERNS = [
  /shp(at|ss|ca|pa|ua)_[a-fA-F0-9]{16,}/,
  /(?<![a-fA-F0-9])[a-fA-F0-9]{32}(?![a-fA-F0-9])/,
  /VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN=(?!your-storefront-access-token)[\w-]+/,
];
/** Whether the text holds something shaped like a Shopify token. */
const leaks = (text) => PATTERNS.some((pattern) => pattern.test(text));
/** Reports the problem and exits non-zero. */
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

// Positive controls, assembled at run time so this file does not match itself.
const hex = '0123456789abcdef'.repeat(2);
for (const sample of [`shpat_${hex}`, `token: "${hex}"`, ['VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN', 'abc123'].join('=')]) {
  if (!leaks(sample)) fail('scanner missed a positive control');
}

/** Whether git ignores the path. */
const ignored = (path) => spawnSync('git', ['check-ignore', '-q', path], { cwd: root }).status === 0;
for (const path of ['demo-app/.env', 'demo-app/.env.local', 'demo-app/.env.production']) {
  if (!ignored(path)) fail(`${path} is not ignored`);
}
if (ignored('demo-app/.env.example')) fail('demo-app/.env.example must not be ignored');

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'demo-app', '.maestro'], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => file && (file.startsWith('demo-app/') || /^\.maestro\/(demo-|config\.yaml)/.test(file)))
  .filter((file) => !/\.(png|jpe?g|webp|jar|ico)$/i.test(file));
if (files.includes('demo-app/.env')) fail('demo-app/.env would be committed');
if (files.length < 40) fail(`too few files scanned (${files.length})`);
const bad = files.filter((file) => {
  try {
    return statSync(root + file).isFile() && leaks(readFileSync(root + file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return false; // deleted but not yet committed
    throw error;
  }
});
if (bad.length) fail(`possible secrets in: ${bad.join(', ')}`);
console.log(`demo secrets verification passed (${files.length} files)`);
