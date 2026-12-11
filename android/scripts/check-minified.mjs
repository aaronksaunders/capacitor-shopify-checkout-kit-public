#!/usr/bin/env node
// Minified-build gate: reads the R8 mapping file of a release build that includes this plugin and
// checks that R8 kept, without renaming, what the plugin needs at runtime:
//   - the plugin class and every @PluginMethod (Capacitor looks them up by name),
//   - Checkout.Companion.serializer() and the CheckoutSerializer it returns (used by
//     CheckoutKitMapping; Checkout has a hand-written serializer, no generated $$serializer).
// It also refuses a stale mapping file, so it proves the build that just ran.
//
// Usage: node android/scripts/check-minified.mjs <mapping.txt> [--max-age-sec <n>]
// Prints MINIFIED_RELEASE_OK when every check passes; exits 1 otherwise.

import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const mappingPath = args[0];
const ageIdx = args.indexOf('--max-age-sec');
const maxAgeSec = ageIdx >= 0 ? Number(args[ageIdx + 1]) : 1800;
if (!mappingPath) {
  console.error('usage: check-minified.mjs <mapping.txt> [--max-age-sec <n>]');
  process.exit(1);
}

const failures = [];
const ageSec = (Date.now() - statSync(mappingPath).mtimeMs) / 1000;
if (ageSec > maxAgeSec) failures.push(`mapping file is ${Math.round(ageSec)} s old (> ${maxAgeSec} s): not from this build`);

const mapping = readFileSync(mappingPath, 'utf8');

/** Members listed under a class whose obfuscated name equals the original name. */
function keptClass(name) {
  const header = `${name} -> ${name}:`;
  const start = mapping.indexOf(`\n${header}`);
  if (start < 0) return null;
  const rest = mapping.slice(start + header.length + 1);
  const end = rest.search(/\n[^\s#]/); // R8 puts `# {...}` metadata lines inside a class block
  return end < 0 ? rest : rest.slice(0, end);
}

// @PluginMethod names, read from the plugin source so the list cannot drift.
const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '../src/main/kotlin/io/github/aaronksaunders/shopifycheckoutkit');
const pluginSrc = readFileSync(join(srcDir, 'ShopifyCheckoutKitPlugin.kt'), 'utf8');
const methods = [...pluginSrc.matchAll(/@PluginMethod\s+fun\s+(\w+)\s*\(/g)].map((m) => m[1]);
if (methods.length === 0) failures.push('no @PluginMethod functions found in the plugin source');

const plugin = 'io.github.aaronksaunders.shopifycheckoutkit.ShopifyCheckoutKitPlugin';
const pluginBody = keptClass(plugin);
if (pluginBody === null) {
  failures.push(`${plugin} renamed or removed`);
} else {
  for (const m of methods) {
    // R8 lines look like `    1:5:void present(com.getcapacitor.PluginCall):112:112 -> present`.
    if (!new RegExp(`\\bvoid ${m}\\(com\\.getcapacitor\\.PluginCall\\)(?::\\d+){0,2} -> ${m}$`, 'm').test(pluginBody)) {
      failures.push(`@PluginMethod ${m} renamed or removed`);
    }
  }
  console.log(`kept ${plugin} with @PluginMethod: ${methods.join(', ')}`);
}

const companion = keptClass('com.shopify.checkoutkit.checkout.Checkout$Companion');
if (companion === null || !/kotlinx\.serialization\.KSerializer serializer\(\)(?::\d+){0,2} -> serializer$/m.test(companion)) {
  failures.push('Checkout.Companion.serializer() renamed or removed');
}
const serializer = keptClass('com.shopify.checkoutkit.internal.protocol.CheckoutSerializer');
if (serializer === null) failures.push('internal.protocol.CheckoutSerializer renamed or removed');
if (!failures.some((f) => f.includes('erializer'))) {
  console.log('kept Checkout.Companion.serializer() and internal.protocol.CheckoutSerializer');
}

// The mapping must come from an app that actually minified (R8 renamed something).
if (!/ -> [a-z]{1,2}(\.[a-z]{1,2})*:\n/.test(mapping)) failures.push('no renamed classes: R8 does not appear to have run');

if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
console.log('MINIFIED_RELEASE_OK');
