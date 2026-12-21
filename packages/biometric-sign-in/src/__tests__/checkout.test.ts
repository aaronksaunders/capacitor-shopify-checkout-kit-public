// Checkout in src/biometric-sign-in.ts and src/storefront-cart.ts: the guard that keeps the sign-out
// after time away from interrupting a payment, that sign-out itself, and the rule that a cart which
// may carry a customer is never presented to anyone else. The native modules are fakes.ts.
//
//   npx vitest run src/__tests__/checkout.test.ts   (in packages/biometric-sign-in)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppCart } from '../index.js';
import { ACCOUNTS, ANA, BO, KEY, newCart, settle, setup, started } from './fakes.js';

/** Longer than the default time away. */
const AWAY = 6 * 60 * 1000;
/** A customer with biometric sign-in on, signed in to the app. */
const signedInWithBiometrics = async (options?: Parameters<typeof started>[0]) => {
  const fakes = await started({ session: ANA, biometricFor: ANA, ...options });
  await fakes.accounts.signInWithBiometrics();
  return fakes;
};
/** The one line the tests buy. */
const LINES = [{ merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 1 }];

/** A `fetch` answer. */
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => vi.useFakeTimers());

afterEach(() => vi.useRealTimers());

describe('sign-out after time away', () => {
  it('signs out of the app after more than five minutes, keeping the session', async () => {
    const { accounts, app, plugin } = await signedInWithBiometrics();
    await app.away(AWAY);
    expect(await accounts.accountState()).toMatchObject({ kind: 'biometricSignIn' });
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
  });

  it('does not after a shorter time, or on a resume without a pause', async () => {
    const { accounts, app } = await signedInWithBiometrics();
    await app.away(60_000);
    vi.setSystemTime(Date.now() + AWAY);
    app.emit('resume');
    await settle();
    expect(accounts.isSignedIn()).toBe(true);
  });

  it('does not without biometric sign-in', async () => {
    const { accounts, app } = await started({ session: ANA });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(true);
  });

  it('can be turned off or set to another time', async () => {
    const never = await signedInWithBiometrics({ options: { signOutAfterAwayMs: false } });
    await never.app.away(AWAY);
    expect(never.accounts.isSignedIn()).toBe(true);
    const soon = await signedInWithBiometrics({ options: { signOutAfterAwayMs: 1000 } });
    await soon.app.away(2000);
    expect(soon.accounts.isSignedIn()).toBe(false);
  });

  it('signs out when the clock was set back while away', async () => {
    const { accounts, app } = await signedInWithBiometrics();
    await app.away(-60 * 60 * 1000);
    expect(accounts.isSignedIn()).toBe(false);
  });
});

describe('the checkout guard', () => {
  it.each([
    ['checkOut', (a: Fakes) => a.accounts.checkOut(LINES)],
    ['presentCart', (a: Fakes) => a.accounts.presentCart({ lines: LINES })],
    ['present', (a: Fakes) => a.accounts.present({ url: 'https://shop.example/cart' })],
    ['checkOutCart', (a: Fakes) => a.accounts.checkOutCart(newCart())],
  ])('%s holds the sign-out off until checkoutDismiss', async (_name, open) => {
    const fakes = await signedInWithBiometrics();
    await open(fakes);
    await fakes.app.away(AWAY);
    expect(fakes.accounts.isSignedIn()).toBe(true);
    fakes.plugin.emit('checkoutDismiss');
    await fakes.app.away(AWAY);
    expect(fakes.accounts.isSignedIn()).toBe(false);
  });

  it('gives up on a missing checkoutDismiss after 30 minutes', async () => {
    const { accounts, app } = await signedInWithBiometrics();
    await accounts.checkOut(LINES);
    await app.away(31 * 60 * 1000);
    expect(accounts.isSignedIn()).toBe(false);
  });

  it('gives up on a checkout presented further in the future than the limit, as after a clock set back', async () => {
    const { accounts, app } = await signedInWithBiometrics();
    await accounts.checkOut(LINES);
    await app.away(-24 * 60 * 60 * 1000);
    expect(accounts.isSignedIn()).toBe(false);
  });

  it('keeps a checkout open across a small backwards clock correction', async () => {
    const { accounts, app } = await signedInWithBiometrics();
    await accounts.checkOut(LINES);
    await app.away(-60 * 1000);
    expect(accounts.isSignedIn()).toBe(true);
  });

  it('holds off while a presentation is still in flight', async () => {
    const { accounts, app, plugin } = await signedInWithBiometrics();
    plugin.present.mockReturnValueOnce(new Promise(() => undefined));
    void accounts.present({ url: 'https://shop.example/cart' });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(true);
  });

  it('is not cleared by the late checkoutDismiss of a vanished checkout during the next present', async () => {
    const { accounts, app, plugin } = await signedInWithBiometrics();
    await accounts.present({ url: 'https://shop.example/a' });
    plugin.present.mockImplementationOnce(async () => {
      plugin.emit('checkoutDismiss');
      return { presented: true };
    });
    await accounts.present({ url: 'https://shop.example/b' });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(true);
  });

  it('is neither set nor cleared by presented: false or a rejection', async () => {
    const { accounts, app, plugin } = await signedInWithBiometrics();
    await accounts.present({ url: 'https://shop.example/a' });
    plugin.present.mockResolvedValueOnce({ presented: false });
    await accounts.present({ url: 'https://shop.example/b' });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(true);

    plugin.emit('checkoutDismiss');
    plugin.present.mockRejectedValueOnce(new Error('INVALID_URL'));
    await expect(accounts.present({ url: 'x' })).rejects.toThrow('INVALID_URL');
    plugin.present.mockResolvedValueOnce({ presented: false });
    await accounts.present({ url: 'https://shop.example/c' });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(false);
  });
});

describe('a sign-out that came due under an open checkout', () => {
  /** Signed in with biometrics, a checkout open, and back after more than five minutes away. */
  async function dueUnderCheckout() {
    const fakes = await signedInWithBiometrics();
    await fakes.accounts.checkOut(LINES);
    await fakes.app.away(AWAY);
    expect(fakes.accounts.isSignedIn()).toBe(true);
    return fakes;
  }
  /** Lets the age limit of an open checkout pass without leaving the app. */
  const pastTheLimit = () => vi.setSystemTime(Date.now() + 31 * 60 * 1000);
  /** `checkoutDismiss`, then the work it starts. */
  const dismiss = async (fakes: Fakes) => {
    fakes.plugin.emit('checkoutDismiss');
    await settle();
  };

  it('happens when the checkout closes', async () => {
    const fakes = await dueUnderCheckout();
    await dismiss(fakes);
    expect(fakes.accounts.isSignedIn()).toBe(false);
    expect(await fakes.accounts.accountState()).toMatchObject({ kind: 'biometricSignIn' });
    expect(fakes.plugin.clearPreload).toHaveBeenCalledOnce();
  });

  it('happens at a later resume once the checkout is past its age limit', async () => {
    const { accounts, app } = await dueUnderCheckout();
    pastTheLimit();
    await app.away(1000);
    expect(accounts.isSignedIn()).toBe(false);
  });

  it('happens before a later checkout, which is then a guest one', async () => {
    const { accounts, plugin } = await dueUnderCheckout();
    pastTheLimit();
    await accounts.checkOut(LINES);
    expect(plugin.presentCart).toHaveBeenLastCalledWith({ lines: LINES, attachCustomer: false });
    expect(accounts.isSignedIn()).toBe(false);
  });

  it.each([
    ['checkOutCart', (a: Fakes) => a.accounts.checkOutCart(newCart())],
    ['preloadCart', (a: Fakes) => a.accounts.preloadCart(newCart())],
  ])('happens before a later %s, which attaches nobody', async (_name, use) => {
    const fakes = await dueUnderCheckout();
    pastTheLimit();
    await use(fakes);
    expect(fakes.plugin.attachCustomerToCart).not.toHaveBeenCalled();
    expect(fakes.accounts.isSignedIn()).toBe(false);
  });

  it('refuses a cart attached before it, when it comes due while attaching', async () => {
    const { accounts, app, plugin, preferences } = await signedInWithBiometrics();
    /** Answers the pending attach. */
    let attachDone: (result: { checkoutUrl: string }) => void = () => undefined;
    plugin.attachCustomerToCart.mockReturnValueOnce(new Promise((resolve) => (attachDone = resolve)));
    const checkingOut = accounts.checkOutCart(newCart());
    await settle();
    // The resume's own sign-out stalls on reading Preferences, so it is still due when `present` is reached.
    preferences.get.mockReturnValueOnce(new Promise(() => undefined));
    await app.away(AWAY);
    attachDone({ checkoutUrl: 'https://shop.example/one?customer=1' });
    await expect(checkingOut).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(plugin.present).not.toHaveBeenCalled();
    expect(accounts.isSignedIn()).toBe(false);
  });

  it('happens before a later customer read, which then rejects', async () => {
    const { accounts } = await dueUnderCheckout();
    pastTheLimit();
    const read = vi.fn(async () => 1);
    await expect(accounts.customerRead(read)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(read).not.toHaveBeenCalled();
  });

  it('happens before biometric sign-in can be turned off', async () => {
    const { accounts, preferences } = await dueUnderCheckout();
    pastTheLimit();
    expect(await accounts.disableBiometricSignIn()).toMatchObject({ kind: 'biometricSignIn' });
    expect(preferences.values.has(KEY)).toBe(true);
  });

  it('happens when the presentation it waited for opens nothing', async () => {
    const { accounts, app, plugin } = await signedInWithBiometrics();
    /** Answers the pending `present`. */
    let finish: (result: { presented: boolean }) => void = () => undefined;
    plugin.present.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const presenting = accounts.present({ url: 'https://shop.example/cart' });
    await app.away(AWAY);
    expect(accounts.isSignedIn()).toBe(true);
    finish({ presented: false });
    await presenting;
    await settle();
    expect(accounts.isSignedIn()).toBe(false);
  });

  it('waits when checkoutDismiss arrives while the next checkout is being presented', async () => {
    const fakes = await dueUnderCheckout();
    fakes.plugin.present.mockImplementationOnce(async () => {
      fakes.plugin.emit('checkoutDismiss');
      await settle();
      expect(fakes.accounts.isSignedIn()).toBe(true);
      return { presented: true };
    });
    await fakes.accounts.present({ url: 'https://shop.example/b' });
    expect(fakes.accounts.isSignedIn()).toBe(true);
    await dismiss(fakes);
    expect(fakes.accounts.isSignedIn()).toBe(false);
  });

  it.each([
    ['signs in again with email', (a: Fakes) => a.accounts.signInWithEmail()],
    ['signs in again with a biometric', (a: Fakes) => a.accounts.signInWithBiometrics()],
    [
      'signs out and back in',
      async (a: Fakes) => {
        await a.accounts.signOut();
        await a.accounts.signInWithBiometrics();
      },
    ],
  ])('is forgotten when the customer %s', async (_name, act) => {
    const fakes = await dueUnderCheckout();
    await act(fakes);
    await dismiss(fakes);
    expect(fakes.accounts.isSignedIn()).toBe(true);
  });

  it('is forgotten by stop()', async () => {
    const fakes = await dueUnderCheckout();
    await fakes.accounts.stop();
    pastTheLimit();
    await expect(fakes.accounts.customerRead(async () => 1)).resolves.toBe(1);
  });
});

/** The result of `started`. */
type Fakes = Awaited<ReturnType<typeof started>>;

describe('presentCart', () => {
  it('attaches only while signed in to the app, and only unless turned off', async () => {
    const { accounts, plugin } = await started({ session: ANA, biometricFor: ANA });
    await accounts.checkOut(LINES);
    expect(plugin.presentCart).toHaveBeenLastCalledWith({ lines: LINES, attachCustomer: false });
    await accounts.signInWithBiometrics();
    await accounts.checkOut(LINES, { linkAction: 'cancel' });
    expect(plugin.presentCart).toHaveBeenLastCalledWith({ lines: LINES, linkAction: 'cancel', attachCustomer: true });
    await accounts.presentCart({ lines: LINES, attachCustomer: false });
    expect(plugin.presentCart).toHaveBeenLastCalledWith({ lines: LINES, attachCustomer: false });
  });
});

describe('your own cart', () => {
  it('presents the plain URL to a guest', async () => {
    const { accounts, plugin } = await started();
    const cart = newCart();
    await accounts.checkOutCart(cart);
    expect(plugin.attachCustomerToCart).not.toHaveBeenCalled();
    expect(plugin.present).toHaveBeenCalledWith({ url: cart.checkoutUrl, cartId: 'one' });
  });

  it('attaches before presenting when signed in, and marks the cart', async () => {
    const { accounts, plugin } = await started({ session: ANA });
    const cart = newCart();
    await accounts.checkOutCart(cart);
    expect(cart).toMatchObject({ attached: true, attachedCustomerId: ANA.id });
    expect(plugin.present).toHaveBeenCalledWith({ url: 'https://shop.example/one?customer=1', cartId: 'one' });
  });

  it('refuses an attached cart after a sign-out that kept the session', async () => {
    const { accounts, plugin } = await signedInWithBiometrics();
    const cart = newCart();
    await accounts.preloadCart(cart);
    await accounts.signOut();
    expect(accounts.isStaleCart(cart)).toBe(true);
    await expect(accounts.checkOutCart(cart)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    await expect(accounts.preloadCart(cart)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(plugin.present).not.toHaveBeenCalled();
  });

  it('presents nothing when the app signs out while attaching', async () => {
    const { accounts, plugin } = await signedInWithBiometrics();
    plugin.attachCustomerToCart.mockImplementationOnce(async () => {
      await accounts.signOut();
      return { checkoutUrl: 'https://shop.example/prefilled' };
    });
    await expect(accounts.checkOutCart(newCart())).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(plugin.present).not.toHaveBeenCalled();
  });

  it("never presents one customer's cart or preload to another", async () => {
    const { accounts, plugin } = await started({ session: ANA });
    const cart = newCart();
    await accounts.preloadCart(cart);
    plugin.nextSignIn(BO);
    await accounts.signInWithEmail();
    expect(accounts.isStaleCart(cart)).toBe(true);
    await expect(accounts.checkOutCart(cart)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(plugin.present).not.toHaveBeenCalled();
  });

  it('reuses a recent preload for the same customer, and attaches again when it is old', async () => {
    const { accounts, plugin } = await started({ session: ANA });
    const cart = newCart();
    await accounts.preloadCart(cart);
    expect(plugin.preload).toHaveBeenCalledWith({ url: 'https://shop.example/one?customer=1' });
    await accounts.checkOutCart(cart);
    expect(plugin.attachCustomerToCart).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + AWAY);
    await accounts.checkOutCart(cart);
    expect(plugin.attachCustomerToCart).toHaveBeenCalledTimes(2);
  });

  it('does not reuse a guest preload after sign-in', async () => {
    const { accounts, plugin } = await started();
    const cart = newCart();
    await accounts.preloadCart(cart);
    await accounts.signInWithEmail();
    await accounts.checkOutCart(cart);
    expect(plugin.present).toHaveBeenCalledWith({ url: 'https://shop.example/one?customer=1', cartId: 'one' });
  });

  it('judges a saved attached cart without a customer ID by sign-in alone', async () => {
    const { accounts } = await started({ session: ANA });
    expect(accounts.isStaleCart({ ...newCart(), attached: true })).toBe(false);
  });
});

describe('watchCart', () => {
  /** A holder over a variable, copying to a cart named `copy`. */
  const holderOf = (initial: AppCart | undefined) => {
    let cart = initial;
    return {
      get: () => cart,
      set: vi.fn((next: AppCart | undefined) => {
        cart = next;
      }),
      copy: vi.fn(async () => newCart('copy')),
    };
  };
  /** A cart Ana was attached to. */
  const attached = () => ({ ...newCart(), attached: true, attachedCustomerId: ANA.id });

  it.each([
    ['sign-out', (f: Fakes) => f.accounts.signOut()],
    ['expired', async (f: Fakes) => f.plugin.expire()],
    [
      'another customer',
      async (f: Fakes) => {
        f.plugin.nextSignIn(BO);
        await f.accounts.signInWithEmail();
      },
    ],
  ])('replaces an attached cart after %s', async (_name, leave) => {
    const fakes = await started({ session: ANA });
    const holder = holderOf(attached());
    fakes.accounts.watchCart(holder);
    await settle();
    expect(holder.set).not.toHaveBeenCalled();
    await leave(fakes);
    await settle();
    expect(holder.set.mock.calls).toEqual([[undefined], [newCart('copy')]]);
    expect(holder.copy).toHaveBeenCalledWith('one');
  });

  it('replaces a saved attached cart at start-up, and leaves a guest cart alone', async () => {
    const { accounts } = await started();
    const saved = holderOf(attached());
    const guest = holderOf(newCart());
    accounts.watchCart(saved);
    accounts.watchCart(guest);
    await settle();
    expect(saved.get()).toEqual(newCart('copy'));
    expect(guest.set).not.toHaveBeenCalled();
  });

  it('leaves no cart when copying fails, and does not overwrite a newer one', async () => {
    const { accounts } = await started();
    const failing = holderOf(attached());
    failing.copy.mockRejectedValueOnce(new Error('gone'));
    accounts.watchCart(failing);
    const busy = holderOf(attached());
    busy.copy.mockImplementationOnce(async () => {
      busy.set(newCart('newer'));
      return newCart('copy');
    });
    accounts.watchCart(busy);
    await settle();
    expect(failing.get()).toBeUndefined();
    expect(busy.get()).toEqual(newCart('newer'));
  });

  it('copies with the Storefront API by default', async () => {
    const { accounts, fetcher } = await started();
    fetcher
      .mockResolvedValueOnce(
        reply({
          data: {
            cart: {
              lines: {
                nodes: [
                  { quantity: 2, merchandise: { id: 'v' } },
                  { quantity: 1, merchandise: {} },
                ],
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        reply({
          data: { cartCreate: { cart: { id: 'two', checkoutUrl: 'https://shop.example/two' }, userErrors: [] } },
        }),
      );
    const holder = { ...holderOf(attached()), copy: undefined };
    accounts.watchCart(holder);
    await vi.waitFor(() => expect(holder.get()).toEqual(newCart('two')));
    const [url, request] = fetcher.mock.calls[1];
    expect(url).toBe('https://shop.myshopify.com/api/2026-10/graphql.json');
    expect(request?.headers).toMatchObject({ 'X-Shopify-Storefront-Access-Token': 'public-token' });
    expect(JSON.parse(String(request?.body)).variables).toEqual({
      input: { lines: [{ merchandiseId: 'v', quantity: 2 }] },
    });
  });

  it.each([
    ['an HTTP error', [reply({}, 500)], 'HTTP 500'],
    ['a GraphQL error', [reply({ errors: [{ message: 'bad token' }] })], 'bad token'],
    ['a cart that is gone', [reply({ data: { cart: null } })], 'gone'],
    [
      'a refused new cart',
      [
        reply({ data: { cart: { lines: { nodes: [] } } } }),
        reply({ data: { cartCreate: { cart: null, userErrors: [{ message: 'sold out' }] } } }),
      ],
      'sold out',
    ],
    [
      'no new cart and no reason',
      [
        reply({ data: { cart: { lines: { nodes: [] } } } }),
        reply({ data: { cartCreate: { cart: null, userErrors: [] } } }),
      ],
      'No cart returned',
    ],
  ])('copyCart rejects on %s', async (_name, replies, message) => {
    const { accounts, fetcher } = await started();
    for (const each of replies) fetcher.mockResolvedValueOnce(each);
    await expect(accounts.copyCart('one')).rejects.toThrow(message);
  });

  it('copyCart uses the settings trimmed, with the domain lower-cased', async () => {
    const { accounts, fetcher } = setup({
      options: {
        customerAccounts: {
          ...ACCOUNTS,
          storeDomain: ' Shop.MyShopify.com\n',
          storefrontAccessToken: ' public-token\n',
          apiVersion: ' unstable ',
        },
      },
    });
    fetcher.mockResolvedValueOnce(reply({ data: { cart: null } }));
    await expect(accounts.copyCart('one')).rejects.toThrow('gone');
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toBe('https://shop.myshopify.com/api/unstable/graphql.json');
    expect(request?.headers).toMatchObject({ 'X-Shopify-Storefront-Access-Token': 'public-token' });
  });

  it.each([{ storeDomain: 'shop.example.com' }, { apiVersion: '2026-10/../../x' }])(
    'copyCart makes no request with a bad setting %o',
    async (bad) => {
      const { accounts, fetcher } = setup({ options: { customerAccounts: { ...ACCOUNTS, ...bad } } });
      await expect(accounts.copyCart('one')).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
});
