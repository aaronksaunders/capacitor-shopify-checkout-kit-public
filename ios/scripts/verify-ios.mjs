#!/usr/bin/env node
// Verification oracles for the iOS side of the plugin. Run from the repository root.
//
//   node ios/scripts/verify-ios.mjs build     npm run verify:ios succeeds with no warnings in ios/Sources
//   node ios/scripts/verify-ios.mjs test      XCTests pass on an iOS Simulator (and actually ran)
//   node ios/scripts/verify-ios.mjs coverage  line coverage >= 90% for CheckoutKitMapping.swift, CheckoutEventBridge.swift
//                                             and CheckoutPresentation.swift
//   node ios/scripts/verify-ios.mjs podlint   pod lib lint passes for the podspec
//
// Each mode prints a success-only token after every assertion passes and exits non-zero otherwise.
// Set IOS_SIM_ID (UDID) or IOS_SIM_NAME to force a simulator; otherwise the newest available iPhone
// simulator is used. The `test` and `coverage` modes also require every test in REQUIRED_TESTS to pass.
// IOS_COVERAGE_MIN / IOS_MIN_TESTS exist only for negative controls; gates run with the defaults.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCHEME = 'CapacitorShopifyCheckoutKit';
const COVERAGE_TARGETS = ['CheckoutKitMapping.swift', 'CheckoutEventBridge.swift', 'CheckoutPresentation.swift'];
// Regression tests for the review findings; each must be reported as passed, not merely compiled.
const REQUIRED_TESTS = [
  'CheckoutPresentationTests.testPresentFromTopControllerResolvesPresented',
  'CheckoutPresentationTests.testPresentWhileOpenIsIgnored',
  'CheckoutPresentationTests.testPresentWhileClosingIsIgnoredUntilDetached',
  'CheckoutPresentationTests.testTopNodeSkipsControllerBeingDismissed',
  'CheckoutPresentationTests.testDismissFromPresenterClosesControllerOnTop',
  'CheckoutPresentationTests.testStaleCheckoutIsEndedAtNextPresent',
  'CheckoutPresentationTests.testRefusedPresentationFailsWithoutEvents',
  'CheckoutPresentationTests.testDismissIsOnceOnlyWithSdkDismissal',
  'CheckoutPresentationTests.testPreloadHandleReleasedOnTerminalState',
  'CheckoutPresentationTests.testNewPreloadDetachesPreviousHandle',
  'CheckoutKitMappingPresentationTests.testCheckoutURLRejectsInvalid',
  'CheckoutKitMappingConfigurationTests.testConfigurationResultSortsAllowedMessageOrigins',
  'CheckoutKitMappingEventTests.testCheckoutPayloadFallsBackToMinimalSnapshotWhenSerializationFails',
  'CheckoutKitMappingEventTests.testCheckoutPayloadFallbackOmitsOrderWhenThereIsNone',
  'CustomerAddressTests.testDeletingTheDefaultAddressIsDefaultAddressDelete',
  'CustomerAddressTests.testTheAddressIdIsTrimmedAndTheTrimmedValueIsSent',
];
// Overridable only to run negative controls (e.g. IOS_COVERAGE_MIN=1.01 must fail).
const COVERAGE_MIN = Number(process.env.IOS_COVERAGE_MIN ?? 0.9);
const MIN_TESTS = Number(process.env.IOS_MIN_TESTS ?? 48);

/** Prints `FAIL: message` to stderr and exits 1. */
function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

/** Runs a command synchronously; returns its exit status and combined stdout+stderr. Fails if it cannot start. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error) fail(`${command} could not start: ${result.error.message}`);
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/** The last `lines` lines of `text`, for failure messages. */
function tail(text, lines = 30) {
  return text.split('\n').slice(-lines).join('\n');
}

/** Warnings and errors that point into this plugin's own Swift sources or tests. */
function ownDiagnostics(output) {
  const lines = output.split('\n').filter((line) => /\/ios\/(Sources|Tests)\/.*:\d+:\d+: (warning|error):/.test(line));
  return [...new Set(lines)];
}

/** UDID from IOS_SIM_ID, else the one simulator named IOS_SIM_NAME, else the newest available iPhone. */
function pickSimulator() {
  if (process.env.IOS_SIM_ID) return process.env.IOS_SIM_ID;
  const { status, output } = run('xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
  if (status !== 0) fail(`simctl list failed\n${tail(output)}`);
  const devices = JSON.parse(output).devices;
  if (process.env.IOS_SIM_NAME) {
    const named = Object.values(devices).flat().filter((device) => device.isAvailable && device.name === process.env.IOS_SIM_NAME);
    if (named.length !== 1) fail(`expected exactly one available simulator named ${process.env.IOS_SIM_NAME}, found ${named.length}`);
    return named[0].udid;
  }
  const runtimes = Object.keys(devices)
    .map((key) => ({ key, match: /SimRuntime\.iOS-(\d+)-(\d+)$/.exec(key) }))
    .filter(({ match }) => match)
    .sort((a, b) => Number(b.match[1]) - Number(a.match[1]) || Number(b.match[2]) - Number(a.match[2]));
  for (const { key } of runtimes) {
    const phone = devices[key].find((device) => device.isAvailable && /^iPhone/.test(device.name));
    if (phone) return phone.udid;
  }
  fail('no available iPhone simulator found');
}

/**
 * Runs the XCTest suite and asserts: TEST SUCCEEDED, no failures, at least MIN_TESTS executed, no warnings in
 * plugin sources/tests, every REQUIRED_TESTS case passed; with `coverage`, each COVERAGE_TARGETS file >= COVERAGE_MIN.
 * Returns the success token.
 */
function runTests({ coverage }) {
  const simulator = pickSimulator();
  const work = mkdtempSync(join(tmpdir(), 'verify-ios-'));
  const bundle = join(work, 'Tests.xcresult');
  try {
    const args = ['test', '-scheme', SCHEME, '-destination', `platform=iOS Simulator,id=${simulator}`, '-resultBundlePath', bundle];
    if (coverage) args.push('-enableCodeCoverage', 'YES');
    const { status, output } = run('xcodebuild', args);
    if (status !== 0 || !output.includes('** TEST SUCCEEDED **')) {
      fail(`xcodebuild test failed (exit ${status}) on ${simulator}\n${tail(output, 60)}`);
    }
    const totals = [...output.matchAll(/Executed (\d+) tests?, with (\d+) failures?/g)].map((m) => [Number(m[1]), Number(m[2])]);
    if (totals.length === 0) fail('no XCTest summary found');
    const [executed, failures] = totals.reduce((best, cur) => (cur[0] > best[0] ? cur : best));
    if (failures !== 0) fail(`${failures} test failures`);
    if (executed < MIN_TESTS) fail(`only ${executed} tests executed, expected at least ${MIN_TESTS}`);
    const diagnostics = ownDiagnostics(output);
    if (diagnostics.length) fail(`diagnostics in plugin sources/tests:\n${diagnostics.join('\n')}`);
    const missing = REQUIRED_TESTS.filter((name) => {
      const [suite, test] = name.split('.');
      return !new RegExp(`Test [Cc]ase '-\\[\\w+\\.${suite} ${test}\\]' passed`).test(output);
    });
    if (missing.length) fail(`required tests not reported as passed:\n${missing.join('\n')}`);
    console.log(`simulator ${simulator}: ${executed} tests, 0 failures, ${REQUIRED_TESTS.length} required regression tests passed`);

    if (coverage) {
      const report = run('xcrun', ['xccov', 'view', '--report', '--json', bundle]);
      if (report.status !== 0) fail(`xccov failed\n${tail(report.output)}`);
      const files = JSON.parse(report.output).targets.flatMap((target) => target.files ?? []);
      const measured = COVERAGE_TARGETS.map((name) => {
        const file = files.find((candidate) => candidate.name === name && candidate.path.includes('/ios/Sources/'));
        if (!file) fail(`${name} missing from coverage report`);
        if (!(file.executableLines > 0)) fail(`${name} has no executable lines in the report`);
        const ratio = file.coveredLines / file.executableLines;
        console.log(`${name}: ${file.coveredLines}/${file.executableLines} lines = ${(ratio * 100).toFixed(2)}%`);
        return { name, ratio };
      });
      const low = measured.filter(({ ratio }) => ratio < COVERAGE_MIN);
      if (low.length) fail(`below ${(COVERAGE_MIN * 100).toFixed(0)}%: ${low.map(({ name }) => name).join(', ')}`);
      return 'IOS_COVERAGE_GATE_PASSED';
    }
    return 'IOS_XCTEST_GATE_PASSED';
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** `npm run verify:ios` (generic iOS device build) succeeds with no plugin-source diagnostics. */
function build() {
  const { status, output } = run('npm', ['run', 'verify:ios']);
  if (status !== 0 || !output.includes('** BUILD SUCCEEDED **')) {
    fail(`npm run verify:ios failed (exit ${status})\n${tail(output, 60)}`);
  }
  const diagnostics = ownDiagnostics(output);
  if (diagnostics.length) fail(`diagnostics in plugin sources:\n${diagnostics.join('\n')}`);
  return 'IOS_BUILD_GATE_PASSED';
}

/** `pod lib lint` passes; prints remaining WARN/NOTE lines so they are visible in gate evidence. */
function podLint() {
  const { status, output } = run('pod', ['lib', 'lint', 'CapacitorShopifyCheckoutKit.podspec', '--allow-warnings', '--platforms=ios'], {
    env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
  });
  if (status !== 0 || !output.includes('CapacitorShopifyCheckoutKit passed validation.')) {
    fail(`pod lib lint failed (exit ${status})\n${tail(output, 60)}`);
  }
  for (const line of output.split('\n').filter((l) => /- (WARN|NOTE) +\| (?!.*xcodebuild)/.test(l))) {
    console.log(line.trim());
  }
  return 'IOS_PODLINT_GATE_PASSED';
}

const modes = { build, test: () => runTests({ coverage: false }), coverage: () => runTests({ coverage: true }), podlint: podLint };
const mode = modes[process.argv[2]];
if (!mode) fail(`usage: verify-ios.mjs ${Object.keys(modes).join('|')}`);
console.log(mode());
