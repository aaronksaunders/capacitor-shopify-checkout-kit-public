// Type-checks the code of REPLACING-THE-UI.md against the built package, resolving it by name through
// its `exports`, so the guide cannot use anything that is not public. Checks every fenced block that
// follows a `<!-- check -->` line, each as a module of its own.
//
//   npm run build && npm run check:guide   (in packages/assistant)
//
// `@capacitor/preferences` is taken from the demo app, so its dependencies must be installed. Exits
// non-zero when a block does not compile or no block is found.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const guide = readFileSync(`${root}REPLACING-THE-UI.md`, 'utf8');
const blocks = [...guide.matchAll(/<!-- check -->\n```(tsx?)\n([\s\S]*?)\n```/g)];
if (blocks.length === 0) throw new Error('REPLACING-THE-UI.md has no checked code');

const dir = `${root}.guide-check`;
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir);
blocks.forEach(([, language, code], i) => writeFileSync(`${dir}/block${i}.${language}`, `${code}\nexport {};\n`));
writeFileSync(
  `${dir}/tsconfig.json`,
  JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      jsx: 'react-jsx',
      target: 'es2022',
      module: 'esnext',
      moduleResolution: 'bundler',
      lib: ['dom', 'dom.iterable', 'es2022'],
      types: [],
      skipLibCheck: true,
      // Stylesheet imports have no types of their own.
      noUncheckedSideEffectImports: false,
      paths: {
        'capacitor-shopify-checkout-kit': ['../../../dist/esm/index.d.ts'],
        '@capacitor/preferences': ['../../../demo-app/node_modules/@capacitor/preferences'],
      },
    },
    include: ['*.ts', '*.tsx'],
  }),
);
try {
  execFileSync(`${root}node_modules/.bin/tsc`, ['-p', `${dir}/tsconfig.json`], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`GUIDE_OK (${blocks.length} blocks)`);
