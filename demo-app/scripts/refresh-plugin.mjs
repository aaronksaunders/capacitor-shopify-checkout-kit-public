// Rebuilds the plugin, the assistant package (packages/assistant) and the biometric sign-in package
// (packages/biometric-sign-in) and replaces the demo app's copies of them. `.npmrc` sets
// install-links=true, so npm copies the first two instead of symlinking them (a symlink would let
// `cap sync` rewrite the repository's own Package.swift), and a plain `npm install` keeps the old
// copies. The biometric package is packed into demo-app/vendor/ (git-ignored) and installed from that
// tarball, so on a fresh clone run this (or `npm run sync`) instead of
// `npm install` in demo-app/: the tarball package.json names does not exist until it has run.
// Installs the two packages' dependencies first if they have none.
//
//   npm run plugin:refresh   (in demo-app/, after `npm install` at the root)
import { execSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = `${root}demo-app`;
const copy = `${app}/node_modules/capacitor-shopify-checkout-kit`;
const assistant = `${root}packages/assistant`;
const assistantCopy = `${app}/node_modules/capacitor-shopify-assistant`;
const biometric = `${root}packages/biometric-sign-in`;
const biometricCopy = `${app}/node_modules/capacitor-shopify-biometric-sign-in`;
const { version } = JSON.parse(readFileSync(`${biometric}/package.json`, 'utf8'));
/** The tarball `npm pack` writes, relative to demo-app/. package.json records this path. */
const tarball = `vendor/capacitor-shopify-biometric-sign-in-${version}.tgz`;
/** Runs a shell command in `cwd`, showing its output; throws when it fails. */
const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });

if (!existsSync(`${root}node_modules`)) {
  console.error('Run `npm install` in the repository root first.');
  process.exit(1);
}
// Without docgen, which `npm run build` uses to rewrite the root README.
run('npx tsc && npx rollup -c rollup.config.mjs', root);
// After the plugin: the assistant package type-checks against the plugin's declarations.
if (!existsSync(`${assistant}/node_modules`)) run('npm ci', assistant);
run('npm run build', assistant);
if (!existsSync(`${biometric}/node_modules`)) run('npm ci --legacy-peer-deps=false', biometric);
run('npm run build', biometric);
mkdirSync(`${app}/vendor`, { recursive: true });
run(`npm pack --pack-destination "${app}/vendor"`, biometric);
rmSync(copy, { recursive: true, force: true });
rmSync(biometricCopy, { recursive: true, force: true });
rmSync(assistantCopy, { recursive: true, force: true });
// Vite's dev server would otherwise keep serving the old plugin.
rmSync(`${app}/node_modules/.vite`, { recursive: true, force: true });
// Naming the tarball makes npm take its new contents instead of the integrity recorded for the last one.
run(`npm install ./${tarball}`, app);
if (!existsSync(`${copy}/dist/esm/index.js`) || lstatSync(copy).isSymbolicLink()) {
  console.error(`${copy} is not a copy of the built plugin`);
  process.exit(1);
}
if (!existsSync(`${assistantCopy}/dist/index.js`) || lstatSync(assistantCopy).isSymbolicLink()) {
  console.error(`${assistantCopy} is not a copy of the built assistant package`);
  process.exit(1);
}
if (!existsSync(`${biometricCopy}/dist/index.js`) || lstatSync(biometricCopy).isSymbolicLink()) {
  console.error(`${biometricCopy} is not a copy of the built biometric sign-in package`);
  process.exit(1);
}
console.log('plugin, assistant and biometric sign-in copies refreshed');
