// The checkout coordinator (src/checkout.ts): the `checkout` tool body, what the plugin's events do
// to the cart, the pending-order check, and start/stop. The plugin is fake-plugin.ts and the cart is
// the in-memory fake below, so only the `CartController` interface is relied on.
//
// The privacy rule behind many cases: a cart that may carry a customer's details (also after a failed
// attach whose reply was lost) counts as attached, and an attached cart is forgotten, never
// presented, once that customer's session ends.
//
//   npx vitest run src/__tests__/checkout.test.ts   (in packages/assistant)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Cart, CartController } from '../cart.js';
import { createCheckoutCoordinator } from '../checkout.js';
import type { AssistantCheckoutEvent, CheckoutCoordinatorDeps } from '../checkout.js';
import { createFakePlugin, pluginError } from './fake-plugin.js';

/** The cart most cases start with: one item. */
const CART: Cart = {
  id: 'gid://shopify/Cart/one',
  checkoutUrl: 'https://shop.example/cart/c/one?key=anonymous',
  totalQuantity: 1,
  subtotal: '10.00',
  currencyCode: 'USD',
  lines: [
    {
      id: 'gid://shopify/CartLine/1',
      variantId: 1,
      title: 'Harness - Medium',
      quantity: 1,
      price: '10.00',
      image: null,
    },
  ],
};

/** A second cart, for "the cart changed meanwhile". */
const OTHER_CART: Cart = { ...CART, id: 'gid://shopify/Cart/two', checkoutUrl: 'https://shop.example/cart/c/two' };

/** The URL attaching a customer returns. */
const ATTACHED_URL = 'https://shop.example/cart/c/one?key=customer';

/** Storefront settings passed to the coordinator. */
const STOREFRONT = { storeDomain: 'shop.example', storefrontAccessToken: 'public-token-123', apiVersion: '2026-10' };

/** The four plugin events the coordinator listens to, sorted. */
const PLUGIN_EVENTS = ['checkoutComplete', 'checkoutDismiss', 'checkoutFail', 'customerSessionChange'];

/** An in-memory `CartController`. `replace` swaps the cart as another part of the app would. */
function createFakeCart(initial: Cart | null) {
  let current = initial;
  let attached = false;
  const fake = {
    get: vi.fn(() => current),
    savedCartId: vi.fn(async () => current?.id ?? null),
    restore: vi.fn(async () => current),
    refresh: vi.fn(async () => current),
    add: vi.fn<CartController['add']>(async () => {
      throw new Error('the coordinator must not add to the cart');
    }),
    setQuantity: vi.fn<CartController['setQuantity']>(async () => {
      throw new Error('the coordinator must not change the cart');
    }),
    clear: vi.fn(async (expectedId?: string) => {
      if (expectedId !== undefined && current?.id !== expectedId) return false;
      current = null;
      attached = false;
      return true;
    }),
    markCustomerAttached: vi.fn(async (cartId: string) => {
      if (current?.id === cartId) attached = true;
    }),
    isCustomerAttached: vi.fn(() => attached),
    subscribe: vi.fn(() => () => undefined),
    /** Makes `next` the current cart, not attached unless said so. */
    replace(next: Cart | null, isAttached = false): void {
      current = next;
      attached = isAttached;
    },
  };
  return fake satisfies CartController;
}

/** A promise settled from outside. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise callback run. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A coordinator over fresh fakes. Timers are collected in `timers` instead of run, the page counts
 * as loaded, and `show`/`hide` change the visibility of a private document.
 */
function setup(options: { cart?: Cart | null; deps?: Partial<CheckoutCoordinatorDeps> } = {}) {
  const fake = createFakePlugin();
  const cart = createFakeCart(options.cart === undefined ? CART : options.cart);
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const doc = document.implementation.createHTMLDocument();
  let visibility: DocumentVisibilityState = 'visible';
  Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => visibility });
  const coordinator = createCheckoutCoordinator({
    plugin: fake.plugin,
    cart,
    storefront: STOREFRONT,
    pageLoaded: () => Promise.resolve(),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
    },
    doc,
    ...options.deps,
  });
  const events: AssistantCheckoutEvent[] = [];
  coordinator.subscribe((event) => events.push(event));
  /** Changes the document's visibility and fires `visibilitychange`. */
  const setVisibility = (state: DocumentVisibilityState): void => {
    visibility = state;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { fake, cart, coordinator, events, timers, doc, setVisibility };
}

/** `setup`, started, with the calls `start` made to the cart and the pending check forgotten. */
async function started(options: Parameters<typeof setup>[0] = {}) {
  const context = setup(options);
  await context.coordinator.start();
  context.cart.restore.mockClear();
  context.fake.checkPendingCheckout.mockClear();
  return context;
}

/** A `checkoutComplete` payload, with an order label unless `label` is undefined. */
const completeEvent = (label?: string) => ({
  checkout: {
    id: 'checkout-1',
    status: 'completed',
    currency: 'USD',
    line_items: [],
    totals: [],
    links: [],
    order: { id: 'gid://shopify/Order/1', permalink_url: 'https://shop.example/o/1', label },
  },
});

/** A `checkoutFail` payload. */
const failEvent = (code: string) => ({ error: { code, message: 'diagnostic' } });

/** Everything written to the console, as one string. */
let logged: () => string;

beforeEach(() => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  logged = () =>
    spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map((value) => (value instanceof Error ? `${value.message} ${JSON.stringify(value)}` : JSON.stringify(value)))
      .join('\n');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('run: what is presented', () => {
  it('presents the attached URL with the cart id for a signed-in customer', async () => {
    const { fake, cart, coordinator, events } = setup();
    fake.attachCustomerToCart.mockResolvedValueOnce({ checkoutUrl: ATTACHED_URL });

    await expect(coordinator.run()).resolves.toEqual({ opened: true });

    expect(fake.attachCustomerToCart.mock.calls).toEqual([[{ cartId: CART.id }]]);
    expect(fake.present.mock.calls).toEqual([[{ url: ATTACHED_URL, cartId: CART.id }]]);
    expect(cart.isCustomerAttached()).toBe(true);
    expect(events).toEqual([{ type: 'opened', cartId: CART.id, customerAttached: true }]);
  });

  it.each(['NOT_SIGNED_IN', 'SESSION_EXPIRED', 'NOT_CONFIGURED', 'UNIMPLEMENTED'])(
    'checks out anonymously, without marking the cart, when attaching rejects %s',
    async (code) => {
      const { fake, cart, coordinator, events } = setup();
      fake.attachCustomerToCart.mockRejectedValueOnce(pluginError(code));

      await expect(coordinator.run()).resolves.toEqual({ opened: true });

      expect(fake.present.mock.calls).toEqual([[{ url: CART.checkoutUrl, cartId: CART.id }]]);
      expect(cart.markCustomerAttached).not.toHaveBeenCalled();
      expect(events).toEqual([{ type: 'opened', cartId: CART.id, customerAttached: false }]);
    },
  );

  it.each(['REQUEST_FAILED', 'CART_UPDATE_FAILED', 'INVALID_OPTIONS', 'SOMETHING_NEW'])(
    'checks out with the cart URL but treats the cart as attached when attaching rejects %s',
    async (code) => {
      const { fake, cart, coordinator, events } = setup();
      fake.attachCustomerToCart.mockRejectedValueOnce(pluginError(code));

      await expect(coordinator.run()).resolves.toEqual({ opened: true });

      expect(fake.present.mock.calls).toEqual([[{ url: CART.checkoutUrl, cartId: CART.id }]]);
      expect(cart.markCustomerAttached).toHaveBeenCalledWith(CART.id);
      expect(cart.isCustomerAttached()).toBe(true);
      expect(events).toEqual([{ type: 'opened', cartId: CART.id, customerAttached: false }]);
    },
  );

  it('treats the cart as attached when attaching fails without a code (the reply was lost)', async () => {
    const { fake, cart, coordinator } = setup();
    fake.attachCustomerToCart.mockRejectedValueOnce(new Error('connection reset'));

    await expect(coordinator.run()).resolves.toEqual({ opened: true });

    expect(cart.isCustomerAttached()).toBe(true);
  });

  it.each([
    ['succeeds', undefined],
    ['fails', 'REQUEST_FAILED'],
  ])('has saved the attached mark before presenting when attaching %s', async (_name, code) => {
    const { fake, cart, coordinator } = setup();
    if (code) fake.attachCustomerToCart.mockRejectedValueOnce(pluginError(code));
    else fake.attachCustomerToCart.mockResolvedValueOnce({ checkoutUrl: ATTACHED_URL });
    const saved = deferred<void>();
    cart.markCustomerAttached.mockImplementationOnce(() => saved.promise);

    const result = coordinator.run();
    await flush();
    expect(fake.present).not.toHaveBeenCalled();
    saved.resolve();

    await expect(result).resolves.toEqual({ opened: true });
    expect(fake.present).toHaveBeenCalledTimes(1);
  });

  it('does not present when the attached mark cannot be saved', async () => {
    const { fake, cart, coordinator } = setup();
    fake.attachCustomerToCart.mockResolvedValueOnce({ checkoutUrl: ATTACHED_URL });
    cart.markCustomerAttached.mockRejectedValueOnce(new Error('storage full'));

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'failed' });

    expect(fake.present).not.toHaveBeenCalled();
  });

  it('applies transformCheckoutUrl to the URL it presents', async () => {
    const transformCheckoutUrl = vi.fn((url: string) => `${url}&extra=1`);
    const { fake, coordinator } = setup({ deps: { transformCheckoutUrl } });
    fake.attachCustomerToCart.mockResolvedValueOnce({ checkoutUrl: ATTACHED_URL });

    await coordinator.run();

    expect(transformCheckoutUrl).toHaveBeenCalledWith(ATTACHED_URL);
    expect(fake.present.mock.calls[0][0].url).toBe(`${ATTACHED_URL}&extra=1`);
  });

  it('presents the original URL when transformCheckoutUrl throws', async () => {
    const { fake, coordinator } = setup({
      deps: {
        transformCheckoutUrl: () => {
          throw new Error('bad transform');
        },
      },
    });

    await expect(coordinator.run()).resolves.toEqual({ opened: true });

    expect(fake.present.mock.calls[0][0].url).toBe(CART.checkoutUrl);
  });
});

describe('run: when nothing opens', () => {
  it.each([
    ['there is no cart', null],
    ['the cart is empty', { ...CART, totalQuantity: 0, lines: [] }],
  ])('reports empty_cart without calling the plugin when %s', async (_name, initial) => {
    const { fake, coordinator, events } = setup({ cart: initial });

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'empty_cart' });

    expect(fake.attachCustomerToCart).not.toHaveBeenCalled();
    expect(fake.present).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('reports already_open when the plugin did not present', async () => {
    const { fake, coordinator, events } = setup();
    fake.present.mockResolvedValueOnce({ presented: false });

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'already_open' });

    expect(events).toEqual([]);
  });

  it('reports failed and logs the code when present rejects', async () => {
    const { fake, coordinator, events } = setup();
    fake.present.mockRejectedValueOnce(pluginError('INVALID_URL'));

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'failed' });

    expect(logged()).toContain('INVALID_URL');
    expect(events).toEqual([]);
  });

  it('reports busy, without a second plugin call, while present is pending', async () => {
    const { fake, coordinator } = setup();
    const presented = deferred<{ presented: boolean }>();
    fake.present.mockImplementationOnce(() => presented.promise);

    const first = coordinator.run();
    await flush();
    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'busy' });
    presented.resolve({ presented: true });

    await expect(first).resolves.toEqual({ opened: true });
    expect(fake.attachCustomerToCart).toHaveBeenCalledTimes(1);
    expect(fake.present).toHaveBeenCalledTimes(1);
  });

  it('reports busy while the first run is still attaching the customer', async () => {
    const { fake, coordinator } = setup();
    const attached = deferred<{ checkoutUrl: string }>();
    fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);

    const first = coordinator.run();
    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'busy' });
    attached.resolve({ checkoutUrl: ATTACHED_URL });

    await expect(first).resolves.toEqual({ opened: true });
    expect(fake.attachCustomerToCart).toHaveBeenCalledTimes(1);
  });

  it('can run again after a failed present', async () => {
    const { fake, coordinator } = setup();
    fake.present.mockRejectedValueOnce(pluginError('NO_ACTIVITY'));

    await coordinator.run();

    await expect(coordinator.run()).resolves.toEqual({ opened: true });
  });
});

describe('events of a checkout this package presented', () => {
  it('clears the cart on checkoutComplete and reports the order label', async () => {
    const { fake, cart, coordinator, events } = await started();
    await coordinator.run();

    fake.emit('checkoutComplete', completeEvent('#1001'));
    await flush();

    expect(cart.get()).toBeNull();
    expect(events.at(-1)).toEqual({ type: 'completed', cartId: CART.id, orderLabel: '#1001' });
  });

  it('reports a null order label when the store gives none', async () => {
    const { fake, coordinator, events } = await started();
    await coordinator.run();

    fake.emit('checkoutComplete', completeEvent());
    await flush();

    expect(events.at(-1)).toEqual({ type: 'completed', cartId: CART.id, orderLabel: null });
  });

  it('does not clear a cart that replaced the one being checked out', async () => {
    const { fake, cart, coordinator, events } = await started();
    await coordinator.run();
    cart.replace(OTHER_CART);

    fake.emit('checkoutComplete', completeEvent('#1001'));
    await flush();

    expect(cart.get()).toEqual(OTHER_CART);
    expect(events.at(-1)).toEqual({ type: 'completed', cartId: CART.id, orderLabel: '#1001' });
  });

  it.each(['cart_completed', 'cart_expired', 'invalid_cart'])('clears the cart on checkoutFail %s', async (code) => {
    const { fake, cart, coordinator, events } = await started();
    await coordinator.run();

    fake.emit('checkoutFail', failEvent(code));
    await flush();

    expect(cart.get()).toBeNull();
    expect(events.at(-1)).toEqual({ type: 'failed', cartId: CART.id, code, cartCleared: true });
  });

  it.each(['network_error', 'storefront_password_required', 'http_error', 'unknown'])(
    'keeps the cart on checkoutFail %s',
    async (code) => {
      const { fake, cart, coordinator, events } = await started();
      await coordinator.run();

      fake.emit('checkoutFail', failEvent(code));
      await flush();

      expect(cart.get()).toEqual(CART);
      expect(events.at(-1)).toEqual({ type: 'failed', cartId: CART.id, code, cartCleared: false });
    },
  );

  it('does not clear a replacement cart when the old one fails as expired', async () => {
    const { fake, cart, coordinator, events } = await started();
    await coordinator.run();
    cart.replace(OTHER_CART);

    fake.emit('checkoutFail', failEvent('cart_expired'));
    await flush();

    expect(cart.get()).toEqual(OTHER_CART);
    expect(events.at(-1)).toEqual({ type: 'failed', cartId: CART.id, code: 'cart_expired', cartCleared: false });
  });

  it('reports a dismissal and checks for an order once, 5000 ms later', async () => {
    vi.useFakeTimers();
    const { fake, coordinator, events } = setup({ deps: { setTimer: undefined } });
    await coordinator.start();
    fake.checkPendingCheckout.mockClear();
    await coordinator.run();

    fake.emit('checkoutDismiss');
    await vi.advanceTimersByTimeAsync(4999);
    expect(events.at(-1)).toEqual({ type: 'dismissed', cartId: CART.id });
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.checkPendingCheckout).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.checkPendingCheckout).toHaveBeenCalledTimes(1);
  });

  it('uses pendingRecheckMs and setTimer, and the check can recover the order', async () => {
    const { fake, cart, coordinator, events, timers } = await started({ deps: { pendingRecheckMs: 250 } });
    await coordinator.run();
    fake.emit('checkoutDismiss');
    await flush();
    fake.checkPendingCheckout.mockResolvedValueOnce({ status: 'ordered', cartId: CART.id });

    expect(timers.map((timer) => timer.ms)).toEqual([250]);
    timers[0].fn();
    await flush();

    expect(cart.get()).toBeNull();
    expect(events.map((event) => event.type)).toEqual(['opened', 'dismissed', 'recovered']);
  });

  it('says nothing more when the sheet is dismissed after completing', async () => {
    const { fake, coordinator, events, timers } = await started();
    await coordinator.run();

    fake.emit('checkoutComplete', completeEvent('#1001'));
    fake.emit('checkoutDismiss');
    await flush();

    expect(events.map((event) => event.type)).toEqual(['opened', 'completed']);
    expect(timers).toEqual([]);
  });

  it('does not call a failed checkout dismissed', async () => {
    const { fake, coordinator, events } = await started();
    await coordinator.run();

    fake.emit('checkoutFail', failEvent('network_error'));
    fake.emit('checkoutDismiss');
    await flush();

    expect(events.map((event) => event.type)).toEqual(['opened', 'failed']);
  });

  it('attributes a dismissal that arrives before present resolves, and then forgets the checkout', async () => {
    const { fake, cart, coordinator, events, timers } = await started();
    const presented = deferred<{ presented: boolean }>();
    fake.present.mockImplementationOnce(() => presented.promise);

    const result = coordinator.run();
    await flush();
    fake.emit('checkoutDismiss');
    await flush();
    expect(events).toContainEqual({ type: 'dismissed', cartId: CART.id });
    expect(timers).toHaveLength(1);
    presented.resolve({ presented: true });
    await expect(result).resolves.toEqual({ opened: true });

    // That checkout is over, so a later completion belongs to someone else.
    fake.emit('checkoutComplete', completeEvent('#2002'));
    await flush();
    expect(cart.clear).not.toHaveBeenCalled();
    expect(events.map((event) => event.type)).not.toContain('completed');
  });

  it('keeps following the open checkout when a second run reports already_open', async () => {
    const { fake, cart, coordinator, events } = await started();
    await coordinator.run();
    fake.present.mockResolvedValueOnce({ presented: false });
    await coordinator.run();

    fake.emit('checkoutComplete', completeEvent('#1001'));
    await flush();

    expect(cart.get()).toBeNull();
    expect(events.at(-1)).toEqual({ type: 'completed', cartId: CART.id, orderLabel: '#1001' });
  });

  it('stops delivering events to an unsubscribed function and isolates one that throws', async () => {
    const { coordinator, events } = setup();
    const removed = vi.fn();
    coordinator.subscribe(removed)();
    coordinator.subscribe(() => {
      throw new Error('bad subscriber');
    });
    const later = vi.fn();
    coordinator.subscribe(later);

    await expect(coordinator.run()).resolves.toEqual({ opened: true });

    expect(removed).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
  });
});

describe("events of checkouts this package did not present (the app's own)", () => {
  /** Emits all three checkout outcomes and expects no effect. */
  async function expectIgnored(context: Awaited<ReturnType<typeof started>>) {
    const before = context.events.length;
    context.fake.emit('checkoutComplete', completeEvent('#9'));
    context.fake.emit('checkoutFail', failEvent('cart_expired'));
    context.fake.emit('checkoutDismiss');
    await flush();

    expect(context.cart.clear).not.toHaveBeenCalled();
    expect(context.events).toHaveLength(before);
    expect(context.timers).toEqual([]);
  }

  it('ignores them when nothing was presented', async () => {
    await expectIgnored(await started());
  });

  it('ignores them after present resolved presented: false', async () => {
    const context = await started();
    context.fake.present.mockResolvedValueOnce({ presented: false });
    await context.coordinator.run();

    await expectIgnored(context);
  });

  it('ignores them after present rejected', async () => {
    const context = await started();
    context.fake.present.mockRejectedValueOnce(pluginError('INVALID_URL'));
    await context.coordinator.run();

    await expectIgnored(context);
  });
});

describe('checkPending', () => {
  it('clears the cart and reports recovered when the current cart was ordered', async () => {
    const { fake, cart, coordinator, events } = setup();
    fake.checkPendingCheckout.mockResolvedValueOnce({ status: 'ordered', cartId: CART.id });

    await coordinator.checkPending();

    expect(cart.get()).toBeNull();
    expect(events).toEqual([{ type: 'recovered', cartId: CART.id }]);
  });

  it.each([
    ['another cart was ordered', { status: 'ordered' as const, cartId: OTHER_CART.id }],
    ['the cart is still open', { status: 'open' as const, cartId: CART.id }],
    ['the answer is unknown', { status: 'unknown' as const, cartId: CART.id }],
    ['nothing is pending', { status: 'none' as const }],
  ])('does nothing when %s', async (_name, answer) => {
    const { fake, cart, coordinator, events } = setup();
    fake.checkPendingCheckout.mockResolvedValueOnce(answer);

    await coordinator.checkPending();

    expect(fake.checkPendingCheckout).toHaveBeenCalledTimes(1);
    expect(cart.clear).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('resolves without doing anything when the plugin rejects', async () => {
    const { fake, cart, coordinator, events } = setup();
    fake.checkPendingCheckout.mockRejectedValueOnce(pluginError('NOT_CONFIGURED'));

    await expect(coordinator.checkPending()).resolves.toBeUndefined();

    expect(cart.clear).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});

describe('the customer session ending', () => {
  it.each(['signedOut', 'expired'])('forgets an attached cart on %s, with no checkout open', async (reason) => {
    const { fake, cart } = await started();
    cart.replace(CART, true);

    fake.emit('customerSessionChange', { signedIn: false, reason });
    await flush();

    expect(cart.clear).toHaveBeenCalledTimes(1);
  });

  it.each(['signedOut', 'expired'])('keeps an anonymous cart on %s', async (reason) => {
    const { fake, cart } = await started();

    fake.emit('customerSessionChange', { signedIn: false, reason });
    await flush();

    expect(cart.clear).not.toHaveBeenCalled();
  });

  it('keeps the cart when a customer signs in', async () => {
    const { fake, cart } = await started();
    cart.replace(CART, true);

    fake.emit('customerSessionChange', { signedIn: true, reason: 'signedIn' });
    await flush();

    expect(cart.clear).not.toHaveBeenCalled();
  });

  it('forgets an attached cart that could not be loaded (offline)', async () => {
    const { fake, cart } = await started();
    cart.replace(null, true);

    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await flush();

    expect(cart.clear).toHaveBeenCalledTimes(1);
  });

  it('forgets the cart after an attach whose reply was lost', async () => {
    const { fake, cart, coordinator } = await started();
    fake.attachCustomerToCart.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));
    await coordinator.run();

    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await flush();

    expect(cart.get()).toBeNull();
  });

  // The cart is not marked yet at this moment, and the attach may still have reached Shopify: iOS
  // rejects NOT_SIGNED_IN after attaching and then removing the customer on a best-effort basis.
  it.each([
    ['signedOut', 'succeeds', undefined],
    ['signedOut', 'rejects NOT_SIGNED_IN', 'NOT_SIGNED_IN'],
    ['signedOut', 'rejects REQUEST_FAILED', 'REQUEST_FAILED'],
    ['expired', 'succeeds', undefined],
    ['expired', 'rejects NOT_SIGNED_IN', 'NOT_SIGNED_IN'],
    ['expired', 'rejects REQUEST_FAILED', 'REQUEST_FAILED'],
  ])(
    'forgets the cart and presents nothing when %s arrives during an attach that then %s',
    async (reason, _name, code) => {
      const { fake, cart, coordinator, events } = await started();
      const attached = deferred<{ checkoutUrl: string }>();
      fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);

      const result = coordinator.run();
      await flush();
      fake.emit('customerSessionChange', { signedIn: false, reason });
      await flush();
      if (code) attached.reject(pluginError(code));
      else attached.resolve({ checkoutUrl: ATTACHED_URL });

      await expect(result).resolves.toEqual({ opened: false, reason: 'failed' });
      expect(fake.present).not.toHaveBeenCalled();
      expect(cart.get()).toBeNull();
      expect(events).toEqual([]);
    },
  );

  // SESSION_EXPIRED is rejected while getting the customer's token, before any request for the cart.
  // The plugin emits `expired` first, but the two may be delivered in either order.
  it.each(['before', 'after'])(
    'keeps an anonymous cart and checks it out when `expired` arrives %s the SESSION_EXPIRED rejection',
    async (order) => {
      const { fake, cart, coordinator, events } = await started();
      const attached = deferred<{ checkoutUrl: string }>();
      fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);
      /** Delivers the plugin's event. */
      const expire = () => fake.emit('customerSessionChange', { signedIn: false, reason: 'expired' });

      const result = coordinator.run();
      await flush();
      if (order === 'before') expire();
      attached.reject(pluginError('SESSION_EXPIRED'));
      if (order === 'after') queueMicrotask(expire);

      await expect(result).resolves.toEqual({ opened: true });
      expect(cart.clear).not.toHaveBeenCalled();
      expect(cart.markCustomerAttached).not.toHaveBeenCalled();
      expect(fake.present.mock.calls).toEqual([[{ url: CART.checkoutUrl, cartId: CART.id }]]);
      expect(events).toEqual([{ type: 'opened', cartId: CART.id, customerAttached: false }]);
    },
  );

  it('forgets an attached cart when `expired` arrives during an attach that rejects SESSION_EXPIRED', async () => {
    const { fake, cart, coordinator } = await started();
    cart.replace(CART, true);
    const attached = deferred<{ checkoutUrl: string }>();
    fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);

    const result = coordinator.run();
    await flush();
    fake.emit('customerSessionChange', { signedIn: false, reason: 'expired' });
    await flush();
    attached.reject(pluginError('SESSION_EXPIRED'));

    await expect(result).resolves.toEqual({ opened: false, reason: 'failed' });
    expect(fake.present).not.toHaveBeenCalled();
    expect(cart.get()).toBeNull();
  });

  it('presents nothing when the customer signs out during an attach that rejects SESSION_EXPIRED', async () => {
    const { fake, coordinator } = await started();
    const attached = deferred<{ checkoutUrl: string }>();
    fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);

    const result = coordinator.run();
    await flush();
    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await flush();
    attached.reject(pluginError('SESSION_EXPIRED'));

    await expect(result).resolves.toEqual({ opened: false, reason: 'failed' });
    expect(fake.present).not.toHaveBeenCalled();
  });

  it('presents nothing when the customer signs out during an attach that never answers', async () => {
    const { fake, cart, coordinator } = await started();
    fake.attachCustomerToCart.mockImplementationOnce(() => new Promise(() => undefined));

    void coordinator.run();
    await flush();
    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await flush();

    // Forgotten at once: the app may be ended before attaching answers.
    expect(cart.get()).toBeNull();
    expect(fake.present).not.toHaveBeenCalled();
  });

  it('presents nothing when the customer signs out while the attached mark is being saved', async () => {
    const { fake, cart, coordinator } = await started();
    fake.attachCustomerToCart.mockResolvedValueOnce({ checkoutUrl: ATTACHED_URL });
    const saved = deferred<void>();
    cart.markCustomerAttached.mockImplementationOnce(async () => {
      cart.replace(CART, true);
      await saved.promise;
    });

    const result = coordinator.run();
    await flush();
    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await flush();
    saved.resolve();

    await expect(result).resolves.toEqual({ opened: false, reason: 'failed' });
    expect(fake.present).not.toHaveBeenCalled();
    expect(cart.get()).toBeNull();
  });

  it('checks out again normally after a run that a sign-out interrupted', async () => {
    const { fake, cart, coordinator } = await started();
    const attached = deferred<{ checkoutUrl: string }>();
    fake.attachCustomerToCart.mockImplementationOnce(() => attached.promise);
    const interrupted = coordinator.run();
    await flush();
    fake.emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    attached.reject(pluginError('NOT_SIGNED_IN'));
    await interrupted;

    cart.replace(OTHER_CART);

    await expect(coordinator.run()).resolves.toEqual({ opened: true });
    expect(fake.present.mock.calls).toEqual([[{ url: OTHER_CART.checkoutUrl, cartId: OTHER_CART.id }]]);
  });

  it('forgets an attached cart when the sign-out arrives while the cart is still being restored', async () => {
    const { fake, cart, coordinator } = setup({ cart: null });
    const restored = deferred<void>();
    cart.restore.mockImplementationOnce(async () => {
      await restored.promise;
      cart.replace(CART, true);
      return CART;
    });

    const starting = coordinator.start();
    await flush();
    // The listener must already be there, or the plugin's event is lost.
    expect(fake.activeListeners()).toContain('customerSessionChange');
    fake.emit('customerSessionChange', { signedIn: false, reason: 'expired' });
    await flush();
    restored.resolve();
    await starting;
    await flush();

    expect(cart.get()).toBeNull();
  });
});

describe('start and stop', () => {
  it('does not touch the plugin or the cart before start or run', () => {
    const { fake, cart, doc } = setup();
    doc.dispatchEvent(new Event('visibilitychange'));

    expect(fake.addListener).not.toHaveBeenCalled();
    expect(fake.configureStorefront).not.toHaveBeenCalled();
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    expect(cart.restore).not.toHaveBeenCalled();
    expect(cart.refresh).not.toHaveBeenCalled();
  });

  it('waits for the page to load before touching the plugin', async () => {
    const loaded = deferred<void>();
    const { fake, coordinator } = setup({ deps: { pageLoaded: () => loaded.promise } });

    const starting = coordinator.start();
    await flush();
    expect(fake.addListener).not.toHaveBeenCalled();
    expect(fake.configureStorefront).not.toHaveBeenCalled();
    loaded.resolve();
    await starting;

    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
  });

  it('waits for the window load event by default', async () => {
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const { fake, coordinator } = setup({ deps: { pageLoaded: undefined } });

    const starting = coordinator.start();
    await flush();
    expect(fake.addListener).not.toHaveBeenCalled();
    readyState.mockReturnValue('complete');
    window.dispatchEvent(new Event('load'));
    await starting;

    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
  });

  it('configures the Storefront settings, restores the cart, then checks for a pending order', async () => {
    const { fake, cart, coordinator, events } = setup({ cart: null });
    const restored = deferred<void>();
    cart.restore.mockImplementationOnce(async () => {
      await restored.promise;
      cart.replace(CART);
      return CART;
    });
    fake.checkPendingCheckout.mockResolvedValueOnce({ status: 'ordered', cartId: CART.id });

    const starting = coordinator.start();
    await flush();
    // The plugin reports `ordered` only once, so asking before the cart is known would lose it.
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    restored.resolve();
    await starting;
    await flush();

    expect(fake.configureStorefront.mock.calls).toEqual([[STOREFRONT]]);
    expect(fake.configureStorefront.mock.invocationCallOrder[0]).toBeLessThan(
      fake.checkPendingCheckout.mock.invocationCallOrder[0],
    );
    expect(events).toEqual([{ type: 'recovered', cartId: CART.id }]);
  });

  it('gives the plugin a bare store domain', async () => {
    const storefront = { ...STOREFRONT, storeDomain: 'https://shop.example/' };
    const { fake, coordinator } = setup({ deps: { storefront } });

    await coordinator.start();

    expect(fake.configureStorefront.mock.calls[0][0].storeDomain).toBe('shop.example');
  });

  it('adds each listener once, however often it is called', async () => {
    const { fake, cart, coordinator, doc } = setup();
    const addDomListener = vi.spyOn(doc, 'addEventListener');

    await Promise.all([coordinator.start(), coordinator.start(), coordinator.start()]);
    await coordinator.start();

    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
    expect(fake.addListener).toHaveBeenCalledTimes(4);
    expect(addDomListener.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
    expect(fake.configureStorefront).toHaveBeenCalledTimes(1);
    expect(cart.restore).toHaveBeenCalledTimes(1);
    expect(fake.checkPendingCheckout).toHaveBeenCalledTimes(1);
  });

  it('completes when configureStorefront and the pending check fail, logging no token', async () => {
    const { fake, coordinator } = setup();
    fake.configureStorefront.mockRejectedValueOnce(pluginError('INVALID_OPTIONS'));
    fake.checkPendingCheckout.mockRejectedValueOnce(pluginError('NOT_CONFIGURED'));

    await expect(coordinator.start()).resolves.toBeUndefined();

    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
    expect(logged()).toContain('INVALID_OPTIONS');
    expect(logged()).not.toContain(STOREFRONT.storefrontAccessToken);
  });

  it('rejects when a listener cannot be added, and the next call starts over without duplicates', async () => {
    const { fake, coordinator } = setup();
    const add = fake.addListener.getMockImplementation()!;
    fake.addListener.mockImplementationOnce(add).mockRejectedValueOnce(new Error('bridge not ready'));

    await expect(coordinator.start()).rejects.toThrow('bridge not ready');
    expect(fake.activeListeners()).toEqual([]);

    await coordinator.start();
    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
  });

  it('checks for an order and refreshes the cart when the app becomes visible', async () => {
    const { fake, cart, setVisibility } = await started();

    setVisibility('hidden');
    await flush();
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    expect(cart.refresh).not.toHaveBeenCalled();

    setVisibility('visible');
    await flush();
    expect(fake.checkPendingCheckout).toHaveBeenCalledTimes(1);
    expect(cart.refresh).toHaveBeenCalledTimes(1);
  });

  it('removes every listener and the visibility handler on stop, and can start again', async () => {
    const { fake, cart, coordinator, setVisibility } = await started();

    await coordinator.stop();
    setVisibility('visible');
    await flush();

    expect(fake.activeListeners()).toEqual([]);
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    expect(cart.refresh).not.toHaveBeenCalled();

    await coordinator.start();
    expect(fake.activeListeners()).toEqual(PLUGIN_EVENTS);
  });
});

describe('an attached cart when nobody is signed in', () => {
  it.each(['NOT_SIGNED_IN', 'SESSION_EXPIRED', 'NOT_CONFIGURED', 'UNIMPLEMENTED'])(
    'is forgotten, not presented, when attaching rejects %s',
    async (code) => {
      // The app was ended or offline during sign-out, so no `customerSessionChange` reached us.
      const { fake, cart, coordinator, events } = setup();
      cart.replace(CART, true);
      fake.attachCustomerToCart.mockRejectedValueOnce(pluginError(code));

      await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'failed' });

      expect(fake.present).not.toHaveBeenCalled();
      expect(cart.get()).toBeNull();
      expect(events).toEqual([]);
    },
  );

  it('is not presented even if it cannot be cleared', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);
    cart.clear.mockRejectedValueOnce(new Error('storage'));

    await expect(coordinator.run()).resolves.toEqual({ opened: false, reason: 'failed' });

    expect(fake.present).not.toHaveBeenCalled();
  });

  it('is still presented when attaching merely failed', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);
    fake.attachCustomerToCart.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));

    await expect(coordinator.run()).resolves.toEqual({ opened: true });
  });

  it('is forgotten at start, before it is fetched, when the session says signed out', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);

    await coordinator.start();

    expect(fake.getCustomerSession).toHaveBeenCalledTimes(1);
    expect(cart.get()).toBeNull();
    expect(cart.clear.mock.invocationCallOrder[0]).toBeLessThan(cart.restore.mock.invocationCallOrder[0]);
  });

  it.each(['NOT_CONFIGURED', 'UNIMPLEMENTED'])(
    'is forgotten at start when the session call rejects %s',
    async (code) => {
      const { fake, cart, coordinator } = setup();
      cart.replace(CART, true);
      fake.getCustomerSession.mockRejectedValueOnce(pluginError(code));

      await coordinator.start();

      expect(cart.get()).toBeNull();
    },
  );

  it('is forgotten at start also when the listeners cannot be added', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);
    fake.addListener.mockRejectedValueOnce(new Error('bridge not ready'));

    await expect(coordinator.start()).rejects.toThrow('bridge not ready');

    expect(cart.get()).toBeNull();
  });

  it('is kept at start when the customer is signed in', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);
    fake.getCustomerSession.mockResolvedValueOnce({ signedIn: true });

    await coordinator.start();

    expect(cart.get()).toEqual(CART);
  });

  it('is kept at start when the session cannot be read for another reason', async () => {
    const { fake, cart, coordinator } = setup();
    cart.replace(CART, true);
    fake.getCustomerSession.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));

    await expect(coordinator.start()).resolves.toBeUndefined();

    expect(cart.get()).toEqual(CART);
    expect(logged()).toContain('REQUEST_FAILED');
  });

  it('does not ask about the session for an anonymous cart', async () => {
    const { fake, cart, coordinator } = setup();

    await coordinator.start();

    expect(fake.getCustomerSession).not.toHaveBeenCalled();
    expect(cart.get()).toEqual(CART);
  });
});

describe('stop and the check scheduled by a dismissal', () => {
  it('cancels the default timer', async () => {
    vi.useFakeTimers();
    const { fake, coordinator } = setup({ deps: { setTimer: undefined } });
    await coordinator.start();
    await coordinator.run();
    fake.emit('checkoutDismiss');
    fake.checkPendingCheckout.mockClear();

    await coordinator.stop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('calls the cancel function a custom setTimer returned', async () => {
    const cancel = vi.fn();
    const { fake, coordinator } = await started({ deps: { setTimer: () => cancel } });
    await coordinator.run();
    fake.emit('checkoutDismiss');

    await coordinator.stop();

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
