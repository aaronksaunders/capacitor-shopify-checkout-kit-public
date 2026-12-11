/**
 * Testing knobs from the Settings screen, saved on the device with @capacitor/preferences (which
 * survives WebView storage clean-up, unlike localStorage). Every knob is off by default.
 *
 * The knobs exist only in test builds: `npm start` (Vite dev mode) or a build with
 * `VITE_ENABLE_TEST_KNOBS=true`. In any other build they are hidden and forced off, whatever was
 * saved, so a switch left on during testing can never reach a store's real buyers.
 */
import { createStore } from './store';

/** The saved settings. */
export interface Settings {
  /**
   * TESTING ONLY. Adds `channel=headless-storefronts` to checkout URLs so checkout opens on a
   * password-protected development store. Off by default, as docs/GUIDE.md requires.
   */
  devStoreWorkaround: boolean;
  /** TESTING ONLY. Shows every product in the store instead of the curated home grid (catalog.ts). */
  fullCatalog: boolean;
  /**
   * TESTING ONLY. Presents the cart's stored checkout URL without attaching the signed-in customer
   * first, to check whether a cart attached earlier still knows the customer (for example after the
   * one-hour access token has expired).
   */
  skipCustomerAttach: boolean;
}

/** Defaults for a fresh install, and the only values when the knobs are disabled. */
export const DEFAULT_SETTINGS: Settings = { devStoreWorkaround: false, fullCatalog: false, skipCustomerAttach: false };

/** Whether this build has the testing knobs (see the header). */
export const TEST_KNOBS_ENABLED = import.meta.env.DEV || import.meta.env.VITE_ENABLE_TEST_KNOBS === 'true';

/** Where settings are saved; `@capacitor/preferences` in the app, a fake in tests. */
export interface KeyValueStorage {
  /** The saved string, or `null`. */
  get(key: string): Promise<string | null>;
  /** Saves a string. */
  set(key: string, value: string): Promise<void>;
  /** Deletes a key. */
  remove(key: string): Promise<void>;
}

/** Preferences key for the settings JSON. */
const KEY = 'ridgeline.settings';

/**
 * Settings plus load and save. Unknown or broken saved data falls back to the defaults. With
 * `enabled` false (a build without the knobs), `load` keeps the defaults and `update` does nothing.
 */
export function createSettingsStore(storage: KeyValueStorage, enabled = true) {
  const store = createStore<Settings>(DEFAULT_SETTINGS);
  return {
    ...store,
    /** Reads the saved settings into the store. Call once at start-up. */
    async load(): Promise<void> {
      if (!enabled) return;
      try {
        const saved = JSON.parse((await storage.get(KEY)) ?? '{}') as Partial<Settings>;
        store.set({
          devStoreWorkaround: saved.devStoreWorkaround === true,
          fullCatalog: saved.fullCatalog === true,
          skipCustomerAttach: saved.skipCustomerAttach === true,
        });
      } catch {
        store.set(DEFAULT_SETTINGS);
      }
    },
    /** Changes one setting and saves all of them. */
    async update(patch: Partial<Settings>): Promise<void> {
      if (!enabled) return;
      store.set((previous) => ({ ...previous, ...patch }));
      await storage.set(KEY, JSON.stringify(store.get()));
    },
  };
}

/** The settings store type, for code that receives it. */
export type SettingsStore = ReturnType<typeof createSettingsStore>;
