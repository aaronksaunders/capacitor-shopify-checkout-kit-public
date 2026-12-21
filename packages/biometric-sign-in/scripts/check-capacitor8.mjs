// Checks the package against Capacitor 8. `npm install` here gives Capacitor 9, so this copies the
// package to a temporary folder, installs Capacitor 8 versions of its dev dependencies there, then
// type-checks, runs all tests, builds and loads the build.
//
//   npm run check:capacitor8   (in packages/biometric-sign-in, on Node 24)
//
// Needs the npm registry. Leaves this folder and its lockfile alone. Exits non-zero on the first
// failure.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The packages whose major version follows Capacitor's. */
const FOLLOW_CAPACITOR = [
  '@capacitor/app',
  '@capacitor/core',
  '@capacitor/preferences',
  '@capgo/capacitor-native-biometric',
];

const here = fileURLToPath(new URL('..', import.meta.url));
const repository = join(here, '../..');
const temporary = mkdtempSync(join(tmpdir(), 'biometric-cap8-'));
const copy = join(temporary, 'packages/biometric-sign-in');

/** Runs a command in the copy, showing its output. */
const run = (command, args, cwd = copy) => execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  run('npm', ['run', 'types:plugin'], here);
  cpSync(here, copy, {
    recursive: true,
    filter: (path) => !/^(node_modules|dist|coverage|package-lock\.json)($|\/)/.test(relative(here, path)),
  });
  // What the type-check and the snippet test (which compiles the copied README.md) read from the
  // rest of the repository: the plugin's source and declarations.
  for (const path of ['src', 'dist/esm']) {
    cpSync(join(repository, path), join(temporary, path), { recursive: true });
  }

  const manifest = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8'));
  for (const name of FOLLOW_CAPACITOR) manifest.devDependencies[name] = '^8.0.0';
  writeFileSync(join(copy, 'package.json'), JSON.stringify(manifest, null, 2));
  // Strict peer resolution, so a peer range that leaves Capacitor 8 out fails here.
  run('npm', ['install', '--no-package-lock', '--no-audit', '--no-fund', '--legacy-peer-deps=false']);
  // For the plugin's types and source outside the package.
  symlinkSync(join(copy, 'node_modules'), join(temporary, 'node_modules'));

  run('npx', ['--no-install', 'tsc', '-p', 'tsconfig.json', '--noEmit']);
  run('npx', ['--no-install', 'vitest', 'run']);
  run('npx', ['--no-install', 'tsc', '-p', 'tsconfig.build.json']);
  run('node', ['scripts/check-esm.mjs']);
  run('npm', ['ls', '--depth=0']);
  console.log('CAPACITOR_8_OK');
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
