// Checks that the demo app installed on the iOS Simulator and the Android emulator runs the current
// web build: the installed `public/index.html` (which names the hashed bundle files) must equal
// demo-app/dist/index.html. Run after `npm run build` and installing on both devices.
//
//   node demo-app/scripts/check-installed.mjs [iosUdid] [androidSerial]
//   (defaults: the booted simulator and emulator-5554)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ID = 'io.github.aaronksaunders.checkoutkitdemo';
const [iosUdid = 'booted', serial = 'emulator-5554'] = process.argv.slice(2);
const expected = readFileSync(fileURLToPath(new URL('../dist/index.html', import.meta.url)), 'utf8');
/** Runs a command and returns its standard output. */
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();

const problems = [];

const container = run('xcrun', ['simctl', 'get_app_container', iosUdid, APP_ID, 'app']);
if (readFileSync(join(container, 'public/index.html'), 'utf8') !== expected) problems.push('ios: installed web build differs from dist');

const apkPath = run('adb', ['-s', serial, 'shell', 'pm', 'path', APP_ID]).replace(/^package:/, '').split('\n')[0];
const dir = mkdtempSync(join(tmpdir(), 'demo-apk-'));
try {
  run('adb', ['-s', serial, 'pull', apkPath, join(dir, 'base.apk')]);
  const installed = execFileSync('unzip', ['-p', join(dir, 'base.apk'), 'assets/public/index.html'], { encoding: 'utf8' });
  if (installed !== expected) problems.push('android: installed web build differs from dist');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('installed build matches on ios and android');
