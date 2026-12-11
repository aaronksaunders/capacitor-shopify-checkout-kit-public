// Rebuilds the plugin and the assistant package (packages/assistant) and replaces the demo app's
// copies of them. `.npmrc` sets install-links=true, so npm copies them instead of symlinking them (a
// symlink would let `cap sync` rewrite the repository's own Package.swift), and a plain `npm install`
// keeps the old copies. Installs the assistant package's dependencies first if it has none.
//
//   npm run plugin:refresh   (in demo-app/, after `npm install` at the root)
import { execSync } from 'node:child_process';
import { existsSync, lstatSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = `${root}demo-app`;
const copy = `${app}/node_modules/capacitor-shopify-checkout-kit`;
const assistant = `${root}packages/assistant`;
const assistantCopy = `${app}/node_modules/capacitor-shopify-assistant`;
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
rmSync(copy, { recursive: true, force: true });
rmSync(assistantCopy, { recursive: true, force: true });
// Vite's dev server would otherwise keep serving the old plugin.
rmSync(`${app}/node_modules/.vite`, { recursive: true, force: true });
run('npm install', app);
if (!existsSync(`${copy}/dist/esm/index.js`) || lstatSync(copy).isSymbolicLink()) {
  console.error(`${copy} is not a copy of the built plugin`);
  process.exit(1);
}
if (!existsSync(`${assistantCopy}/dist/index.js`) || lstatSync(assistantCopy).isSymbolicLink()) {
  console.error(`${assistantCopy} is not a copy of the built assistant package`);
  process.exit(1);
}
console.log('plugin and assistant copies refreshed');
