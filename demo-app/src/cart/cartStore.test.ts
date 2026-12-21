// Unit tests for the cart store: restore, add, quantity changes, ordering, stale carts and preload
// notifications. Shopify is replaced by a fake client. Run: npm test
import { describe, expect, it, vi } from 'vitest';

import { StorefrontError } from '../lib/storefront';
import { makeCart, memoryStorage } from '../test/fixtures';

import { CART_ID_KEY, createCartStore } from './cartStore';
import type { CartStoreDeps } from './cartStore';

/** A fake Storefront client whose methods are all mocks. */
function fakeApi(): { [K in keyof CartStoreDeps['api']]: ReturnType<typeof vi.fn> } {
  return {
    fetchCart: vi.fn(),
    createCart: vi.fn(),
    addLines: vi.fn(),
    updateLine: vi.fn(),
    removeLines: vi.fn(),
  };
}

/** A cart store over fakes, with the fakes exposed. */
function setup(saved: Record<string, string> = {}) {
  const api = fakeApi();
  const storage = memoryStorage(saved);
  const onCartChanged = vi.fn();
  const store = createCartStore({ api: api as unknown as CartStoreDeps['api'], storage, onCartChanged });
  return { api, storage, onCartChanged, store };
}

describe('restore', () => {
  it('loads the saved cart', async () => {
    const { api, store, onCartChanged } = setup({ [CART_ID_KEY]: 'c1' });
    api.fetchCart.mockResolvedValue(makeCart('c1'));
    expect(store.get().status).toBe('restoring');
    await store.restore();
    expect(api.fetchCart).toHaveBeenCalledWith('c1');
    expect(store.get()).toMatchObject({ status: 'ready', error: null });
    expect(store.get().cart?.id).toBe('c1');
    expect(onCartChanged).toHaveBeenLastCalledWith(makeCart('c1'));
  });

  it('forgets a cart Shopify no longer has', async () => {
    const { api, store, storage } = setup({ [CART_ID_KEY]: 'gone' });
    api.fetchCart.mockResolvedValue(null);
    await store.restore();
    expect(store.get().cart).toBeNull();
    expect(storage.data.has(CART_ID_KEY)).toBe(false);
  });

  it('keeps the id and reports the error when offline, then reuses the id', async () => {
    const { api, store, storage } = setup({ [CART_ID_KEY]: 'c1' });
    api.fetchCart.mockRejectedValue(new StorefrontError('offline', 'x'));
    await store.restore();
    expect(store.get()).toMatchObject({ status: 'ready', cart: null });
    expect(store.get().error).toBeInstanceOf(StorefrontError);
    expect(storage.data.get(CART_ID_KEY)).toBe('c1');
    api.addLines.mockResolvedValue(makeCart('c1'));
    await store.add('v1');
    expect(api.addLines).toHaveBeenCalledWith('c1', 'v1', 1);
    expect(store.get().error).toBeNull();
  });

  it('becomes ready with no saved cart and sends no request', async () => {
    const { api, store } = setup();
    await store.restore();
    expect(store.get().status).toBe('ready');
    expect(api.fetchCart).not.toHaveBeenCalled();
  });
});

describe('adopt', () => {
  it('makes another cart current and saves its id, keeping the id when it cannot be fetched', async () => {
    const { api, store, storage } = setup();
    api.fetchCart.mockResolvedValueOnce(makeCart('c2'));
    await store.adopt('c2');
    expect(store.get().cart?.id).toBe('c2');
    expect(storage.data.get(CART_ID_KEY)).toBe('c2');

    api.fetchCart.mockRejectedValueOnce(new StorefrontError('offline', 'x'));
    await store.adopt('c3');
    expect(storage.data.get(CART_ID_KEY)).toBe('c3');
    expect(store.get().error).toBeInstanceOf(StorefrontError);
  });
});

describe('add', () => {
  it('creates a cart on the first add and saves its id', async () => {
    const { api, store, storage } = setup();
    api.createCart.mockResolvedValue(makeCart('c1'));
    const pending = store.add('v1', 2);
    await Promise.resolve();
    expect(store.get().addingVariantId).toBe('v1');
    await pending;
    expect(api.createCart).toHaveBeenCalledWith('v1', 2);
    expect(storage.data.get(CART_ID_KEY)).toBe('c1');
    expect(store.get().addingVariantId).toBeNull();
  });

  it('adds to the existing cart afterwards', async () => {
    const { api, store } = setup();
    api.createCart.mockResolvedValue(makeCart('c1'));
    api.addLines.mockResolvedValue(makeCart('c1', [['line-1', 2]]));
    await store.add('v1');
    await store.add('v1');
    expect(api.addLines).toHaveBeenCalledWith('c1', 'v1', 1);
    expect(store.get().cart?.totalQuantity).toBe(2);
  });

  it('starts a new cart when the saved one was already checked out', async () => {
    const { api, store, storage } = setup({ [CART_ID_KEY]: 'done' });
    api.fetchCart.mockResolvedValueOnce(makeCart('done'));
    await store.restore();
    api.addLines.mockRejectedValue(
      new StorefrontError('cart', 'x', { userMessages: ['The specified cart does not exist.'] }),
    );
    api.fetchCart.mockResolvedValueOnce(null);
    api.createCart.mockResolvedValue(makeCart('fresh'));
    await store.add('v1');
    expect(store.get().cart?.id).toBe('fresh');
    expect(storage.data.get(CART_ID_KEY)).toBe('fresh');
  });

  it('reports a cart error when the cart still exists (for example sold out)', async () => {
    const { api, store } = setup({ [CART_ID_KEY]: 'c1' });
    api.fetchCart.mockResolvedValue(makeCart('c1'));
    await store.restore();
    const soldOut = new StorefrontError('cart', 'x', { userMessages: ['Sold out'] });
    api.addLines.mockRejectedValue(soldOut);
    await expect(store.add('v1')).rejects.toBe(soldOut);
    expect(api.createCart).not.toHaveBeenCalled();
    expect(store.get().error).toBe(soldOut);
    expect(store.get().cart?.id).toBe('c1');
    store.clearError();
    expect(store.get().error).toBeNull();
  });
});

describe('quantities', () => {
  it('updates, removes at zero and marks the line busy meanwhile', async () => {
    const { api, store, onCartChanged } = setup();
    api.createCart.mockResolvedValue(makeCart('c1', [['line-1', 1]]));
    await store.add('v1');
    api.updateLine.mockResolvedValue(makeCart('c1', [['line-1', 3]]));
    const pending = store.setQuantity('line-1', 3);
    await Promise.resolve();
    expect(store.get().updatingLineIds).toEqual(['line-1']);
    await pending;
    expect(api.updateLine).toHaveBeenCalledWith('c1', 'line-1', 3);
    expect(store.get().updatingLineIds).toEqual([]);

    api.removeLines.mockResolvedValue(makeCart('c1', []));
    await store.setQuantity('line-1', 0);
    expect(api.removeLines).toHaveBeenCalledWith('c1', ['line-1']);
    // An emptied cart is reported as null, so the preload is cleared.
    expect(onCartChanged).toHaveBeenLastCalledWith(null);
  });

  it('runs changes one at a time in call order', async () => {
    const { api, store } = setup();
    api.createCart.mockResolvedValue(makeCart('c1'));
    await store.add('v1');
    const order: string[] = [];
    let release!: () => void;
    api.updateLine.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      order.push('first');
      return makeCart('c1', [['line-1', 2]]);
    });
    api.removeLines.mockImplementationOnce(async () => {
      order.push('second');
      return makeCart('c1', []);
    });
    const first = store.setQuantity('line-1', 2);
    const second = store.remove('line-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual([]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
    expect(store.get().cart?.lines).toEqual([]);
  });

  it('keeps going after a failed change', async () => {
    const { api, store } = setup();
    api.createCart.mockResolvedValue(makeCart('c1'));
    await store.add('v1');
    api.updateLine.mockRejectedValueOnce(new StorefrontError('offline', 'x'));
    await expect(store.setQuantity('line-1', 2)).rejects.toBeInstanceOf(StorefrontError);
    expect(store.get().updatingLineIds).toEqual([]);
    api.updateLine.mockResolvedValueOnce(makeCart('c1', [['line-1', 2]]));
    await store.setQuantity('line-1', 2);
    expect(store.get().cart?.totalQuantity).toBe(2);
  });

  it('rejects changes when there is no cart', async () => {
    const { store } = setup();
    await expect(store.setQuantity('line-1', 2)).rejects.toThrow('No cart');
  });
});

describe('clear', () => {
  it('forgets the cart so the next add creates a new one', async () => {
    const { api, store, storage, onCartChanged } = setup();
    api.createCart.mockResolvedValueOnce(makeCart('c1')).mockResolvedValueOnce(makeCart('c2'));
    await store.add('v1');
    await store.clear();
    expect(store.get().cart).toBeNull();
    expect(storage.data.has(CART_ID_KEY)).toBe(false);
    expect(onCartChanged).toHaveBeenLastCalledWith(null);
    await store.add('v1');
    expect(api.createCart).toHaveBeenCalledTimes(2);
  });

  it('survives a throwing onCartChanged', async () => {
    const api = fakeApi();
    api.createCart.mockResolvedValue(makeCart('c1'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createCartStore({
      api: api as unknown as CartStoreDeps['api'],
      storage: memoryStorage(),
      onCartChanged: () => {
        throw new Error('preload exploded');
      },
    });
    await expect(store.add('v1')).resolves.toMatchObject({ id: 'c1' });
    expect(warn).toHaveBeenCalled();
  });
});
