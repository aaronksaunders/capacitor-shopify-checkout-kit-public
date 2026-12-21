// @vitest-environment node
// Keeps README.md and docs/GUIDE.md honest: their TypeScript snippets type-check, they mention
// what users need and their links resolve. Run with `npm test`. `ts`, `typescript` and `tsx`
// blocks are compiled, and the script of each `vue` block; Vue and Angular templates are not.
// React, Vue and Angular are stubbed, so this checks the samples' use of the plugin and of
// `capacitor-shopify-checkout-kit/events`, not their use of the framework. Unused declarations are
// errors, as in a new Vite app, except in `vue` blocks, whose templates use them.
//
//
// The README of packages/biometric-sign-in has its links checked here, including the GitHub links to
// files of this repository. Its code is compiled by that package's own tests, which have its
// dependencies.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const readmePath = resolve(root, 'README.md');
const guidePath = resolve(root, 'docs/GUIDE.md');
// Hand-written part only; docgen owns the API section (and writes signatures that are not TS).
const readme = readFileSync(readmePath, 'utf8').split('<docgen-index>')[0];
const guide = readFileSync(guidePath, 'utf8');
const docs = `${readme}\n${guide}`;
const biometricPath = resolve(root, 'packages/biometric-sign-in/README.md');
const biometric = readFileSync(biometricPath, 'utf8');
/** How a document that ships in a package links to a file of this repository. */
const publicFile = 'https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/';

// The snippets define their own values; only the optional geolocation plugin and the UI frameworks,
// none of which is installed, are stubbed, with the part of their API that the guide uses.
const APP_CODE = `
declare module '@capacitor/geolocation' {
  export interface PermissionStatus { location: 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'; coarseLocation: PermissionStatus['location']; }
  export const Geolocation: { requestPermissions(): Promise<PermissionStatus> };
}
declare module '@angular/core' {
  export function Component(metadata: { [key: string]: unknown }): any;
  export interface OnDestroy { ngOnDestroy(): void }
  export function signal<T>(value: T): { (): T; set(value: T): void; update(change: (value: T) => T): void };
  export const input: { required<T>(): () => T };
}
declare module 'react' {
  export function useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
  export function useRef<T>(value: T): { current: T };
  export function useState<T>(value: T): [T, (value: T) => void];
}
declare module 'vue' {
  export function onMounted(hook: () => void): void;
  export function onUnmounted(hook: () => void): void;
  export function ref<T>(value: T): { value: T };
}
declare function defineProps<T>(): T;
declare namespace JSX {
  interface IntrinsicElements { [name: string]: any }
}
`;

/**
 * Type errors from compiling each snippet as its own module against `src/`, with the package and its
 * `/events` subpath mapped to their sources. A snippet is a string of TypeScript, or
 * `{ code, extension }` for TSX, or `{ code, name }` for a file other snippets import.
 * `allowUnused` turns off the unused local and parameter errors.
 */
function typeErrors(snippets, { allowUnused = false } = {}) {
  const files = new Map([[resolve(root, 'readme-app-code.d.ts'), APP_CODE]]);
  snippets.forEach((snippet, i) => {
    const { code, extension = 'ts', name } = typeof snippet === 'string' ? { code: snippet } : snippet;
    // Fragments that use the plugin without importing it get the import.
    const imported = code.includes("from 'capacitor-shopify-checkout-kit'") || !code.includes('ShopifyCheckoutKit.');
    const header = imported ? '' : "import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';\n";
    files.set(resolve(root, name ?? `readme-snippet-${i}.${extension}`), `${header}${code}\nexport {};\n`);
  });

  const options = {
    strict: true,
    noUnusedLocals: !allowUnused,
    noUnusedParameters: !allowUnused,
    noEmit: true,
    jsx: ts.JsxEmit.Preserve,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.dom.d.ts', 'lib.es2022.d.ts'],
    types: [],
    baseUrl: root,
    paths: {
      'capacitor-shopify-checkout-kit': ['src/index.ts'],
      'capacitor-shopify-checkout-kit/events': ['src/events.ts'],
      'capacitor-shopify-checkout-kit/analytics': ['src/analytics.ts'],
    },
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);

  const program = ts.createProgram([...files.keys()], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => `${d.file?.fileName ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
}

describe('README and user guide', () => {
  /** The bodies of the fenced blocks matched by `fence`, a pattern for the language tag. */
  const blocks = (fence) =>
    [...docs.matchAll(new RegExp('```(?:' + fence + ')\\n([\\s\\S]*?)```', 'g'))].map((match) =>
      // Blocks inside a blockquote carry a `> ` prefix on every line; strip it before compiling.
      match[1].replace(/^> ?/gm, ''),
    );
  const snippets = blocks('ts|typescript');
  const react = blocks('tsx').map((code) => ({ code, extension: 'tsx' }));
  const vue = blocks('vue').map((code) => code.match(/<script setup lang="ts">\n([\s\S]*?)<\/script>/)?.[1]);

  it('has one sample per framework, each using the events helper', () => {
    for (const sample of [...react.map(({ code }) => code), ...vue]) {
      expect(sample).toContain("from 'capacitor-shopify-checkout-kit/events'");
    }
    expect(react).toHaveLength(1);
    expect(vue).toEqual([expect.any(String)]);
    expect(snippets.filter((code) => code.includes("from '@angular/core'"))).toHaveLength(1);
  });

  it('has TypeScript snippets that type-check against the plugin', { timeout: 30_000 }, () => {
    expect(snippets.length).toBeGreaterThanOrEqual(15);
    expect(typeErrors([...snippets, ...react])).toEqual([]);
    expect(typeErrors(vue, { allowUnused: true })).toEqual([]);
  });

  it('would catch a framework sample importing a missing export', { timeout: 30_000 }, () => {
    const broken = { code: "import { nope } from 'capacitor-shopify-checkout-kit/events';\nnope();", extension: 'tsx' };
    expect(typeErrors([broken])).not.toEqual([]);
  });

  it('would catch a snippet declaring something it never uses', { timeout: 30_000 }, () => {
    expect(typeErrors(['function unused(): void {}'])).not.toEqual([]);
  });

  it('would catch a snippet using a wrong option', { timeout: 30_000 }, () => {
    expect(typeErrors(["await ShopifyCheckoutKit.present({ uri: 'x' });"])).not.toEqual([]);
  });

  it.each([
    'npm install capacitor-shopify-checkout-kit',
    'npx cap sync',
    'not affiliated',
    '| 0.3.x | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 |',
    '| 0.2.0 | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 |',
    '| 0.1.0 to 0.1.2 | 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 |',
    'minSdkVersion = 26',
    "platform :ios, '16.0'",
    'Swift Package Manager',
    'CocoaPods',
    'ACCESS_FINE_LOCATION',
    'cancelled',
    'INVALID_URL',
    'PRESENTATION_FAILED',
    'storefront_password_required',
    'channel=headless-storefronts',
    'cartCreate',
    'checkoutUrl',
    'example-app/README.md',
    'VITE_SHOPIFY_STORE_DOMAIN',
    'VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN',
    'XCTest',
    'JUnit',
    'Maestro',
  ])('mention %j', (text) => {
    expect(docs).toContain(text);
  });

  it('link from the README to the guide', () => {
    expect(readme).toContain('](docs/GUIDE.md)');
  });

  it.each([
    ['README.md', readmePath, readme],
    ['docs/GUIDE.md', guidePath, guide],
    ['packages/biometric-sign-in/README.md', biometricPath, biometric],
  ])('%s only links to files that exist', (_name, path, text) => {
    const relative = [...text.matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)/g)].map((match) => match[1]);
    const absolute = [...text.matchAll(/\]\(([^)#\s]+)/g)]
      .filter((match) => match[1].startsWith(publicFile))
      .map((match) => resolve(root, match[1].slice(publicFile.length)));
    const links = [...relative, ...absolute];
    const missing = links.filter((link) => {
      const target = resolve(dirname(path), link);
      return !ts.sys.fileExists(target) && !ts.sys.directoryExists(target);
    });

    expect(missing).toEqual([]);
  });
});
