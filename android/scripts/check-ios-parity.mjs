#!/usr/bin/env node
// Static parity check between the Android plugin, the iOS plugin and the JS contract.
//
// Default mode compares what each platform emits, read straight from the sources:
//   - event names: iOS `emit("…")` / `emitCheckout("…")` / `notifyListeners("…")` vs the Android
//     equivalents (string constants resolved);
//   - payload keys: Swift dictionary-literal keys and `payload["…"] =` assignments vs Kotlin
//     `.put("…", …)` keys.
// Android may add only the documented Android-only extras (`geolocationRequest` / `origin`), and
// every event either platform emits must be in the TS `ShopifyCheckoutKitEventName` union.
//
// `--plugin-surface` instead checks that the Android `@PluginMethod` functions, the iOS
// `CAPPluginMethod` list and the TS `ShopifyCheckoutKitPlugin` methods are the same set, and that
// the Android plugin only emits contract events.
//
// Usage (from android/): node scripts/check-ios-parity.mjs [--plugin-surface]
//   [--repo <root>] [--ios-dir <dir>] [--android-dir <dir>]
// Prints IOS_PARITY_OK / PLUGIN_SURFACE_OK on success; exits 1 with the differences otherwise.

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
/** Value of the command line option `name`, or `fallback`. */
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const repo = resolve(opt('--repo', '..'));
const iosDir = resolve(opt('--ios-dir', join(repo, 'ios/Sources/ShopifyCheckoutKitPlugin')));
const androidDir = resolve(
  opt('--android-dir', join(repo, 'android/src/main/kotlin/io/github/aaronksaunders/shopifycheckoutkit')),
);
const definitions = join(repo, 'src/definitions.ts');

/** Events and payload keys only Android emits (see definitions.ts: geolocation is Android only). */
const ANDROID_ONLY_EVENTS = new Set(['geolocationRequest']);
const ANDROID_ONLY_KEYS = new Set(['origin']);

/** Contents of every file in `dir` ending in `ext`, concatenated. */
const read = (dir, ext) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }));

/** Source without comments, so commented-out code is not counted. */
const strip = (text, lineComment) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(new RegExp(`${lineComment}.*$`, 'gm'), '');

const swift = read(iosDir, '.swift').map((f) => ({ ...f, text: strip(f.text, '//') }));
const kotlin = read(androidDir, '.kt').map((f) => ({ ...f, text: strip(f.text, '//') }));
const ts = readFileSync(definitions, 'utf8');
if (swift.length === 0) fail(`no Swift sources in ${iosDir}`);
if (kotlin.length === 0) fail(`no Kotlin sources in ${androidDir}`);

const failures = [];

/** Prints the differences and exits 1. */
function fail(message) {
  console.error(`parity check error: ${message}`);
  process.exit(1);
}

/** Distinct first capture groups of `regex` in `text`, sorted. */
const all = (files, re, group = 1) => {
  const out = new Set();
  for (const f of files) for (const m of f.text.matchAll(re)) out.add(m[group]);
  return out;
};
/** Items of `a` that are not in `b`. */
const diff = (a, b) => [...a].filter((x) => !b.has(x)).sort();
/** One line listing a set of names. */
const show = (s) => `[${[...s].sort().join(', ')}]`;

// Kotlin `const val NAME = "value"` constants, to resolve notifyListeners(CONSTANT, …).
const constants = new Map();
for (const f of kotlin) for (const m of f.text.matchAll(/const val (\w+)\s*=\s*"(\w+)"/g)) constants.set(m[1], m[2]);

/** Event names Android emits; constants are resolved, and unresolved ones are marked as such. */
function androidEvents(files) {
  const out = new Set();
  const re = /(?:\bemit(?:\?\.invoke)?|\bemitCheckout|\bnotifyListeners)\(\s*(?:"(\w+)"|([A-Z_][A-Z0-9_]*))\s*,/g;
  for (const f of files) {
    for (const m of f.text.matchAll(re)) {
      if (m[1]) out.add(m[1]);
      else if (constants.has(m[2])) out.add(constants.get(m[2]));
      else failures.push(`${f.name}: unresolved event constant ${m[2]}`);
    }
  }
  return out;
}

const contractEvents = (() => {
  const m = ts.match(/export type ShopifyCheckoutKitEventName\s*=([^;]+);/);
  if (!m) fail('ShopifyCheckoutKitEventName union not found in definitions.ts');
  return new Set([...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]));
})();

if (args.includes('--plugin-surface')) {
  const contractMethods = (() => {
    const body = ts.match(/export interface ShopifyCheckoutKitPlugin \{([\s\S]*?)\n\}/);
    if (!body) fail('ShopifyCheckoutKitPlugin interface not found in definitions.ts');
    const names = new Set([...body[1].matchAll(/^\s{2}(\w+)\(/gm)].map((x) => x[1]));
    names.delete('addListener');
    names.delete('removeAllListeners');
    return names;
  })();
  const iosMethods = all(swift, /CAPPluginMethod\(name:\s*"(\w+)"/g);
  const androidMethods = all(kotlin, /@PluginMethod\s+fun\s+(\w+)\s*\(/g);
  const pluginFile = kotlin.filter((f) => f.name === 'ShopifyCheckoutKitPlugin.kt');
  if (pluginFile.length !== 1) fail('ShopifyCheckoutKitPlugin.kt not found');
  // The plugin emits through CheckoutPresenter (preload states) as well as its own code.
  const emitterFiles = kotlin.filter((f) => ['ShopifyCheckoutKitPlugin.kt', 'CheckoutPresenter.kt'].includes(f.name));
  const pluginEvents = androidEvents(emitterFiles);
  if (pluginEvents.size === 0) failures.push('no events parsed from the plugin and CheckoutPresenter');

  console.log(`contract methods: ${show(contractMethods)}`);
  console.log(`android @PluginMethod: ${show(androidMethods)}`);
  console.log(`ios CAPPluginMethod: ${show(iosMethods)}`);
  console.log(`android plugin emits: ${show(pluginEvents)}`);
  if (contractMethods.size === 0) failures.push('no contract methods parsed');
  for (const [label, set] of [['android', androidMethods], ['ios', iosMethods]]) {
    const missing = diff(contractMethods, set);
    const extra = diff(set, contractMethods);
    if (missing.length) failures.push(`${label} missing methods: ${missing.join(', ')}`);
    if (extra.length) failures.push(`${label} extra methods: ${extra.join(', ')}`);
  }
  const offContract = diff(pluginEvents, contractEvents);
  if (offContract.length) failures.push(`android plugin emits non-contract events: ${offContract.join(', ')}`);
  if (!/@CapacitorPlugin\(name = "ShopifyCheckoutKit"\)/.test(pluginFile[0].text)) {
    failures.push('android @CapacitorPlugin name is not ShopifyCheckoutKit');
  }
  finish('PLUGIN_SURFACE_OK');
}

// Event names.
const iosEvents = all(swift, /(?:\bemit\??|\bemitCheckout|\bnotifyListeners)\(\s*"(\w+)"/g);
const andEvents = androidEvents(kotlin);
console.log(`ios events: ${show(iosEvents)}`);
console.log(`android events: ${show(andEvents)}`);
if (iosEvents.size === 0) failures.push('no iOS events parsed');
const evMissing = diff(iosEvents, andEvents);
const evExtra = diff(andEvents, iosEvents).filter((e) => !ANDROID_ONLY_EVENTS.has(e));
if (evMissing.length) failures.push(`android does not emit iOS events: ${evMissing.join(', ')}`);
if (evExtra.length) failures.push(`android emits events iOS does not: ${evExtra.join(', ')}`);
for (const [label, set] of [['ios', iosEvents], ['android', andEvents]]) {
  const off = diff(set, contractEvents);
  if (off.length) failures.push(`${label} emits non-contract events: ${off.join(', ')}`);
}

// Payload keys. Swift: `"key": value` inside dictionary literals and `payload["key"] =`.
// The colon must be followed by a value, which excludes `options["key"]` reads and `case "x":`.
const iosKeys = new Set([
  ...all(swift, /[[,]\s*"(\w+)"\s*:\s*[^\s\]]/g),
  ...all(swift, /\bpayload\["(\w+)"\]\s*=/g),
]);
const andKeys = all(kotlin, /\.put\(\s*"(\w+)"/g);
console.log(`ios payload keys: ${show(iosKeys)}`);
console.log(`android payload keys: ${show(andKeys)}`);
if (iosKeys.size === 0) failures.push('no iOS payload keys parsed');
const keyMissing = diff(iosKeys, andKeys);
const keyExtra = diff(andKeys, iosKeys).filter((k) => !ANDROID_ONLY_KEYS.has(k));
if (keyMissing.length) failures.push(`android lacks iOS payload keys: ${keyMissing.join(', ')}`);
if (keyExtra.length) failures.push(`android has payload keys iOS lacks: ${keyExtra.join(', ')}`);
finish('IOS_PARITY_OK');

/** Prints `token` when there are no failures, otherwise fails. */
function finish(token) {
  if (failures.length) {
    for (const f of failures) console.error(`FAIL ${f}`);
    process.exit(1);
  }
  console.log(token);
  process.exit(0);
}
