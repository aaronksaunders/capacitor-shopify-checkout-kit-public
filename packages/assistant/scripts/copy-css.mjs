// Copies the React chat's stylesheet next to its compiled modules; `tsc` only emits the TypeScript.
// Run by `npm run build` (in packages/assistant).
import { copyFileSync } from 'node:fs';

copyFileSync(new URL('../src/react/styles.css', import.meta.url), new URL('../dist/react/styles.css', import.meta.url));
