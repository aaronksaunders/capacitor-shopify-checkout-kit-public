// Where the cart id is kept between app starts.
import { warn } from './log.js';

/** A small asynchronous string store. Capacitor apps can back it with `@capacitor/preferences`. */
export interface KeyValueStorage {
  /** The stored value, or null. */
  get(key: string): Promise<string | null>;
  /**
   * Stores `value`; null removes the key. Must reject when it could not: the "customer attached" mark
   * is saved this way, and if that fails checkout does not open and the cart is forgotten.
   */
  set(key: string, value: string | null): Promise<void>;
}

/**
 * `window.localStorage` as a `KeyValueStorage`. Where storage is blocked, missing or full, `get`
 * logs the error's name and resolves null, and `set` rejects with the error.
 */
export function localStorageStorage(): KeyValueStorage {
  // `window.localStorage` is read inside each method: where storage is blocked, the property access
  // itself throws.
  return {
    /** See `KeyValueStorage`. */
    async get(key) {
      try {
        return window.localStorage.getItem(key);
      } catch (error) {
        warn('could not read from localStorage', error);
        return null;
      }
    },
    /** See `KeyValueStorage`. */
    async set(key, value) {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    },
  };
}
