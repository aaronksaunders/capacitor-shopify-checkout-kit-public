// An order placed while the app was not running to hear about it (killed during payment), with the
// REAL cart controller and checkout coordinator. At the next start Shopify no longer has the
// completed cart, so `cart.restore()` forgets it before `checkPendingCheckout` says it was ordered;
// the coordinator must still report `recovered`. It can, because it reads `cart.savedCartId()`
// before the restore. Also covers `savedCartId` itself. Fakes: fake-plugin.ts and fake-shop.ts.
//
//   npx vitest run src/__tests__/recovery.test.ts   (in packages/assistant)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAssistant } from '../assistant.js';
import { createCartController } from '../cart.js';
import { createCheckoutCoordinator } from '../checkout.js';
import type { AssistantCheckoutEvent, CheckoutCoordinator } from '../checkout.js';
import { createStorefrontCartApi } from '../storefront.js';
import { createFakePlugin } from './fake-plugin.js';
import { SHOP_SETTINGS, cartId, createFakeShop } from './fake-shop.js';
import { deferred, flush, memoryStorage } from './fake-storefront.js';

/** Storage key of the cart id. */
const ID_KEY = 'shopify-assistant.cartId';
/** Storage key of the attached flag. */
const ATTACHED_KEY = 'shopify-assistant.customerAttached';
/** The cart that was being paid for when the app was killed. */
const PAID = 'gid://shopify/Cart/paid';
/** What the plugin reports once for that cart. */
const ORDERED = { status: 'ordered' as const, cartId: PAID };
/** The event that must follow. */
const RECOVERED: AssistantCheckoutEvent = { type: 'recovered', cartId: PAID };

/** Every coordinator a test made, stopped afterwards. */
const coordinators: CheckoutCoordinator[] = [];

/**
 * The app starting again: a new controller and coordinator over storage that still holds `saved`.
 * The shop has no cart unless a test seeds one.
 */
function restart(saved: Record<string, string> = { [ID_KEY]: PAID }) {
  const fake = createFakePlugin();
  const shop = createFakeShop();
  const storage = memoryStorage(saved);
  const cart = createCartController({
    api: createStorefrontCartApi({ ...SHOP_SETTINGS, fetch: shop.fetch }),
    storage,
  });
  const doc = document.implementation.createHTMLDocument();
  Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => 'visible' });
  const coordinator = createCheckoutCoordinator({
    plugin: fake.plugin,
    cart,
    storefront: SHOP_SETTINGS,
    pageLoaded: () => Promise.resolve(),
    doc,
  });
  coordinators.push(coordinator);
  const events: AssistantCheckoutEvent[] = [];
  coordinator.subscribe((event) => events.push(event));
  /** The app returns to the foreground. */
  const foreground = (): void => {
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { fake, shop, storage, cart, coordinator, events, foreground };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(async () => {
  await Promise.all(coordinators.splice(0).map((coordinator) => coordinator.stop()));
  vi.restoreAllMocks();
});

describe('the app was killed during payment', () => {
  it('reports recovered although the restore already forgot the completed cart', async () => {
    const { fake, cart, coordinator, events, storage } = restart();
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);

    await coordinator.start();

    expect(events).toEqual([RECOVERED]);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });

  it('does the same for a cart with the customer attached', async () => {
    const { fake, coordinator, events, storage } = restart({ [ID_KEY]: PAID, [ATTACHED_KEY]: '1' });
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);

    await coordinator.start();

    expect(events).toEqual([RECOVERED]);
    expect(storage.entries()).toEqual({});
  });

  it('reports recovered and forgets the cart when it could not be fetched', async () => {
    const { fake, shop, cart, coordinator, events, storage } = restart();
    shop.offline = true;
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);

    await coordinator.start();

    expect(events).toEqual([RECOVERED]);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });

  it('reports recovered when Shopify still returns the cart', async () => {
    const { fake, shop, cart, coordinator, events, storage } = restart();
    shop.seed(PAID);
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);

    await coordinator.start();

    expect(events).toEqual([RECOVERED]);
    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
  });

  it('reports recovered when the order is only known at a later check', async () => {
    const { fake, coordinator, events, foreground } = restart();
    fake.checkPendingCheckout.mockResolvedValueOnce({ status: 'unknown', cartId: PAID });
    await coordinator.start();
    expect(events).toEqual([]);

    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);
    foreground();

    await vi.waitFor(() => expect(events).toEqual([RECOVERED]));
  });

  it('keeps a cart the shopper started while the check was running', async () => {
    const { fake, cart, coordinator, events, storage } = restart();
    const check = deferred<typeof ORDERED>();
    fake.checkPendingCheckout.mockReturnValueOnce(check.promise);
    const starting = coordinator.start();
    await vi.waitFor(() => expect(fake.checkPendingCheckout).toHaveBeenCalled());

    await cart.add(1, 1);
    check.resolve(ORDERED);
    await starting;
    await flush();

    expect(events).toEqual([RECOVERED]);
    expect(cart.get()?.id).toBe(cartId(1));
    expect(storage.entries()).toEqual({ [ID_KEY]: cartId(1) });
  });

  it('reports it only once', async () => {
    const { fake, coordinator, events } = restart();
    fake.checkPendingCheckout.mockResolvedValue(ORDERED);

    await coordinator.start();
    await coordinator.checkPending();

    expect(events).toEqual([RECOVERED]);
  });

  it('ignores an order for a cart that was never this one', async () => {
    // For example the app's own checkout, outside the assistant.
    const { fake, shop, coordinator, events, storage } = restart();
    shop.offline = true;
    fake.checkPendingCheckout.mockResolvedValueOnce({ status: 'ordered', cartId: 'gid://shopify/Cart/other' });

    await coordinator.start();

    expect(events).toEqual([]);
    expect(storage.entries()).toEqual({ [ID_KEY]: PAID });
  });

  it('says nothing when the cart is gone but the plugin reports no order', async () => {
    const { coordinator, events, storage } = restart();
    await coordinator.start();
    expect(events).toEqual([]);
    expect(storage.entries()).toEqual({});
  });

  it('reaches onCheckout of an assistant', async () => {
    const fake = createFakePlugin();
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);
    const assistant = createAssistant({
      plugin: fake.plugin,
      storefront: SHOP_SETTINGS,
      endpoint: 'https://chat.example/api/chat',
      getSessionToken: async () => 'token',
      storage: memoryStorage({ [ID_KEY]: PAID }),
      fetch: createFakeShop().fetch,
    });
    const events: AssistantCheckoutEvent[] = [];
    assistant.onCheckout((event) => events.push(event));

    await assistant.start();

    expect(events).toEqual([RECOVERED]);
    await assistant.stop();
  });
});

describe('CartController.savedCartId', () => {
  it('reads the saved id without a request and without loading the cart', async () => {
    const { shop, cart } = restart();
    await expect(cart.savedCartId()).resolves.toBe(PAID);
    expect(shop.operations).toEqual([]);
    expect(cart.get()).toBeNull();
  });

  it('is null when nothing is saved', async () => {
    await expect(restart({}).cart.savedCartId()).resolves.toBeNull();
  });

  it('is null once the restore found the cart gone', async () => {
    const { cart } = restart();
    await cart.restore();
    await expect(cart.savedCartId()).resolves.toBeNull();
  });

  it('is still the saved id after a restore that failed', async () => {
    const { shop, cart } = restart();
    shop.offline = true;
    await cart.restore();
    await expect(cart.savedCartId()).resolves.toBe(PAID);
  });

  it('waits for an add called before it, and is null after clear', async () => {
    const { cart } = restart({});
    const adding = cart.add(1, 1);
    await expect(cart.savedCartId()).resolves.toBe(cartId(1));
    await adding;
    await cart.clear();
    await expect(cart.savedCartId()).resolves.toBeNull();
  });

  it('resolves null when storage cannot be read', async () => {
    const { cart, storage } = restart();
    vi.spyOn(storage, 'get').mockRejectedValue(new Error('blocked'));
    await expect(cart.savedCartId()).resolves.toBeNull();
  });
});

describe('after a restart, with the real cart controller', () => {
  it('forgets an attached cart without fetching it when nobody is signed in', async () => {
    const { shop, cart, coordinator, storage } = restart({ [ID_KEY]: PAID, [ATTACHED_KEY]: '1' });
    shop.seed(PAID);

    await coordinator.start();

    expect(cart.get()).toBeNull();
    expect(storage.entries()).toEqual({});
    expect(shop.operations).toEqual([]);
  });

  it('answers failed, not empty_cart, while a saved cart cannot be fetched', async () => {
    const { fake, shop, coordinator } = restart();
    shop.seed(PAID);
    shop.offline = true;
    await coordinator.start();

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'failed' });

    expect(fake.present).not.toHaveBeenCalled();
  });

  it('fetches the saved cart and opens it once the connection is back', async () => {
    const { shop, coordinator } = restart();
    shop.seed(PAID);
    shop.offline = true;
    await coordinator.start();
    shop.offline = false;

    await expect(coordinator.run()).resolves.toEqual({ opened: true });
  });

  it('answers empty_cart when the saved cart turns out to be gone', async () => {
    const { shop, coordinator } = restart();
    shop.offline = true;
    await coordinator.start();
    shop.offline = false;

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'empty_cart' });
  });
});

describe('an add that replaces the cart while its order is being handled', () => {
  /** Started with the cart `PAID`, which Shopify then drops, so the next add makes a new cart. */
  async function aboutToBeReplaced(open: boolean) {
    const context = restart();
    context.shop.seed(PAID);
    await context.coordinator.start();
    if (open) await context.coordinator.run();
    context.shop.carts.delete(PAID);
    return context;
  }

  it('keeps the new cart when the pending check reports the old one ordered', async () => {
    const { fake, cart, coordinator, events, storage } = await aboutToBeReplaced(false);
    fake.checkPendingCheckout.mockResolvedValueOnce(ORDERED);

    const adding = cart.add(1, 1);
    await coordinator.checkPending();
    await adding;
    await flush();

    expect(events).toEqual([RECOVERED]);
    expect(cart.get()?.id).toBe(cartId(1));
    expect(storage.entries()).toEqual({ [ID_KEY]: cartId(1) });
  });

  it.each([
    ['checkoutComplete', { checkout: {} }, { type: 'completed', cartId: PAID, orderLabel: null }],
    [
      'checkoutFail',
      { error: { code: 'cart_completed' } },
      { type: 'failed', cartId: PAID, code: 'cart_completed', cartCleared: false },
    ],
  ])('keeps the new cart on %s', async (name, payload, expected) => {
    const { fake, cart, events } = await aboutToBeReplaced(true);

    const adding = cart.add(1, 1);
    fake.emit(name, payload);
    await adding;

    await vi.waitFor(() => expect(events.at(-1)).toEqual(expected));
    expect(cart.get()?.id).toBe(cartId(1));
  });
});
