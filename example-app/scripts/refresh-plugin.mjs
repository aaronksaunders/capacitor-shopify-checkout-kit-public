// Rebuilds the plugin and replaces the app's copy of it. `.npmrc` sets install-links=true, so npm
// copies the plugin instead of symlinking it, and a plain `npm install` keeps the old copy.
//
//   npm run plugin:refresh   (in example-app/, after `npm install` at the root)
import { execSync } from 'node:child_process';
import { existsSync, lstatSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = `${root}example-app`;
const copy = `${app}/node_modules/capacitor-shopify-checkout-kit`;
/** Runs a shell command in `cwd`, showing its output; throws when it fails. */
const run = (command, cwd) => execSync(command, { cwd, stdio: 'inherit' });

if (!existsSync(`${root}node_modules`)) {
  console.error('Run `npm install` in the repository root first.');
  process.exit(1);
}
// Without docgen, which `npm run build` uses to rewrite the root README.
run('npx tsc && npx rollup -c rollup.config.mjs', root);
rmSync(copy, { recursive: true, force: true });
// Vite's dev server would otherwise keep serving the old plugin.
rmSync(`${app}/node_modules/.vite`, { recursive: true, force: true });
run('npm install', app);
if (!existsSync(`${copy}/dist/esm/index.js`) || lstatSync(copy).isSymbolicLink()) {
  console.error(`${copy} is not a copy of the built plugin`);
  process.exit(1);
}
console.log('plugin copy refreshed');
