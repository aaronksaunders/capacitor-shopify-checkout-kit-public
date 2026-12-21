// Runs `cap sync` on a fresh plugin copy and checks that the plugin is wired into both native
// projects, that the copy is not a symlink, and that the tracked root Package.swift is unchanged.
//
//   node scripts/verify-sync.mjs   (in demo-app/; rewrites the synced native files)
import { execSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Reads a file by repository-relative path. */
const read = (path) => readFileSync(root + path, 'utf8');
/** Runs a shell command in demo-app/; throws when it fails. */
const run = (command) => execSync(command, { cwd: `${root}demo-app`, stdio: 'pipe' });
const copy = 'demo-app/node_modules/capacitor-shopify-checkout-kit';

const manifest = read('Package.swift');
run('npm run plugin:refresh');
run('npm run build');
run('npx cap sync');

if (read('Package.swift') !== manifest) throw new Error('cap sync changed the root Package.swift');
if (lstatSync(root + copy).isSymbolicLink()) throw new Error(`${copy} is a symlink; is .npmrc missing?`);
if (read(`${copy}/dist/esm/web.js`) !== read('dist/esm/web.js')) throw new Error('the plugin copy is stale');

/** The biometric plugin the sign-in package needs, which `cap sync` must wire in too. */
const BIOMETRIC = 'capgo-capacitor-native-biometric';
if (!read('demo-app/android/app/capacitor.build.gradle').includes(BIOMETRIC)) {
  throw new Error(`demo-app/android/app/capacitor.build.gradle lacks ${BIOMETRIC}`);
}

const checks = {
  'demo-app/ios/App/CapApp-SPM/Package.swift': 'path: "../../../node_modules/capacitor-shopify-checkout-kit"',
  'demo-app/android/capacitor.settings.gradle': 'node_modules/capacitor-shopify-checkout-kit/android',
  'demo-app/android/app/capacitor.build.gradle': 'capacitor-shopify-checkout-kit',
  'demo-app/android/app/src/main/assets/capacitor.config.json': 'checkoutkitdemo',
  'demo-app/ios/App/App/capacitor.config.json': 'checkoutkitdemo',
};
for (const [file, text] of Object.entries(checks)) {
  if (!read(file).includes(text)) throw new Error(`${file} lacks ${text}`);
}
console.log('demo sync verification passed');
