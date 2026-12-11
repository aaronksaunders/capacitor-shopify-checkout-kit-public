// Unit tests for the saved testing knobs: off by default, persisted, robust to bad data, and forced
// off in builds without the knobs. Run: npm test
import { describe, expect, it } from 'vitest';

import { memoryStorage } from '../test/fixtures';

import { DEFAULT_SETTINGS, createSettingsStore } from './settings';

describe('settings', () => {
  it('has the dev store workaround off by default', async () => {
    const settings = createSettingsStore(memoryStorage());
    await settings.load();
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toEqual({ devStoreWorkaround: false, fullCatalog: false, skipCustomerAttach: false });
  });

  it('saves and reloads a change', async () => {
    const storage = memoryStorage();
    const settings = createSettingsStore(storage);
    let changes = 0;
    settings.subscribe(() => changes++);
    await settings.update({ devStoreWorkaround: true });
    await settings.update({ fullCatalog: true });
    expect(changes).toBe(2);
    const reloaded = createSettingsStore(storage);
    await reloaded.load();
    expect(reloaded.get()).toEqual({ devStoreWorkaround: true, fullCatalog: true, skipCustomerAttach: false });
  });

  it('ignores saved knobs and changes in a build without them', async () => {
    const storage = memoryStorage({ 'ridgeline.settings': '{"devStoreWorkaround":true,"fullCatalog":true}' });
    const settings = createSettingsStore(storage, false);
    await settings.load();
    await settings.update({ devStoreWorkaround: true });
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('falls back to the defaults for broken or odd data', async () => {
    for (const saved of ['{not json', '{"devStoreWorkaround":"yes"}']) {
      const settings = createSettingsStore(memoryStorage({ 'ridgeline.settings': saved }));
      await settings.load();
      expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    }
  });
});
