// What package.json promises an app that installs this package.
//
//   npx vitest run src/__tests__/package.test.ts   (in packages/biometric-sign-in)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('peer dependencies', () => {
  it('leave out the biometric plugin versions of advisory GHSA-vx5f-vmr6-32wf (before 8.3.6)', () => {
    const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'));
    expect(manifest.peerDependencies['@capgo/capacitor-native-biometric']).toBe('^8.3.6 || ^9.0.0');
  });
});
