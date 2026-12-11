// Screenshot check for the demo app: every screen exists for iOS and Android, in light and dark mode,
// as a real portrait PNG of device size (not an empty or truncated capture). The order confirmation
// needs a real payment, so it is required once per platform in either mode, named
// `<platform>-<mode>-10-order-confirmation.png`. `00-loading` is optional (the iOS skeleton is often
// gone before Maestro can capture it).
//
//   node demo-app/scripts/check-screenshots.mjs                 (from the repository root)
//   node demo-app/scripts/check-screenshots.mjs --skip-order    (everything but the confirmation)
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../screenshots/', import.meta.url));
const SCREENS = [
  '01-home',
  '02-product',
  '03-added-to-cart',
  '04-cart',
  '05-error-password-store',
  '06-settings',
  '07-checkout-sheet',
  '08-checkout-closed',
  '09-empty-cart',
];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const skipOrder = process.argv.includes('--skip-order');

/** Returns a problem with the PNG at `name`, or null when it is a plausible device screenshot. */
function problem(name) {
  const path = dir + name;
  if (!existsSync(path)) return `${name}: missing`;
  const bytes = readFileSync(path);
  if (bytes.length < 20_000) return `${name}: only ${bytes.length} bytes`;
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return `${name}: not a PNG`;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width < 600 || height <= width) return `${name}: ${width}x${height} is not a portrait device capture`;
  return null;
}

const problems = [];
let count = 0;
for (const platform of ['ios', 'android']) {
  for (const mode of ['light', 'dark']) {
    for (const screen of SCREENS) {
      const issue = problem(`${platform}-${mode}-${screen}.png`);
      if (issue) problems.push(issue);
      else count++;
    }
  }
  if (!skipOrder) {
    const names = ['light', 'dark'].map((mode) => `${platform}-${mode}-10-order-confirmation.png`);
    const issues = names.map(problem);
    if (issues.every(Boolean)) problems.push(`${platform}: no order confirmation (${issues.join('; ')})`);
    else count++;
  }
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`screenshot verification passed (${count} screens${skipOrder ? ', order confirmation skipped' : ''})`);
