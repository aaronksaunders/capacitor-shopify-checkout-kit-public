// Runs `cap sync` on a fresh plugin copy, checks the plugin is wired and that the tracked root
// Package.swift is left alone (the Capacitor CLI rewrites only the copy in node_modules).
//
//   node scripts/verify-sync.mjs   (in example-app/; rewrites the synced native files)
import { execSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Reads a file by repository-relative path. */
const read = (path) => readFileSync(root + path, 'utf8');
/** Runs a shell command in example-app/; throws when it fails. */
const run = (command) => execSync(command, { cwd: `${root}example-app`, stdio: 'pipe' });
const copy = 'example-app/node_modules/capacitor-shopify-checkout-kit';

const manifest = read('Package.swift');
run('npm run plugin:refresh');
run('npm run build');
run('npx cap sync');

if (read('Package.swift') !== manifest) throw new Error('cap sync changed the root Package.swift');
execSync('node scripts/check-package-swift.mjs', { cwd: root, stdio: 'pipe' });
if (lstatSync(root + copy).isSymbolicLink()) throw new Error(`${copy} is a symlink; is .npmrc missing?`);
if (read(`${copy}/dist/esm/web.js`) !== read('dist/esm/web.js')) throw new Error('the plugin copy is stale');
// The CLI's rewrite lands in the copy.
if (!read(`${copy}/Package.swift`).includes('path: "../@capacitor/ios"')) {
  throw new Error('the copy was not rewritten; this check no longer proves anything');
}

const checks = {
  'example-app/ios/App/CapApp-SPM/Package.swift': 'path: "../../../node_modules/capacitor-shopify-checkout-kit"',
  'example-app/android/capacitor.settings.gradle': 'node_modules/capacitor-shopify-checkout-kit/android',
  'example-app/android/app/capacitor.build.gradle': 'capacitor-shopify-checkout-kit',
  'example-app/android/app/src/main/assets/capacitor.config.json': 'checkoutkitexample',
  'example-app/ios/App/App/capacitor.config.json': 'checkoutkitexample',
};
for (const [file, text] of Object.entries(checks)) {
  if (!read(file).includes(text)) throw new Error(`${file} lacks ${text}`);
}
console.log('sync verification passed');
