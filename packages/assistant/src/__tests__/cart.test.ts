// @vitest-environment node
//
// The cart controller (src/cart.ts): creating and changing the cart, recovering from a cart Shopify
// no longer has, saving it across restarts, ordering concurrent changes, the customer-attached flag
// and subscribers. Uses a mocked `StorefrontCartApi` and in-memory storage; the last block joins the
// real Storefront client to a fake `fetch`.
//
//   npx vitest run src/__tests__/cart.test.ts   (in packages/assistant)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCartController } from '../cart.js';
import type { Cart, CartController } from '../cart.js';
import { StorefrontError, createStorefrontCartApi } from '../storefront.js';
import {
  TOKEN,
  deferred,
  fakeCartApi,
  fakeFetch,
  fixture,
  flush,
  jsonResponse,
  makeCart,
  memoryStorage,
} from './fake-storefront.js';

/** Storage key of the cart id with the default prefix. */
const ID_KEY = 'shopify-assistant.cartId';
/** Storage key of the attached flag with the default prefix. */
const ATTACHED_KEY = 'shopify-assistant.customerAttached';
/** The first cart. */
const ONE = makeCart();
/** A different cart. */
const TWO = makeCart({ id: 'gid://shopify/Cart/two', checkoutUrl: 'https://example.myshopify.com/cart/c/two' });

/** The lines argument for `quantity` units of variant `id`. */
const lines = (id: number, quantity: number) => [{ merchandiseId: `gid://shopify/ProductVariant/${id}`, quantity }];

/** The error Shopify's refusal of a change becomes. */
const userError = (): StorefrontError => new StorefrontError('user_error', 'Shopify refused the change');
/** The error a lost connection becomes. */
const offline = (): StorefrontError => new StorefrontError('network', 'offline');

/** The mocked API of the current test. */
let api: ReturnType<typeof fakeCartApi>;
/** The storage of the current test. */
let storage: ReturnType<typeof memoryStorage>;

/** A controller over the current API and storage. */
const controller = (): CartController => createCartController({ api, storage });

/** A controller that already holds cart `ONE`. */
async function withCart(): Promise<CartController> {
  api.createCart.mockResolvedValueOnce(ONE);
  const cart = controller();
  await cart.add(1, 1);
  api.createCart.mockClear();
  return cart;
}

beforeEach(() => {
  api = fakeCartApi();
  storage = memoryStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('add', () => {
  it('starts with no cart and makes no request', () => {
    const cart = controller();
    expect(cart.get()).toBeNull();
    expect(cart.isCustomerAttached()).toBe(false);
    for (const method of Object.values(api)) expect(method).not.toHaveBeenCalled();
  });

  it('creates the cart on the first add and saves its id', async () => {
    api.createCart.mockResolvedValueOnce(ONE);
    const cart = controller();
    await expect(cart.add(44713213985049, 2)).resolves.toEqual(ONE);
    expect(api.createCart).toHaveBeenCalledExactlyOnceWith(lines(44713213985049, 2));
    expect(cart.get()).toEqual(ONE);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('saves under the prefix it is given', async () => {
    api.createCart.mockResolvedValueOnce(ONE);
    const cart = createCartController({ api, storage, storageKeyPrefix: 'shop.assistant' });
    await cart.add(1, 1);
    await cart.markCustomerAttached(ONE.id);
    expect(storage.entries()).toEqual({ 'shop.assistant.cartId': ONE.id, 'shop.assistant.customerAttached': '1' });
  });

  it('adds lines to the existing cart after that', async () => {
    const cart = await withCart();
    const bigger = makeCart({ totalQuantity: 4 });
    api.addLines.mockResolvedValueOnce(bigger);
    await expect(cart.add(2, 3)).resolves.toEqual(bigger);
    expect(api.addLines).toHaveBeenCalledExactlyOnceWith(ONE.id, lines(2, 3));
    expect(api.createCart).not.toHaveBeenCalled();
    expect(cart.get()).toEqual(bigger);
  });

  it('keeps nothing when creating the cart fails', async () => {
    const error = offline();
    api.createCart.mockRejectedValueOnce(error);
    const cart = controller();
    await expect(cart.add(1, 1)).rejects.toBe(error);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });

  it('creates a new cart once when Shopify no longer has the old one', async () => {
    const cart = await withCart();
    await cart.markCustomerAttached(ONE.id);
    api.addLines.mockRejectedValueOnce(userError());
    api.fetchCart.mockResolvedValueOnce(null);
    api.createCart.mockResolvedValueOnce(TWO);
    await expect(cart.add(2, 1)).resolves.toEqual(TWO);
    expect(api.fetchCart).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(api.createCart).toHaveBeenCalledExactlyOnceWith(lines(2, 1));
    expect(cart.get()).toEqual(TWO);
    // The new cart has no customer on it.
    expect(cart.isCustomerAttached()).toBe(false);
    expect(storage.entries()).toEqual({ [ID_KEY]: TWO.id });
  });

  it('does not try a second time when the replacement cart is refused too', async () => {
    const cart = await withCart();
    const error = userError();
    api.addLines.mockRejectedValueOnce(userError());
    api.fetchCart.mockResolvedValueOnce(null);
    api.createCart.mockRejectedValueOnce(error);
    await expect(cart.add(2, 1)).rejects.toBe(error);
    expect(api.createCart).toHaveBeenCalledOnce();
  });

  it('rethrows a user error when the cart still exists', async () => {
    const cart = await withCart();
    const error = userError();
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockResolvedValueOnce(ONE);
    await expect(cart.add(2, 1)).rejects.toBe(error);
    expect(api.createCart).not.toHaveBeenCalled();
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('keeps the cart when it cannot check whether the cart still exists', async () => {
    const cart = await withCart();
    api.addLines.mockRejectedValueOnce(userError());
    api.fetchCart.mockRejectedValueOnce(offline());
    await expect(cart.add(2, 1)).rejects.toBeInstanceOf(StorefrontError);
    expect(api.createCart).not.toHaveBeenCalled();
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it.each(['not_configured', 'http', 'graphql'] as const)(
    'rethrows a %s failure without looking for the cart',
    async (code) => {
      const cart = await withCart();
      const error = new StorefrontError(code, 'failed');
      api.addLines.mockRejectedValueOnce(error);
      await expect(cart.add(2, 1)).rejects.toBe(error);
      expect(api.fetchCart).not.toHaveBeenCalled();
      expect(api.createCart).not.toHaveBeenCalled();
      expect(cart.get()).toEqual(ONE);
    },
  );

  it.each([
    [1, 0],
    [1, -1],
    [1, 1.5],
    [1, Number.NaN],
    [1, 2147483648],
    [-1, 1],
    [0, 1],
    [1.5, 1],
  ])('throws RangeError for variant %d, quantity %d, without a request', async (variantId, quantity) => {
    await expect(controller().add(variantId, quantity)).rejects.toThrow(RangeError);
    for (const method of Object.values(api)) expect(method).not.toHaveBeenCalled();
  });

  it('accepts the largest quantity GraphQL can carry', async () => {
    api.createCart.mockResolvedValueOnce(ONE);
    await controller().add(1, 2147483647);
    expect(api.createCart).toHaveBeenCalledWith(lines(1, 2147483647));
  });
});

describe('setQuantity', () => {
  it('updates the line', async () => {
    const cart = await withCart();
    const updated = makeCart({ totalQuantity: 5 });
    api.updateLine.mockResolvedValueOnce(updated);
    await expect(cart.setQuantity('line-1', 5)).resolves.toEqual(updated);
    expect(api.updateLine).toHaveBeenCalledExactlyOnceWith(ONE.id, 'line-1', 5);
    expect(cart.get()).toEqual(updated);
  });

  it('removes the line for 0 and keeps the emptied cart', async () => {
    const cart = await withCart();
    const empty = makeCart({ totalQuantity: 0, subtotal: '0.0', lines: [] });
    api.removeLines.mockResolvedValueOnce(empty);
    await expect(cart.setQuantity('line-1', 0)).resolves.toEqual(empty);
    expect(api.removeLines).toHaveBeenCalledExactlyOnceWith(ONE.id, ['line-1']);
    expect(api.updateLine).not.toHaveBeenCalled();
    expect(cart.get()).toEqual(empty);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it.each([-1, 1.5, Number.NaN, 2147483648])(
    'throws RangeError for quantity %d, without a request',
    async (quantity) => {
      const cart = await withCart();
      await expect(cart.setQuantity('line-1', quantity)).rejects.toThrow(RangeError);
      expect(api.updateLine).not.toHaveBeenCalled();
      expect(api.removeLines).not.toHaveBeenCalled();
    },
  );

  it('rejects without a request when there is no cart', async () => {
    await expect(controller().setQuantity('line-1', 1)).rejects.toThrow(Error);
    expect(api.updateLine).not.toHaveBeenCalled();
  });

  it('rejects with the failure and keeps the cart', async () => {
    const cart = await withCart();
    const error = offline();
    api.updateLine.mockRejectedValueOnce(error);
    await expect(cart.setQuantity('line-1', 2)).rejects.toBe(error);
    expect(cart.get()).toEqual(ONE);
  });
});

describe('restore', () => {
  it('resolves null without a request when nothing was saved', async () => {
    await expect(controller().restore()).resolves.toBeNull();
    expect(api.fetchCart).not.toHaveBeenCalled();
  });

  it('brings back the cart and its attached flag after a restart', async () => {
    const before = await withCart();
    await before.markCustomerAttached(ONE.id);
    const after = controller();
    api.fetchCart.mockResolvedValueOnce(ONE);
    await expect(after.restore()).resolves.toEqual(ONE);
    expect(api.fetchCart).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(after.get()).toEqual(ONE);
    expect(after.isCustomerAttached()).toBe(true);
  });

  it('forgets a cart Shopify no longer has', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id, [ATTACHED_KEY]: '1' });
    api.fetchCart.mockResolvedValueOnce(null);
    const cart = controller();
    await expect(cart.restore()).resolves.toBeNull();
    expect(cart.get()).toBeNull();
    expect(cart.isCustomerAttached()).toBe(false);
    expect(storage.entries()).toEqual({});
  });

  it.each(['network', 'timeout', 'http', 'graphql', 'bad_response'] as const)(
    'keeps the saved id and resolves null on a %s error',
    async (code) => {
      storage = memoryStorage({ [ID_KEY]: ONE.id });
      api.fetchCart.mockRejectedValueOnce(new StorefrontError(code, 'failed'));
      const cart = controller();
      await expect(cart.restore()).resolves.toBeNull();
      expect(cart.get()).toBeNull();
      expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
    },
  );

  it('still knows the saved cart is attached when it could not be fetched', async () => {
    // Signing out while offline must still forget a cart that carries the customer's details.
    storage = memoryStorage({ [ID_KEY]: ONE.id, [ATTACHED_KEY]: '1' });
    api.fetchCart.mockRejectedValueOnce(offline());
    const cart = controller();
    await cart.restore();
    expect(cart.isCustomerAttached()).toBe(true);
    await cart.clear();
    expect(storage.entries()).toEqual({});
  });

  it('adds to the saved cart after an offline start', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    api.fetchCart.mockRejectedValueOnce(offline());
    api.addLines.mockResolvedValueOnce(ONE);
    const cart = controller();
    await cart.restore();
    await cart.add(2, 1);
    expect(api.addLines).toHaveBeenCalledExactlyOnceWith(ONE.id, lines(2, 1));
    expect(api.createCart).not.toHaveBeenCalled();
  });

  it('never rejects, even when storage fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(storage, 'get').mockRejectedValue(new Error('blocked'));
    await expect(controller().restore()).resolves.toBeNull();
  });

  it('finishes before an add that was called while it was running', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    const fetching = deferred<Cart | null>();
    api.fetchCart.mockReturnValueOnce(fetching.promise);
    api.addLines.mockResolvedValueOnce(ONE);
    const cart = controller();
    const restored = cart.restore();
    const added = cart.add(2, 1);
    await flush();
    expect(api.addLines).not.toHaveBeenCalled();
    fetching.resolve(ONE);
    await Promise.all([restored, added]);
    expect(api.addLines).toHaveBeenCalledOnce();
    expect(api.createCart).not.toHaveBeenCalled();
  });
});

describe('refresh', () => {
  it('resolves null without a request when there is no cart', async () => {
    await expect(controller().refresh()).resolves.toBeNull();
    expect(api.fetchCart).not.toHaveBeenCalled();
  });

  it('fetches the current cart again', async () => {
    const cart = await withCart();
    const newer = makeCart({ totalQuantity: 7 });
    api.fetchCart.mockResolvedValueOnce(newer);
    await expect(cart.refresh()).resolves.toEqual(newer);
    expect(api.fetchCart).toHaveBeenCalledExactlyOnceWith(ONE.id);
    expect(cart.get()).toEqual(newer);
  });

  it('forgets a cart Shopify no longer has and tells subscribers', async () => {
    const cart = await withCart();
    const seen = vi.fn();
    cart.subscribe(seen);
    api.fetchCart.mockResolvedValueOnce(null);
    await expect(cart.refresh()).resolves.toBeNull();
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
    expect(seen).toHaveBeenLastCalledWith(null);
  });

  it('keeps the cart and resolves null when offline', async () => {
    const cart = await withCart();
    api.fetchCart.mockRejectedValueOnce(offline());
    await expect(cart.refresh()).resolves.toBeNull();
    expect(cart.get()).toEqual(ONE);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });
});

describe('order of changes', () => {
  it('runs concurrent adds one at a time in call order', async () => {
    const first = deferred<Cart>();
    const second = deferred<Cart>();
    const third = deferred<Cart>();
    api.createCart.mockReturnValueOnce(first.promise);
    api.addLines.mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
    const cart = controller();
    const all = Promise.all([cart.add(1, 1), cart.add(2, 1), cart.add(3, 1)]);

    await flush();
    expect(api.createCart).toHaveBeenCalledExactlyOnceWith(lines(1, 1));
    expect(api.addLines).not.toHaveBeenCalled();

    first.resolve(ONE);
    await flush();
    expect(api.addLines).toHaveBeenCalledExactlyOnceWith(ONE.id, lines(2, 1));

    second.resolve(makeCart({ totalQuantity: 2 }));
    await flush();
    expect(api.addLines).toHaveBeenCalledTimes(2);
    expect(api.addLines).toHaveBeenLastCalledWith(ONE.id, lines(3, 1));

    third.resolve(makeCart({ totalQuantity: 3 }));
    expect((await all).map((result) => result.totalQuantity)).toEqual([1, 2, 3]);
    expect(cart.get()?.totalQuantity).toBe(3);
  });

  it('goes on after a rejected change', async () => {
    api.createCart.mockRejectedValueOnce(offline()).mockResolvedValueOnce(ONE);
    const cart = controller();
    const failed = cart.add(1, 1);
    const succeeded = cart.add(2, 1);
    await expect(failed).rejects.toBeInstanceOf(StorefrontError);
    await expect(succeeded).resolves.toEqual(ONE);
  });

  it('clears after an add that was already running, so the cart stays cleared', async () => {
    const creating = deferred<Cart>();
    api.createCart.mockReturnValueOnce(creating.promise);
    const cart = controller();
    const added = cart.add(1, 1);
    const cleared = cart.clear();
    await flush();
    creating.resolve(ONE);
    await Promise.all([added, cleared]);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });
});

describe('clear and the attached flag', () => {
  it('saves that the customer was attached', async () => {
    const cart = await withCart();
    await cart.markCustomerAttached(ONE.id);
    expect(cart.isCustomerAttached()).toBe(true);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id, [ATTACHED_KEY]: '1' });
  });

  it('ignores a mark for another cart', async () => {
    const cart = await withCart();
    await cart.markCustomerAttached(TWO.id);
    expect(cart.isCustomerAttached()).toBe(false);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('ignores a mark when there is no cart', async () => {
    const cart = controller();
    await cart.markCustomerAttached(ONE.id);
    expect(cart.isCustomerAttached()).toBe(false);
    expect(storage.entries()).toEqual({});
  });

  it('forgets the cart when the mark cannot be saved, so it does not look anonymous after a restart', async () => {
    const cart = await withCart();
    const seen = vi.fn();
    cart.subscribe(seen);
    const full = new Error('storage full');
    const set = storage.set;
    storage.set = async (key, value) => {
      if (key === ATTACHED_KEY && value !== null) throw full;
      await set(key, value);
    };

    await expect(cart.markCustomerAttached(ONE.id)).rejects.toBe(full);

    expect(cart.get()).toBeNull();
    expect(cart.isCustomerAttached()).toBe(false);
    expect(seen).toHaveBeenLastCalledWith(null);
    expect(storage.entries()).toEqual({});
    await expect(controller().savedCartId()).resolves.toBeNull();
  });

  it('rejects with the first error when the cart cannot be removed from storage either', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cart = await withCart();
    const full = new Error('storage full');
    storage.set = vi.fn().mockRejectedValueOnce(full).mockRejectedValue(new Error('storage gone'));

    await expect(cart.markCustomerAttached(ONE.id)).rejects.toBe(full);

    expect(cart.get()).toBeNull();
  });

  it('removes both keys, and the next add starts a new cart', async () => {
    const cart = await withCart();
    await cart.markCustomerAttached(ONE.id);
    await cart.clear();
    expect(cart.get()).toBeNull();
    expect(cart.isCustomerAttached()).toBe(false);
    expect(storage.entries()).toEqual({});
    api.createCart.mockResolvedValueOnce(TWO);
    await expect(cart.add(1, 1)).resolves.toEqual(TWO);
    expect(api.addLines).not.toHaveBeenCalled();
  });
});

describe('subscribe', () => {
  it('calls the subscriber after each change with the new cart', async () => {
    const cart = controller();
    const seen = vi.fn();
    cart.subscribe(seen);
    const bigger = makeCart({ totalQuantity: 2 });
    const updated = makeCart({ totalQuantity: 4 });
    api.createCart.mockResolvedValueOnce(ONE);
    api.addLines.mockResolvedValueOnce(bigger);
    api.updateLine.mockResolvedValueOnce(updated);
    await cart.add(1, 1);
    expect(seen).toHaveBeenLastCalledWith(ONE);
    await cart.add(1, 1);
    expect(seen).toHaveBeenLastCalledWith(bigger);
    await cart.setQuantity('line-1', 4);
    expect(seen).toHaveBeenLastCalledWith(updated);
    await cart.clear();
    expect(seen).toHaveBeenLastCalledWith(null);
    expect(seen).toHaveBeenCalledTimes(4);
  });

  it('calls the subscriber when a saved cart is restored', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    api.fetchCart.mockResolvedValueOnce(ONE);
    const cart = controller();
    const seen = vi.fn();
    cart.subscribe(seen);
    await cart.restore();
    expect(seen).toHaveBeenCalledExactlyOnceWith(ONE);
  });

  it('logs a throwing subscriber and still calls the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    api.createCart.mockResolvedValueOnce(ONE);
    const cart = controller();
    cart.subscribe(() => {
      throw new Error('subscriber broke');
    });
    const seen = vi.fn();
    cart.subscribe(seen);
    await expect(cart.add(1, 1)).resolves.toEqual(ONE);
    expect(seen).toHaveBeenCalledExactlyOnceWith(ONE);
    expect(warn.mock.calls.length + error.mock.calls.length).toBeGreaterThan(0);
  });

  it('stops calling after unsubscribe', async () => {
    const cart = await withCart();
    const seen = vi.fn();
    const unsubscribe = cart.subscribe(seen);
    unsubscribe();
    await cart.clear();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('with the Storefront client', () => {
  it('sends a ProductVariant GID, then recreates a cart Shopify no longer has', async () => {
    const { fetch, requests } = fakeFetch(
      jsonResponse(fixture('cart-create')),
      jsonResponse(fixture('cart-user-error')),
      jsonResponse(fixture('cart-not-found')),
      jsonResponse(fixture('cart-create')),
    );
    const real = createStorefrontCartApi({ storeDomain: 'example.myshopify.com', storefrontAccessToken: TOKEN, fetch });
    const cart = createCartController({ api: real, storage });
    await cart.add(44713213985049, 1);
    await cart.add(44713213985049, 1);
    expect(requests.map((request) => /cartCreate|cartLinesAdd/.exec(request.query)?.[0] ?? 'cart')).toEqual([
      'cartCreate',
      'cartLinesAdd',
      'cart',
      'cartCreate',
    ]);
    expect(JSON.stringify(requests[0].variables)).toContain(
      '"merchandiseId":"gid://shopify/ProductVariant/44713213985049"',
    );
    expect(cart.get()?.totalQuantity).toBe(1);
  });
});

describe('an add whose reply was lost', () => {
  /** `ONE` with `quantity` units of its only variant. */
  const holding = (quantity: number): Cart =>
    makeCart({ totalQuantity: quantity, lines: [{ ...ONE.lines[0], quantity }] });
  /** The variant in `ONE`. */
  const VARIANT = ONE.lines[0].variantId;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each(['timeout', 'network', 'bad_response'] as const)(
    'succeeds when the cart shows the units after a %s error',
    async (code) => {
      const cart = await withCart();
      api.addLines.mockRejectedValueOnce(new StorefrontError(code, 'failed'));
      api.fetchCart.mockResolvedValueOnce(holding(3));
      await expect(cart.add(VARIANT, 2)).resolves.toEqual(holding(3));
      expect(api.addLines).toHaveBeenCalledOnce();
      expect(cart.get()).toEqual(holding(3));
    },
  );

  it('counts a variant that was not in the cart before', async () => {
    const cart = await withCart();
    const both = makeCart({ totalQuantity: 2, lines: [ONE.lines[0], { ...ONE.lines[0], id: 'line-2', variantId: 2 }] });
    api.addLines.mockRejectedValueOnce(offline());
    api.fetchCart.mockResolvedValueOnce(both);
    await expect(cart.add(2, 1)).resolves.toEqual(both);
  });

  it('fails with the original error when the cart shows it was not applied', async () => {
    const cart = await withCart();
    const error = offline();
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockResolvedValueOnce(holding(1));
    await expect(cart.add(VARIANT, 1)).rejects.toBe(error);
    expect(cart.get()).toEqual(holding(1));
  });

  it('fails with the original error and keeps the cart when it cannot be fetched', async () => {
    const cart = await withCart();
    const error = new StorefrontError('timeout', 'slow');
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockRejectedValueOnce(offline());
    await expect(cart.add(VARIANT, 1)).rejects.toBe(error);
    expect(cart.get()).toEqual(ONE);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('forgets a cart that turns out to be gone, without making a new one', async () => {
    const cart = await withCart();
    const error = offline();
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockResolvedValueOnce(null);
    await expect(cart.add(VARIANT, 1)).rejects.toBe(error);
    expect(cart.get()).toBeNull();
    expect(api.createCart).not.toHaveBeenCalled();
  });

  it('does not claim success without knowing what the cart held before', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    const cart = controller();
    const error = offline();
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockResolvedValueOnce(holding(1));
    await expect(cart.add(VARIANT, 1)).rejects.toBe(error);
    expect(cart.get()).toEqual(holding(1));
  });

  it('does not credit a later add with the units of one whose outcome stayed unknown', async () => {
    const cart = await withCart();
    api.addLines.mockRejectedValueOnce(offline());
    api.fetchCart.mockRejectedValueOnce(offline());
    await expect(cart.add(VARIANT, 1)).rejects.toThrow();
    // The first add had been applied; the second one is not.
    const error = offline();
    api.addLines.mockRejectedValueOnce(error);
    api.fetchCart.mockResolvedValueOnce(holding(2));
    await expect(cart.add(VARIANT, 1)).rejects.toBe(error);
  });
});

describe('clear with an expected id', () => {
  it('forgets that cart and says so', async () => {
    const cart = await withCart();
    await expect(cart.clear(ONE.id)).resolves.toBe(true);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });

  it('keeps any other cart', async () => {
    const cart = await withCart();
    await expect(cart.clear(TWO.id)).resolves.toBe(false);
    expect(cart.get()).toEqual(ONE);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('looks at the cart after the changes queued before it', async () => {
    const cart = await withCart();
    api.addLines.mockRejectedValueOnce(userError());
    api.fetchCart.mockResolvedValueOnce(null);
    api.createCart.mockResolvedValueOnce(TWO);
    const adding = cart.add(2, 1);
    await expect(cart.clear(ONE.id)).resolves.toBe(false);
    await adding;
    expect(cart.get()).toEqual(TWO);
  });

  it('loads the saved id first', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    await expect(controller().clear(ONE.id)).resolves.toBe(true);
    expect(storage.entries()).toEqual({});
  });
});

describe('logs', () => {
  /** Shopify's messages can quote the cart id, whose key is a secret. */
  const leaky = (): StorefrontError => new StorefrontError('graphql', 'Bad cart gid://shopify/Cart/one?key=SECRET');

  /** Silences `console.warn` and returns everything it was given, errors included. */
  function capture(): () => string {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    return () =>
      warn.mock.calls
        .flat()
        .map((value) => (value instanceof Error ? `${value.message} ${value.stack}` : String(value)))
        .join(' ');
  }

  it('name only the code when the cart cannot be fetched', async () => {
    const logged = capture();
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    api.fetchCart.mockRejectedValueOnce(leaky());
    await controller().restore();
    expect(logged()).toContain('graphql');
    expect(logged()).not.toContain('SECRET');
  });

  it('name only the error when storage or a subscriber fails', async () => {
    const logged = capture();
    vi.spyOn(storage, 'set').mockRejectedValue(leaky());
    api.createCart.mockResolvedValueOnce(ONE);
    const cart = controller();
    cart.subscribe(() => {
      throw leaky();
    });
    await cart.add(1, 1);
    vi.spyOn(storage, 'get').mockRejectedValue(leaky());
    await createCartController({ api, storage }).savedCartId();
    expect(logged()).toContain('graphql');
    expect(logged()).not.toContain('SECRET');
  });
});

describe('an add that stock cut short', () => {
  /** The variant in `ONE`. */
  const VARIANT = ONE.lines[0].variantId;
  /** `ONE` with `quantity` units of its only variant; 0 leaves no line, as the client does. */
  const holding = (quantity: number): Cart =>
    makeCart({ totalQuantity: quantity, lines: quantity ? [{ ...ONE.lines[0], quantity }] : [] });
  /** `cart` as returned with a warning of this code. */
  const warned = (cart: Cart, code = 'MERCHANDISE_NOT_ENOUGH_STOCK'): Cart => ({
    ...cart,
    warnings: [{ code, message: 'stock' }],
  });
  /** The code `promise` rejects with. */
  const rejectsOutOfStock = (promise: Promise<unknown>) =>
    expect(promise).rejects.toMatchObject({ name: 'StorefrontError', code: 'out_of_stock' });

  it('rejects when the first add is sold out, keeping the empty cart', async () => {
    const empty = warned(holding(0), 'MERCHANDISE_OUT_OF_STOCK');
    api.createCart.mockResolvedValueOnce(empty);
    const cart = controller();
    const seen = vi.fn();
    cart.subscribe(seen);
    await rejectsOutOfStock(cart.add(VARIANT, 1));
    expect(cart.get()).toEqual(empty);
    expect(seen).toHaveBeenCalledExactlyOnceWith(empty);
    expect(storage.entries()).toEqual({ [ID_KEY]: ONE.id });
  });

  it('rejects when the cart already holds all there is', async () => {
    const cart = await withCart();
    api.addLines.mockResolvedValueOnce(warned(holding(1)));
    await rejectsOutOfStock(cart.add(VARIANT, 1));
    expect(cart.get()?.totalQuantity).toBe(1);
  });

  it('rejects when a sold-out variant is added to a cart with other things in it', async () => {
    const cart = await withCart();
    api.addLines.mockResolvedValueOnce(warned(holding(1), 'MERCHANDISE_OUT_OF_STOCK'));
    await rejectsOutOfStock(cart.add(2, 1));
  });

  it('resolves when only some of the units were added', async () => {
    const cart = await withCart();
    api.addLines.mockResolvedValueOnce(warned(holding(50)));
    await expect(cart.add(VARIANT, 5000)).resolves.toEqual(warned(holding(50)));
  });

  it('resolves when the first add is capped', async () => {
    api.createCart.mockResolvedValueOnce(warned(holding(50)));
    await expect(controller().add(VARIANT, 5000)).resolves.toEqual(warned(holding(50)));
  });

  it('resolves when the warning is about another line', async () => {
    const cart = await withCart();
    const both = warned(
      makeCart({ totalQuantity: 2, lines: [ONE.lines[0], { ...ONE.lines[0], id: 'line-2', variantId: 2 }] }),
      'MERCHANDISE_OUT_OF_STOCK',
    );
    api.addLines.mockResolvedValueOnce(both);
    await expect(cart.add(2, 1)).resolves.toEqual(both);
  });

  it('resolves for a warning that is not about stock', async () => {
    const cart = await withCart();
    api.addLines.mockResolvedValueOnce(warned(holding(1), 'DISCOUNT_NOT_FOUND'));
    await expect(cart.add(2, 1)).resolves.toBeDefined();
  });

  it('does not claim success without knowing what the cart held before', async () => {
    storage = memoryStorage({ [ID_KEY]: ONE.id });
    api.addLines.mockResolvedValueOnce(warned(holding(50)));
    const cart = controller();
    await rejectsOutOfStock(cart.add(VARIANT, 1));
    expect(cart.get()?.totalQuantity).toBe(50);
  });

  it('rejects when the replacement for a lost cart is sold out', async () => {
    const cart = await withCart();
    api.addLines.mockRejectedValueOnce(userError());
    api.fetchCart.mockResolvedValueOnce(null);
    api.createCart.mockResolvedValueOnce(warned(holding(0), 'MERCHANDISE_OUT_OF_STOCK'));
    await rejectsOutOfStock(cart.add(VARIANT, 1));
  });

  it('resolves when a lost reply turns out to have added some of the units', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cart = await withCart();
    api.addLines.mockRejectedValueOnce(offline());
    api.fetchCart.mockResolvedValueOnce(holding(50));
    await expect(cart.add(VARIANT, 5000)).resolves.toEqual(holding(50));
  });

  it('gives setQuantity the quantity Shopify really set', async () => {
    const cart = await withCart();
    api.updateLine.mockResolvedValueOnce(warned(holding(50)));
    await expect(cart.setQuantity(ONE.lines[0].id, 5000)).resolves.toEqual(warned(holding(50)));
    expect(cart.get()?.lines[0].quantity).toBe(50);
  });
});
