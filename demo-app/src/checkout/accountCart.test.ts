// Unit tests for accountCart.ts: checkout goes through the account package, the record of who a cart was
// attached to survives a restart, and a stale cart is replaced instead of presented. The package's own
// rules (when a cart is stale, when a preload is reused) are tested in packages/biometric-sign-in; here
// `isStaleCart` is a fake of them. Run: npm test (from demo-app).
import { describe, expect, it, vi } from 'vitest';
import type { AppCart } from 'capacitor-shopify-biometric-sign-in';

import type { Cart } from '../lib/storefront';
import { makeCart } from '../test/fixtures';
import { CART_CUSTOMER_KEY, createAccountCart } from './accountCart';

/** The app with a fake package, cart store and storage. `who` is who is signed in to the app. */
function setup(saved?: string) {
  const state = { who: undefined as string | undefined, cart: makeCart('c1', [['l1', 1]]) as Cart | null };
  const values = new Map(saved ? [[CART_CUSTOMER_KEY, saved]] : []);
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const accounts = {
    isSignedIn: () => state.who !== undefined,
    isStaleCart: (cart: AppCart) => cart.attached && cart.attachedCustomerId !== state.who,
    checkOutCart: vi.fn(async (cart: AppCart) => {
      if (accounts.isStaleCart(cart)) throw Object.assign(new Error('stale'), { code: 'NOT_SIGNED_IN' });
      if (state.who) Object.assign(cart, { attached: true, attachedCustomerId: state.who });
      return { presented: true };
    }),
    preloadCart: vi.fn(async (cart: AppCart) => {
      if (state.who) Object.assign(cart, { attached: true, attachedCustomerId: state.who });
      cart.preloaded = { url: 'https://shop.example/signed-in', at: 1 };
    }),
    present: vi.fn(async () => ({ presented: true })),
    copyCart: vi.fn(async () => ({ id: 'c2', checkoutUrl: 'https://shop.example/c2', attached: false })),
  };
  const cart = {
    get: () => ({ cart: state.cart }),
    clear: vi.fn(async () => {
      state.cart = null;
    }),
    adopt: vi.fn(async (id: string) => {
      state.cart = makeCart(id, [['l1', 1]]);
    }),
  };
  const link = createAccountCart({ accounts, cart, storage });
  const url = state.cart!.checkoutUrl;
  return { link, accounts, cart, state, values, url };
}

describe('checkout for the current cart', () => {
  it('remembers who the cart was attached to, also across a restart', async () => {
    const app = setup();
    app.state.who = 'ada';
    expect(await app.link.open(app.url, 'c1')).toEqual({ presented: true });
    const record = app.values.get(CART_CUSTOMER_KEY)!;
    expect(JSON.parse(record)).toEqual({ id: 'c1', attached: true, attachedCustomerId: 'ada' });

    const restarted = setup(record);
    await restarted.link.loaded;
    expect(restarted.link.holder.get()?.attached).toBe(true);
  });

  it('replaces an attached cart instead of presenting it once signed out', async () => {
    const app = setup(JSON.stringify({ id: 'c1', attached: true, attachedCustomerId: 'ada' }));
    await expect(app.link.open(app.url, 'c1')).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(app.accounts.present).not.toHaveBeenCalled();
    expect(app.cart.clear).toHaveBeenCalled();
    expect(app.cart.adopt).toHaveBeenCalledWith('c2');
    expect(JSON.parse(app.values.get(CART_CUSTOMER_KEY)!)).toMatchObject({ id: 'c2', attached: false });
  });

  it('also refuses a stale cart when the testing switch skips attaching', async () => {
    const app = setup(JSON.stringify({ id: 'c1', attached: true, attachedCustomerId: 'ada' }));
    await expect(app.link.open(app.url, 'c1', { skipAttach: true })).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(app.accounts.present).not.toHaveBeenCalled();
  });

  it("presents the cart's own URL when attaching fails without a connection", async () => {
    const app = setup();
    app.state.who = 'ada';
    app.accounts.checkOutCart.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'REQUEST_FAILED' }));
    expect(await app.link.open(app.url, 'c1')).toEqual({ presented: true });
    expect(app.accounts.present).toHaveBeenCalledWith({ url: app.url, cartId: 'c1' });
  });

  it('passes on any other rejection', async () => {
    const app = setup();
    app.accounts.checkOutCart.mockRejectedValueOnce(Object.assign(new Error('bad'), { code: 'INVALID_URL' }));
    await expect(app.link.open(app.url, 'c1')).rejects.toMatchObject({ code: 'INVALID_URL' });
  });
});

describe('preload', () => {
  it('attaches the customer and keeps the preloaded URL for checkout, without saving it', async () => {
    const app = setup();
    app.state.who = 'ada';
    await app.link.preload(app.url);
    expect(app.values.get(CART_CUSTOMER_KEY)).not.toContain('signed-in');
    await app.link.open(app.url, 'c1');
    expect(app.accounts.checkOutCart.mock.lastCall![0].preloaded?.url).toBe('https://shop.example/signed-in');
  });

  it('ignores a URL that is no longer the cart’s', async () => {
    const app = setup();
    await app.link.preload('https://shop.example/old');
    expect(app.accounts.preloadCart).not.toHaveBeenCalled();
  });
});

describe('replaceIfStale', () => {
  it('leaves a guest cart and the signed-in customer’s own cart alone', async () => {
    const app = setup();
    await app.link.replaceIfStale();
    app.state.who = 'ada';
    await app.link.open(app.url, 'c1');
    await app.link.replaceIfStale();
    expect(app.cart.clear).not.toHaveBeenCalled();
  });

  it('leaves the cart empty, never the old one, when it cannot be copied', async () => {
    const app = setup(JSON.stringify({ id: 'c1', attached: true, attachedCustomerId: 'ada' }));
    app.accounts.copyCart.mockRejectedValueOnce(new Error('offline'));
    await app.link.replaceIfStale();
    expect(app.link.holder.get()).toBeUndefined();
    expect(app.cart.adopt).not.toHaveBeenCalled();
  });
});
