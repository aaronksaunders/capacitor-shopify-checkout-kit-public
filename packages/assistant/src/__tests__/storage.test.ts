// `localStorageStorage` (src/storage.ts) in jsdom, including a browser that blocks storage.
//
//   npx vitest run src/__tests__/storage.test.ts   (in packages/assistant)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { localStorageStorage } from '../storage.js';

/** What a browser that blocks storage throws. */
const blocked = (): never => {
  throw new DOMException('The operation is insecure.', 'SecurityError');
};

/** Silences both console methods and returns how often either was used. */
function captureLogs(): () => number {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  return () => warn.mock.calls.length + error.mock.calls.length;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('localStorageStorage', () => {
  it('stores a value in window.localStorage and reads it back', async () => {
    const storage = localStorageStorage();
    await storage.set('a.cartId', 'gid://shopify/Cart/one');
    expect(window.localStorage.getItem('a.cartId')).toBe('gid://shopify/Cart/one');
    await expect(storage.get('a.cartId')).resolves.toBe('gid://shopify/Cart/one');
  });

  it('resolves null for a key that was never set', async () => {
    await expect(localStorageStorage().get('missing')).resolves.toBeNull();
  });

  it('removes the key when set to null', async () => {
    const storage = localStorageStorage();
    await storage.set('key', 'value');
    await storage.set('key', null);
    await expect(storage.get('key')).resolves.toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it('resolves null from get and logs when reading throws', async () => {
    const logged = captureLogs();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    await expect(localStorageStorage().get('key')).resolves.toBeNull();
    expect(logged()).toBeGreaterThan(0);
  });

  // The caller must know: a lost "customer attached" mark would let the cart be presented later.
  it.each([
    ['setItem', 'value'],
    ['removeItem', null],
  ] as const)('rejects from set when %s throws', async (method, value) => {
    vi.spyOn(Storage.prototype, method).mockImplementation(blocked);
    await expect(localStorageStorage().set('key', value)).rejects.toThrow('insecure');
  });

  it('logs only the error name, never its message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('gid://shopify/Cart/one?key=SECRET', 'SecurityError');
    });
    await localStorageStorage().get('key');
    const text = warn.mock.calls.flat().map(String).join(' ');
    expect(text).toContain('SecurityError');
    expect(text).not.toContain('SECRET');
  });

  it('copes with reading window.localStorage itself throwing', async () => {
    captureLogs();
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(blocked);
    const storage = localStorageStorage();
    await expect(storage.get('key')).resolves.toBeNull();
    await expect(storage.set('key', 'value')).rejects.toThrow('insecure');
  });
});
