// Every required Maestro flow exists, parses, targets the app and asserts its outcome.
//
//   node example-app/scripts/check-flows.mjs   (needs the maestro CLI; runs nothing on a device)
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Reads a file by repository-relative path. */
const read = (path) => readFileSync(root + path, 'utf8');
const problems = [];

const appId = JSON.parse(read('example-app/capacitor.config.json')).appId;
if (appId.startsWith('com.example')) problems.push('appId is still com.example.*');
const native = {
  'example-app/ios/App/App.xcodeproj/project.pbxproj': `PRODUCT_BUNDLE_IDENTIFIER = ${appId};`,
  'example-app/android/app/build.gradle': `applicationId "${appId}"`,
  [`example-app/android/app/src/main/java/${appId.replaceAll('.', '/')}/MainActivity.java`]: `package ${appId};`,
};
for (const [file, text] of Object.entries(native)) {
  if (!read(file).includes(text)) problems.push(`${file} does not use ${appId}`);
}

// Text each flow must contain, as written in the YAML.
const required = {
  'launch.yaml': ['subflows/launch.yaml', 'Load products', 'Present'],
  'configure.yaml': ['configure resolved', '"colorScheme": "dark"'],
  'invalid-url.yaml': ['present rejected', 'INVALID_URL'],
  'preload.yaml': ['preloadStateChange'],
  'checkout-fail.yaml': ['(checkoutFail|checkoutDismiss)'],
  'paste-url-checkout.yaml': ['assert-sheet.yaml', 'close-checkout.yaml', 'checkoutDismiss', 'needs-checkout-url'],
  'store-checkout.yaml': ['addToCart resolved', 'assert-sheet.yaml', 'checkoutDismiss', 'needs-store'],
  'dismiss-while-open.yaml': [
    'Present, then dismiss after 3 s',
    'subflows/enter-url.yaml',
    'assert-sheet.yaml',
    'assert-no-sheet.yaml',
    'checkoutDismiss',
    '${CHECKOUT_URL}',
    'needs-checkout-url',
  ],
  'present-twice.yaml': [
    'Present twice',
    'subflows/enter-url.yaml',
    'assert-sheet.yaml',
    'close-checkout.yaml',
    'assert-no-sheet.yaml',
    '"call": 2,.*"presented": false',
    '${CHECKOUT_URL}',
    'needs-checkout-url',
  ],
};
// Controls the flows tap must exist in the app under the same label.
const html = read('example-app/src/index.html');
for (const label of ['Present, then dismiss after 3 s', 'Present twice']) {
  if (!html.includes(`aria-label="${label}"`)) problems.push(`index.html lacks the ${label} button`);
}
const subflows = readdirSync(`${root}.maestro/subflows`).map((name) => `subflows/${name}`);
for (const name of [...Object.keys(required), ...subflows]) {
  let text;
  try {
    text = read(`.maestro/${name}`);
  } catch {
    problems.push(`missing flow ${name}`);
    continue;
  }
  if (!text.startsWith(`appId: ${appId}\n`)) problems.push(`${name} targets another appId`);
  for (const needle of required[name] ?? []) {
    if (!text.includes(needle)) problems.push(`${name} lacks ${needle}`);
  }
  const syntax = spawnSync('maestro', ['check-syntax', `${root}.maestro/${name}`], { encoding: 'utf8' });
  if (syntax.status !== 0 || !syntax.stdout.includes('OK')) {
    problems.push(`${name}: ${syntax.error?.message ?? syntax.stdout + syntax.stderr}`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('flow verification passed');
