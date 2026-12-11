// Builds the plugin into the app's copy of it, then the sample app.
//
//   node example-app/scripts/verify-build.mjs
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const app = `${root}example-app`;
/** Runs a shell command in `cwd`; throws when it fails. */
const run = (command, cwd) => execSync(command, { cwd, stdio: 'pipe' });

try {
  if (!existsSync(`${root}node_modules`)) run('npm install --no-package-lock', root);
  run('node scripts/refresh-plugin.mjs', app);
  run('npm run build', app);
} catch (error) {
  console.error(String(error.stdout).slice(-3000), String(error.stderr).slice(-3000));
  process.exit(1);
}
if (!existsSync(`${app}/dist/index.html`)) throw new Error('dist/index.html missing');
console.log('build verification passed');
