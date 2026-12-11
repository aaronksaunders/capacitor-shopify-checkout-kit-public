// Unit tests for the checkout glue (flow.ts with session.ts and outcomes.ts): a fake plugin emits
// events in the orders the native code can produce while `present` is in flight, and the test checks
// what the buyer sees. Covers review findings M1 (iOS stale dismiss), M2 (second start), M3 (dead cart),
// M4 (when to preload) and L8 (a URL helper that throws). Run: npm test
import type { CheckoutEvent } from 'capacitor-shopify-checkout-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeCart } from '../test/fixtures';
import type { Cart } from '../lib/storefront';

import type { CheckoutOutcome } from './checkout';
import { ALREADY_OPEN, EMPTY_CART, createCheckoutFlow } from './flow';
import { applyEffect } from './outcomes';
import { CheckoutSession } from './session';

/** A `checkoutComplete` outcome. */
const complete: CheckoutOutcome = {
  type: 'complete',
  event: { checkout: { id: 'c', order: { id: 'gid://shopify/Order/1', label: '#1' } } } as unknown as CheckoutEvent,
};
/** A `checkoutDismiss` outcome. */
const dismiss: CheckoutOutcome = { type: 'dismiss' };
/** A `checkoutFail` outcome with `code`. */
const fail = (code: 'cart_completed' | 'network_error'): CheckoutOutcome => ({
  type: 'fail',
  event: { error: { code, message: 'diagnostic' } },
});

/** The app with a fake plugin: `present` runs `during` (events before it resolves) and resolves `result`. */
function setup(initial: Cart | null = makeCart('c1', [['l1', 2]]), presentUrl?: (cart: Cart) => Promise<string>) {
  let cart = initial;
  const session = new CheckoutSession();
  const seen: string[] = [];
  const actions = {
    clearCart: vi.fn(() => {
      cart = null;
    }),
    showOrder: vi.fn(() => seen.push('order')),
    showClosed: vi.fn(() => seen.push('closed')),
    showFailure: vi.fn(() => seen.push('failure')),
  };
  /** Delivers an outcome the way `CheckoutOutcomes` does. */
  const emit = (outcome: CheckoutOutcome) => applyEffect(session.handle(outcome), actions, false);
  const plugin = {
    during: [] as CheckoutOutcome[],
    result: true as boolean | Error,
    open: vi.fn(async () => {
      plugin.during.forEach(emit);
      if (plugin.result instanceof Error) throw plugin.result;
      return plugin.result;
    }),
    preload: vi.fn(async () => undefined),
  };
  const flow = createCheckoutFlow({
    session,
    currentCart: () => cart,
    checkoutUrl: (value) => value.checkoutUrl,
    open: plugin.open,
    preload: plugin.preload,
    preloadDelayMs: 600,
    presentUrl,
  });
  return { flow, plugin, actions, emit, seen, getCart: () => cart, setCart: (value: Cart | null) => (cart = value) };
}

describe('checkout flow: signed-in URL', () => {
  it('presents the URL presentUrl resolves (the signed-in customer attached), not the stored one', async () => {
    const app = setup(undefined, async (cart) => `${cart.checkoutUrl}&signed-in`);
    expect(await app.flow.start()).toBeNull();
    // The cart ID goes with it, so the plugin can report an order whose checkoutComplete was lost.
    expect(app.plugin.open).toHaveBeenCalledWith(expect.stringContaining('&signed-in'), 'c1');
  });

  it('a second tap while presentUrl is still resolving is refused', async () => {
    /** Resolves the pending `presentUrl`. */
    let release: (url: string) => void = () => undefined;
    const app = setup(undefined, () => new Promise<string>((resolve) => (release = resolve)));
    const first = app.flow.start();
    expect(await app.flow.start()).toBe(ALREADY_OPEN);
    release('https://shop.example/cart/c/1');
    expect(await first).toBeNull();
    expect(app.plugin.open).toHaveBeenCalledTimes(1);
  });

  it('a presentUrl rejection is reported and leaves no checkout open', async () => {
    const app = setup(undefined, async () => {
      throw Object.assign(new Error('x'), { code: 'INVALID_URL' });
    });
    expect(await app.flow.start()).not.toBeNull();
    expect(app.plugin.open).not.toHaveBeenCalled();
  });
});

describe('checkout flow: start and outcomes', () => {
  it('happy path: present, complete, dismiss shows the order once and clears the cart', async () => {
    const app = setup();
    expect(await app.flow.start()).toBeNull();
    app.emit(complete);
    app.emit(dismiss);
    expect(app.seen).toEqual(['order']);
    expect(app.getCart()).toBeNull();
  });

  it('M1: an iOS stale dismiss during present does not swallow the next order', async () => {
    const app = setup();
    await app.flow.start(); // first checkout; its sheet vanishes without a dismiss
    app.setCart(makeCart('c2'));
    app.plugin.during = [dismiss]; // present ends the stale one first
    expect(await app.flow.start()).toBeNull();
    app.emit(complete);
    expect(app.seen).toEqual(['order']);
    expect(app.actions.clearCart).toHaveBeenCalledTimes(1);
  });

  it('M2: a double tap opens once and the open checkout keeps its order', async () => {
    const app = setup();
    const first = app.flow.start();
    expect(await app.flow.start()).toBe(ALREADY_OPEN);
    expect(await first).toBeNull();
    expect(app.plugin.open).toHaveBeenCalledTimes(1);
    app.emit(complete);
    expect(app.seen).toEqual(['order']);
  });

  it("M2: present resolving false while a sheet is open keeps that sheet's session", async () => {
    const app = setup();
    await app.flow.start();
    app.plugin.result = false;
    expect(await app.flow.start()).toBe(ALREADY_OPEN);
    app.emit(complete);
    expect(app.seen).toEqual(['order']);
    expect(app.getCart()).toBeNull();
  });

  it('M3: a dead-cart failure clears the cart, so a retry starts clean', async () => {
    const app = setup();
    await app.flow.start();
    app.emit(fail('cart_completed'));
    app.emit(dismiss);
    expect(app.seen).toEqual(['failure']);
    expect(app.getCart()).toBeNull();
    expect(await app.flow.start()).toBe(EMPTY_CART);
  });

  it('M3: a network failure keeps the cart for a retry', async () => {
    const app = setup();
    await app.flow.start();
    app.emit(fail('network_error'));
    app.emit(dismiss);
    expect(app.getCart()).not.toBeNull();
  });

  it('closing without paying says the cart is saved', async () => {
    const app = setup();
    await app.flow.start();
    app.emit(dismiss);
    expect(app.seen).toEqual(['closed']);
  });

  it('a rejected present returns a message and allows the next attempt', async () => {
    const app = setup();
    app.plugin.result = Object.assign(new Error('x'), { code: 'NO_VIEW_CONTROLLER' });
    expect(await app.flow.start()).toMatchObject({ title: "Checkout couldn't open" });
    app.plugin.result = true;
    expect(await app.flow.start()).toBeNull();
  });

  it('an empty cart does not call present', async () => {
    const app = setup(null);
    expect(await app.flow.start()).toBe(EMPTY_CART);
    expect(app.plugin.open).not.toHaveBeenCalled();
  });
});

describe('checkout flow: preloading (M4)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not preload on cart changes while the cart screen is hidden (launch, Add to cart)', () => {
    const app = setup();
    app.flow.cartChanged(app.getCart());
    vi.runAllTimers();
    expect(app.plugin.preload).not.toHaveBeenCalled();
  });

  it('preloads when the cart screen appears, then once per burst of changes on it', async () => {
    const app = setup();
    app.flow.setCartVisible(true);
    await vi.runAllTimersAsync();
    expect(app.plugin.preload).toHaveBeenCalledWith('https://shop.example/cart/c/c1?key=k');
    app.flow.cartChanged(app.getCart());
    app.flow.cartChanged(app.getCart());
    await vi.advanceTimersByTimeAsync(599);
    expect(app.plugin.preload).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(app.plugin.preload).toHaveBeenCalledTimes(2);
  });

  it('clears a preload when the cart empties, and sends nothing when there was none', async () => {
    const app = setup();
    app.flow.cartChanged(null);
    await vi.runAllTimersAsync();
    expect(app.plugin.preload).not.toHaveBeenCalled();
    app.flow.setCartVisible(true);
    await vi.runAllTimersAsync();
    app.flow.cartChanged(null);
    await vi.runAllTimersAsync();
    expect(app.plugin.preload).toHaveBeenLastCalledWith(null);
  });

  it('L8: a URL helper that throws is logged, not thrown from the timer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = new CheckoutSession();
    const flow = createCheckoutFlow({
      session,
      currentCart: () => makeCart('c1'),
      checkoutUrl: () => {
        throw new TypeError('Invalid URL');
      },
      open: async () => true,
      preload: async () => undefined,
    });
    flow.setCartVisible(true);
    await vi.runAllTimersAsync();
    expect(warn).toHaveBeenCalledWith('preload failed', expect.any(TypeError));
  });
});
