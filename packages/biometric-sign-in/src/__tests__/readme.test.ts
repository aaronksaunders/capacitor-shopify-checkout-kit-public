// @vitest-environment node
// Type-checks the TypeScript of this package's README.md against the real types of the package's
// source, the checkout plugin's source and the installed companion plugins. Its links are checked by
// the plugin's readme test (src/__tests__/readme.test.mjs). Every ```ts block is compiled as a
// module of its own, unused declarations being errors as in a new Vite app. A block is saved under the name other blocks import it by when its fence
// says `title="x.ts"` or the text above it says "Save this as `src/x.ts`".
//
//   npx vitest run src/__tests__/readme.test.ts   (in packages/biometric-sign-in)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** The package folder. */
const root = resolve(import.meta.dirname, '../..');

/** The ```ts blocks of a document, with the file name each one is compiled as. */
function snippets(markdown: string): { name: string; code: string }[] {
  const fence = /^```(?:ts|typescript)\b([^\n]*)\n([\s\S]*?)^```/gm;
  let end = 0;
  return [...markdown.matchAll(fence)].map((match, i) => {
    const above = markdown.slice(end, match.index);
    end = match.index + match[0].length;
    const named = match[1].match(/title="([\w-]+\.ts)"/)?.[1] ?? above.match(/Save this as `src\/([\w-]+\.ts)`/)?.[1];
    return { name: named ?? `block${i}.ts`, code: match[2] };
  });
}

/** Type errors of compiling `blocks` together, as files of one app. */
function typeErrors(blocks: { name: string; code: string }[]): string[] {
  const files = new Map(blocks.map(({ name, code }) => [resolve(root, 'readme-app', name), `${code}\nexport {};\n`]));
  const options: ts.CompilerOptions = {
    strict: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.es2022.d.ts'],
    types: [],
    baseUrl: root,
    paths: {
      'capacitor-shopify-checkout-kit': ['../../src/index.ts'],
      'capacitor-shopify-biometric-sign-in': ['src/index.ts'],
    },
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, directoryExists } = host;
  host.fileExists = (name) => files.has(name) || fileExists(name);
  host.readFile = (name) => files.get(name) ?? readFile(name);
  host.directoryExists = (name) => name === resolve(root, 'readme-app') || (directoryExists?.(name) ?? true);
  const program = ts.createProgram([...files.keys()], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => `${d.file?.fileName ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
}

describe('documented code', () => {
  it('type-checks the README', { timeout: 60_000 }, () => {
    const blocks = snippets(readFileSync(resolve(root, 'README.md'), 'utf8'));
    expect(blocks.length).toBeGreaterThan(0);
    expect(typeErrors(blocks)).toEqual([]);
  });

  it('would catch a wrong option', { timeout: 60_000 }, () => {
    const code =
      "import { createBiometricSignIn } from 'capacitor-shopify-biometric-sign-in';\ncreateBiometricSignIn({ nope: 1 });";
    expect(typeErrors([{ name: 'block.ts', code }])).not.toEqual([]);
  });
});
