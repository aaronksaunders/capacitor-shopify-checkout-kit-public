#!/usr/bin/env node
// Ownership gate: every file this branch changes relative to a base ref, committed or not, must lie
// under one of the allowed path prefixes. Untracked files are ignored because they are never part
// of the branch's commits.
//
// Usage (from the repository root): node android/scripts/check-owns.mjs <base-ref> <prefix>...
// Prints OWNS_OK when at least one file changed and all changed files are owned; exits 1 otherwise.

import { execFileSync } from 'node:child_process';

const [base, ...prefixes] = process.argv.slice(2);
if (!base || prefixes.length === 0) {
  console.error('usage: check-owns.mjs <base-ref> <prefix>...');
  process.exit(1);
}

/** Non-empty output lines of a git command. */
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);

const committed = git('diff', '--name-only', `${base}...HEAD`);
const uncommitted = git('diff', '--name-only', 'HEAD');
const changed = [...new Set([...committed, ...uncommitted])].sort();
const outside = changed.filter((f) => !prefixes.some((p) => f.startsWith(p)));

console.log(`changed vs ${base}: ${changed.length} file(s) (${committed.length} committed, ${uncommitted.length} uncommitted)`);
if (changed.length === 0) {
  console.error('FAIL no changes relative to base');
  process.exit(1);
}
if (outside.length > 0) {
  for (const f of outside) console.error(`FAIL outside owned paths: ${f}`);
  process.exit(1);
}
console.log('OWNS_OK');
