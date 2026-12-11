#!/usr/bin/env node
// Coverage and JUnit gate for the Android plugin's JVM-testable code: CheckoutKitMapping,
// CheckoutEventListener and CheckoutPresenter. ShopifyCheckoutKitPlugin is thin glue over
// Capacitor and the SDK and is covered by the Maestro E2E flows instead.
//
// Reads the JaCoCo XML written by `./gradlew createDebugUnitTestCoverageReport` and, optionally,
// the JUnit XML results, then enforces the thresholds given on the command line. Coverage is
// counted per Kotlin source file, so lambdas and anonymous classes compiled from the file count.
//
// Usage (from android/):
//   node scripts/check-coverage.mjs [--report <xml>] [--min-lines <pct>] [--min-branches <pct>]
//     [--all-methods] [--junit <dir>] [--require-test <ClassSimpleName>]...
//
// Prints one line per measurement and `COVERAGE_GATE_OK` only when every requested check passes;
// exits 1 otherwise.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const FILES = ['CheckoutKitMapping.kt', 'CheckoutEventListener.kt', 'CheckoutPresenter.kt'];
const PACKAGE = 'io/github/aaronksaunders/shopifycheckoutkit';

const args = process.argv.slice(2);
const opts = { report: 'build/reports/coverage/test/debug/report.xml', requireTests: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  /** Returns the value following the current option, or fails. */
  const next = () => {
    if (i + 1 >= args.length) fail(`missing value for ${a}`);
    return args[++i];
  };
  if (a === '--report') opts.report = next();
  else if (a === '--min-lines') opts.minLines = Number(next());
  else if (a === '--min-branches') opts.minBranches = Number(next());
  else if (a === '--all-methods') opts.allMethods = true;
  else if (a === '--junit') opts.junit = next();
  else if (a === '--require-test') opts.requireTests.push(next());
  else fail(`unknown argument ${a}`);
}

const failures = [];

/** Prints `FAIL <message>` and exits 1. */
function fail(message) {
  console.error(`coverage gate error: ${message}`);
  process.exit(1);
}

/** Covered share as a percentage; 100 when there is nothing to cover. */
function pct(covered, missed) {
  const total = covered + missed;
  return total === 0 ? NaN : (covered * 100) / total;
}

/** JaCoCo `<counter>` elements in an XML fragment, as `{ TYPE: { missed, covered } }`. */
function counters(xml) {
  const out = {};
  for (const m of xml.matchAll(/<counter type="(\w+)" missed="(\d+)" covered="(\d+)"\/>/g)) {
    out[m[1]] = { missed: Number(m[2]), covered: Number(m[3]) };
  }
  return out;
}

const needsCoverage = opts.minLines !== undefined || opts.minBranches !== undefined || opts.allMethods;
if (needsCoverage) {
  if (!existsSync(opts.report)) fail(`JaCoCo report not found: ${opts.report}`);
  const xml = readFileSync(opts.report, 'utf8');
  const pkg = xml.match(new RegExp(`<package name="${PACKAGE}">([\\s\\S]*?)</package>`));
  if (!pkg) fail(`package ${PACKAGE} missing from report`);

  for (const file of FILES) {
    const src = pkg[1].match(new RegExp(`<sourcefile name="${file.replace('.', '\\.')}">([\\s\\S]*?)</sourcefile>`));
    if (!src) {
      failures.push(`${file}: not in coverage report`);
      continue;
    }
    // Source-file totals are the trailing counters after the per-line entries.
    const c = counters(src[1].replace(/<line [^>]*\/>/g, ''));
    for (const type of ['LINE', 'BRANCH', 'METHOD']) {
      if (!c[type]) failures.push(`${file}: no ${type} counter`);
    }
    if (!c.LINE || !c.METHOD) continue;
    const lines = pct(c.LINE.covered, c.LINE.missed);
    const branches = c.BRANCH ? pct(c.BRANCH.covered, c.BRANCH.missed) : NaN;
    const methods = pct(c.METHOD.covered, c.METHOD.missed);
    console.log(
      `${file}: lines ${lines.toFixed(1)}% (${c.LINE.covered}/${c.LINE.covered + c.LINE.missed}), ` +
        `branches ${branches.toFixed(1)}%, methods ${methods.toFixed(1)}% ` +
        `(${c.METHOD.covered}/${c.METHOD.covered + c.METHOD.missed})`,
    );
    if (opts.minLines !== undefined && !(lines >= opts.minLines)) {
      failures.push(`${file}: line coverage ${lines.toFixed(1)}% < ${opts.minLines}%`);
    }
    if (opts.minBranches !== undefined && !(branches >= opts.minBranches)) {
      failures.push(`${file}: branch coverage ${branches.toFixed(1)}% < ${opts.minBranches}%`);
    }
    if (opts.allMethods && c.METHOD.missed > 0) {
      failures.push(`${file}: ${c.METHOD.missed} method(s) never run`);
    }
  }
  if (opts.allMethods) {
    // Method names live on <class>/<method>; list uncovered ones to make failures actionable.
    for (const cls of pkg[1].matchAll(/<class name="([^"]+)" sourcefilename="([^"]+)">([\s\S]*?)<\/class>/g)) {
      if (!FILES.includes(cls[2])) continue;
      for (const m of cls[3].matchAll(/<method name="([^"]+)" desc="[^"]*"(?: line="\d+")?>([\s\S]*?)<\/method>/g)) {
        if (/<counter type="METHOD" missed="1"/.test(m[2])) console.log(`  uncovered method: ${cls[1]}.${m[1]}`);
      }
    }
  }
}

if (opts.junit) {
  if (!existsSync(opts.junit)) fail(`JUnit results not found: ${opts.junit}`);
  const files = readdirSync(opts.junit).filter((f) => f.endsWith('.xml'));
  if (files.length === 0) fail(`no JUnit XML in ${opts.junit}`);
  let tests = 0;
  let bad = 0;
  const suites = new Map();
  for (const f of files) {
    const xml = readFileSync(join(opts.junit, f), 'utf8');
    const s = xml.match(/<testsuite name="([^"]+)" tests="(\d+)" skipped="(\d+)" failures="(\d+)" errors="(\d+)"/);
    if (!s) fail(`unreadable JUnit file ${f}`);
    const [, name, t, sk, fa, er] = s;
    tests += Number(t);
    bad += Number(sk) + Number(fa) + Number(er);
    suites.set(name.split('.').pop(), Number(t));
  }
  console.log(`JUnit: ${tests} tests in ${files.length} suites, ${bad} skipped/failed/errored`);
  if (tests === 0) failures.push('JUnit: zero tests ran');
  if (bad > 0) failures.push(`JUnit: ${bad} skipped/failed/errored`);
  for (const name of opts.requireTests) {
    const count = suites.get(name);
    if (!count) failures.push(`JUnit: required suite ${name} missing or empty`);
    else console.log(`JUnit: ${name} ran ${count} tests`);
  }
}

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL ${f}`);
  process.exit(1);
}
console.log('COVERAGE_GATE_OK');
