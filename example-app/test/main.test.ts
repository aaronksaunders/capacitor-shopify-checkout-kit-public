/**
 * The sample controls and listeners in main.ts, with a fake DOM, a fake plugin and fake App, Preferences and
 * biometric plugins: presenting, the event listeners, the account screens of biometric sign-in, checkout of the
 * cart (prefilled only when signed in) and the customer buttons, which work only when signed in.
 * Run with `npm test` in example-app/.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin; `listeners` holds what main.ts registered, by event name. */
const plugin = vi.hoisted(() => ({
  listeners: new Map<string, ((event?: unknown) => unknown)[]>(),
  addListener: vi.fn(),
  present: vi.fn(),
  preload: vi.fn(),
  clearPreload: vi.fn(),
  attachCustomerToCart: vi.fn(),
  getCustomerSession: vi.fn(),
  signInCustomer: vi.fn(),
  dismiss: vi.fn(),
  configureCustomerAccounts: vi.fn(),
  getCustomerOrders: vi.fn(),
  getCustomerProfile: vi.fn(),
  signOutCustomer: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));

/** Calls every listener main.ts and its modules registered for `name`, and waits for async ones. */
async function emit(name: string, event?: unknown): Promise<void> {
  await Promise.all((plugin.listeners.get(name) ?? []).map((listener) => listener(event)));
}

/** Stands in for @capacitor/app, @capacitor/preferences and the biometric plugin. */
const native = vi.hoisted(() => ({
  appListeners: new Map<string, () => unknown>(),
  prefs: new Map<string, string>(),
  isAvailable: vi.fn(),
  verifyIdentity: vi.fn(),
}));
vi.mock('@capacitor/app', () => ({
  App: { addListener: async (name: string, listener: () => unknown) => native.appListeners.set(name, listener) },
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: native.prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void native.prefs.set(key, value),
    remove: async ({ key }: { key: string }) => void native.prefs.delete(key),
  },
}));
vi.mock('@capgo/capacitor-native-biometric', () => ({
  BiometricAuthError: { USER_CANCEL: 16, SYSTEM_CANCEL: 15, APP_CANCEL: 14 },
  BiometryType: { TOUCH_ID: 1, FACE_ID: 2, FINGERPRINT: 3, FACE_AUTHENTICATION: 4 },
  NativeBiometric: { isAvailable: native.isAvailable, verifyIdentity: native.verifyIdentity },
}));

/** The customer the fake plugin holds a session for. */
const ALICE = { id: 'gid://shopify/Customer/1', email: 'alice@example.com', firstName: 'Alice' };
/** The package's mark that this installation has started before. */
const STARTED = 'biometricSignInCustomer.started';
/** A stored Shopify session for `ALICE`. */
const SIGNED_IN = { signedIn: true, customer: ALICE };

/** Stands in for the Storefront API calls; the URL helper stays real. */
const store = vi.hoisted(() => ({ fetchProducts: vi.fn(), addToCart: vi.fn() }));
vi.mock('../src/storefront', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/storefront')>()),
  fetchProducts: store.fetchProducts,
  addToCart: store.addToCart,
}));

/** Just the DOM surface main.ts and log.ts touch. */
class FakeElement {
  /** The input's or picker's value. */
  value = '';
  /** Text set on the element. */
  textContent = '';
  /** CSS classes set on the element. */
  className = '';
  /** Whether the control is disabled. */
  disabled = false;
  /** Checkbox state. */
  checked = false;
  /** Whether the element is hidden. */
  hidden = false;
  /** Appended and prepended nodes. */
  children: FakeElement[] = [];
  /** Recorded listeners, by event name. */
  private handlers = new Map<string, () => void>();
  /** Records a listener by event name. */
  addEventListener(type: string, handler: () => void) {
    this.handlers.set(type, handler);
  }
  /** Runs the recorded click handler. */
  click() {
    this.handlers.get('click')?.();
  }
  /** Attributes are not inspected by these tests. */
  setAttribute() {}
  /** No keyboard to close here. */
  blur() {}
  /** Adds children at the end. */
  append(...nodes: FakeElement[]) {
    this.children.push(...nodes);
  }
  /** Adds a child at the start. */
  prepend(node: FakeElement) {
    this.children.unshift(node);
  }
  /** Removes all children. */
  replaceChildren(...nodes: FakeElement[]) {
    this.children = nodes;
  }
}

/** A valid checkout URL. */
const URL_OK = 'https://shop.example.com/cart/c/1';
/** The fake page, by element id; rebuilt for every test. */
let elements: Map<string, FakeElement>;
/** The element with `id`, created on first use. */
const element = (id: string): FakeElement => {
  if (!elements.has(id)) elements.set(id, new FakeElement());
  return elements.get(id)!;
};

/** Log entries, oldest first, without their timestamps. */
const entries = () =>
  element('event-log')
    .children.map(({ children: [heading, body] }) => ({
      name: heading.textContent.replace(/^\S+ /, ''),
      payload: body ? JSON.parse(body.textContent) : undefined,
    }))
    .reverse();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  elements = new Map();
  vi.stubGlobal('document', {
    readyState: 'complete',
    getElementById: element,
    createElement: () => new FakeElement(),
  });
  plugin.listeners.clear();
  plugin.addListener.mockReset().mockImplementation(async (name: string, listener: () => unknown) => {
    plugin.listeners.set(name, [...(plugin.listeners.get(name) ?? []), listener]);
  });
  native.appListeners.clear();
  native.prefs.clear();
  // This installation has started before, so a stored session is not ended at start-up.
  native.prefs.set(STARTED, '1');
  native.isAvailable.mockReset().mockResolvedValue({ isAvailable: true });
  native.verifyIdentity.mockReset().mockResolvedValue(undefined);
  plugin.preload.mockReset().mockResolvedValue(undefined);
  plugin.clearPreload.mockReset().mockResolvedValue(undefined);
  plugin.attachCustomerToCart
    .mockReset()
    .mockResolvedValue({ checkoutUrl: `${URL_OK}?attached=1`, customerId: ALICE.id });
  plugin.getCustomerSession.mockReset().mockResolvedValue(SIGNED_IN);
  plugin.signInCustomer.mockReset().mockResolvedValue(SIGNED_IN);
  // Customer accounts need all four settings; the orders buttons reject without them.
  vi.stubEnv('VITE_SHOPIFY_STORE_DOMAIN', 'shop.myshopify.com');
  vi.stubEnv('VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN', 'token');
  vi.stubEnv('VITE_SHOPIFY_CA_SHOP_ID', '123');
  vi.stubEnv('VITE_SHOPIFY_CA_CLIENT_ID', 'client');
  // A stored session and no biometric sign-in: the app starts signed in, so the customer buttons work.
  plugin.configureCustomerAccounts.mockReset().mockResolvedValue(SIGNED_IN);
  plugin.getCustomerOrders.mockReset();
  plugin.getCustomerProfile.mockReset().mockResolvedValue({ addresses: [] });
  plugin.signOutCustomer.mockReset().mockResolvedValue(undefined);
  plugin.present.mockReset().mockResolvedValue({ presented: true });
  plugin.dismiss.mockReset().mockResolvedValue(undefined);
  store.fetchProducts
    .mockReset()
    .mockResolvedValue([
      { title: 'Board', price: '1.00 USD', variantId: 'gid://shopify/ProductVariant/1', availableForSale: true },
    ]);
  store.addToCart
    .mockReset()
    .mockResolvedValue({ id: 'gid://shopify/Cart/1', checkoutUrl: `${URL_OK}?key=k`, totalQuantity: 1 });
  await import('../src/main');
  await vi.advanceTimersByTimeAsync(0);
  element('checkout-url').value = ` ${URL_OK} `;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Present, then dismiss after 3 s', () => {
  it('dismisses three seconds after presenting, not before', async () => {
    element('present-then-dismiss').click();
    await vi.advanceTimersByTimeAsync(2999);

    expect(plugin.present).toHaveBeenCalledExactlyOnceWith({ url: URL_OK });
    expect(plugin.dismiss).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(plugin.dismiss).toHaveBeenCalledOnce();
    expect(entries().map((entry) => entry.name)).toEqual(['present resolved', 'dismiss resolved']);
  });

  it('does not dismiss when nothing new was presented', async () => {
    plugin.present.mockResolvedValue({ presented: false });
    element('present-then-dismiss').click();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(plugin.dismiss).not.toHaveBeenCalled();
  });

  it('logs a rejected present and does not dismiss', async () => {
    plugin.present.mockRejectedValue(Object.assign(new Error('no'), { code: 'INVALID_URL' }));
    element('present-then-dismiss').click();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(plugin.dismiss).not.toHaveBeenCalled();
    expect(entries()).toEqual([{ name: 'present rejected', payload: { message: 'no', code: 'INVALID_URL' } }]);
  });
});

describe('Present twice', () => {
  it('presents again without waiting and logs both results', async () => {
    /** Resolves the first, still pending, `present` call. */
    let finishFirst: (result: unknown) => void = () => {};
    plugin.present
      .mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
      .mockResolvedValueOnce({ presented: false });
    element('present-twice').click();

    // Both calls are made while the first is still pending.
    expect(plugin.present.mock.calls).toEqual([[{ url: URL_OK }], [{ url: URL_OK }]]);

    finishFirst({ presented: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(entries()).toEqual(
      expect.arrayContaining([
        { name: 'present #1 resolved', payload: { call: 1, presented: true } },
        { name: 'present #2 resolved', payload: { call: 2, presented: false } },
      ]),
    );
    expect(entries()).toHaveLength(2);
  });
});

describe('checkoutComplete', () => {
  it('clears the used checkout URL and cart status', () => {
    element('cart-status').textContent = 'Cart: 1 item(s).';
    void emit('checkoutComplete', { checkout: { id: '1' } });

    expect(element('checkout-url').value).toBe('');
    expect(element('cart-status').textContent).toBe('');
  });

  it('keeps the URL after a dismissal without completion', () => {
    void emit('checkoutDismiss');

    expect(element('checkout-url').value).toBe(` ${URL_OK} `);
  });
});

describe('the previous customer leaves nothing behind', () => {
  /** Loads the first page of orders (one more page exists) so a cursor and a logged payload are held. */
  async function loadFirstPage(): Promise<void> {
    plugin.getCustomerOrders.mockResolvedValueOnce({
      orders: [{ id: 'gid://shopify/Order/1', name: '#A-SECRET' }],
      hasNextPage: true,
      endCursor: 'A-cursor',
    });
    element('load-orders').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.stringify(entries())).toContain('#A-SECRET');
  }

  /** Taps "Next page" and returns the log entry names. */
  async function tapNextPage(): Promise<string[]> {
    element('next-orders').click();
    await vi.advanceTimersByTimeAsync(0);
    return entries().map((entry) => entry.name);
  }

  it.each([
    ['expired', { signedIn: false, reason: 'expired' }],
    ['signed out', { signedIn: false, reason: 'signedOut' }],
  ])('drops the cursor and the logged orders when the session is %s', async (_name, event) => {
    await loadFirstPage();
    await emit('customerSessionChange', event);
    await vi.advanceTimersByTimeAsync(0);

    expect(JSON.stringify(entries())).not.toContain('#A-SECRET');
    expect(await tapNextPage()).toContain('getCustomerOrders (next page) rejected');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('drops the cursor and the logged orders when Sign out is tapped', async () => {
    await loadFirstPage();
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(0);

    expect(JSON.stringify(entries())).not.toContain('#A-SECRET');
    expect(await tapNextPage()).toContain('getCustomerOrders (next page) rejected');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('also clears the log when a sign-in replaces another customer, and drops the cursor', async () => {
    await loadFirstPage();
    await emit('customerSessionChange', { signedIn: true, reason: 'signedIn', customer: { id: 'B' } });
    await vi.advanceTimersByTimeAsync(0);

    expect(JSON.stringify(entries())).not.toContain('#A-SECRET');
    expect(await tapNextPage()).toContain('getCustomerOrders (next page) rejected');
  });

  it('logs no profile, address, order or tracking answer that arrives after the session ended', async () => {
    plugin.getCustomerProfile.mockReturnValueOnce(
      new Promise((resolve) =>
        setTimeout(() => resolve({ displayName: 'Alice', addresses: [{ id: 'a1', address1: '1 Private Rd' }] }), 50),
      ),
    );
    element('list-addresses').click();
    await vi.advanceTimersByTimeAsync(0);
    void emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    await vi.advanceTimersByTimeAsync(100);

    expect(JSON.stringify(entries())).not.toContain('1 Private Rd');
    expect(entries().map((entry) => entry.name)).toContain('getCustomerProfile (addresses) rejected');
  });
});

describe('Dev store password workaround', () => {
  /** Loads the products and taps the first "Add to cart". */
  async function addFirstProduct(): Promise<void> {
    element('load-products').click();
    await vi.advanceTimersByTimeAsync(0);
    const [item] = element('products').children;
    item.children[1].click();
    await vi.advanceTimersByTimeAsync(0);
  }

  it('fills in the cart URL unchanged when off', async () => {
    await addFirstProduct();
    expect(element('checkout-url').value).toBe(`${URL_OK}?key=k`);
    expect(entries().at(-1)).toMatchObject({ name: 'addToCart resolved', payload: { devStoreWorkaround: false } });
  });

  it('adds channel=headless-storefronts when on', async () => {
    element('dev-store-workaround').checked = true;
    await addFirstProduct();
    expect(element('checkout-url').value).toBe(`${URL_OK}?key=k&channel=headless-storefronts`);
    expect(entries().at(-1)).toMatchObject({ payload: { devStoreWorkaround: true } });
  });
});

describe('Startup', () => {
  it('waits for the window load event before listening when the page is still loading', async () => {
    vi.resetModules();
    plugin.addListener.mockClear();
    let onLoad: (() => void) | undefined;
    vi.stubGlobal('document', {
      readyState: 'loading',
      getElementById: element,
      createElement: () => new FakeElement(),
    });
    vi.stubGlobal('window', { addEventListener: (_type: string, handler: () => void) => (onLoad = handler) });
    await import('../src/main');
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.addListener).not.toHaveBeenCalled();

    onLoad?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.addListener).toHaveBeenCalledWith('checkoutComplete', expect.any(Function));
  });
});

/** Loads the products and taps the first "Add to cart", which creates cart 1. */
async function addToCartOnce(): Promise<void> {
  element('load-products').click();
  await vi.advanceTimersByTimeAsync(0);
  element('products').children[0].children[1].click();
  await vi.advanceTimersByTimeAsync(0);
}

/** Restarts main.ts with `session` stored by the plugin and, when `biometric`, biometric sign-in on for Alice. */
async function restart(session: unknown, biometric: boolean): Promise<void> {
  vi.resetModules();
  elements = new Map();
  plugin.listeners.clear();
  native.appListeners.clear();
  if (biometric) native.prefs.set('biometricSignInCustomer', JSON.stringify({ id: ALICE.id, email: ALICE.email }));
  plugin.configureCustomerAccounts.mockResolvedValue(session);
  plugin.getCustomerSession.mockResolvedValue(session);
  await import('../src/main');
  await vi.advanceTimersByTimeAsync(0);
}

/** Which of the three screens is visible. */
const screen = () =>
  ['signed-out-screen', 'biometric-screen', 'signed-in-screen'].filter((id) => !element(id).hidden);

describe('Account screens', () => {
  it('starts signed in from a stored session without biometric sign-in, and offers to turn it on', async () => {
    expect(screen()).toEqual(['signed-in-screen']);
    expect(element('account-status').textContent).toBe('Signed in as Alice.');
    expect(element('enable-biometric').hidden).toBe(false);
    expect(element('disable-biometric').hidden).toBe(true);
    expect(element('load-orders').disabled).toBe(false);
  });

  it('does not offer biometric sign-in when the device has none', async () => {
    native.isAvailable.mockResolvedValue({ isAvailable: false });
    await restart(SIGNED_IN, false);
    expect(element('enable-biometric').hidden).toBe(true);
  });

  it('starts on signedOut without a session, with the customer buttons disabled', async () => {
    await restart({ signedIn: false }, false);
    expect(screen()).toEqual(['signed-out-screen']);
    expect(element('load-orders').disabled).toBe(true);
    expect(element('track-order').disabled).toBe(true);
  });

  it('shows why when customer accounts cannot be configured', async () => {
    await restart({ signedIn: false }, false);
    // A fresh module, so accounts are not started yet.
    plugin.configureCustomerAccounts.mockRejectedValue(Object.assign(new Error('nope'), { code: 'UNIMPLEMENTED' }));
    vi.resetModules();
    elements = new Map();
    await import('../src/main');
    await vi.advanceTimersByTimeAsync(0);
    expect(screen()).toEqual([]);
    expect(element('account-status').textContent).toBe('Customer accounts unavailable.');
  });

  it('names the .env setting that is missing', async () => {
    vi.stubEnv('VITE_SHOPIFY_CA_CLIENT_ID', 'your-customer-account-client-id');
    await restart({ signedIn: false }, false);
    expect(screen()).toEqual([]);
    expect(element('account-status').textContent).toContain('clientId is missing');
  });

  it('asks for Face ID first when biometric sign-in is on, and hides the customer name', async () => {
    await restart(SIGNED_IN, true);
    expect(screen()).toEqual(['biometric-screen']);
    expect(element('account-status').textContent).not.toContain('Alice');
    expect(element('load-orders').disabled).toBe(true);
  });

  it('signs in with Face ID', async () => {
    await restart(SIGNED_IN, true);
    element('biometric-sign-in').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.verifyIdentity).toHaveBeenCalledOnce();
    expect(screen()).toEqual(['signed-in-screen']);
    expect(element('disable-biometric').hidden).toBe(false);
  });

  it('stays on the Face ID screen when the prompt is cancelled', async () => {
    await restart(SIGNED_IN, true);
    native.verifyIdentity.mockRejectedValue({ code: '16' });
    element('biometric-sign-in').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(entries().at(-1)).toMatchObject({ payload: { outcome: 'cancelled' } });
    expect(screen()).toEqual(['biometric-screen']);
  });

  it('shows signedOut when Shopify ended the session before Face ID', async () => {
    await restart(SIGNED_IN, true);
    plugin.getCustomerSession.mockResolvedValue({ signedIn: false });
    element('biometric-sign-in').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.verifyIdentity).not.toHaveBeenCalled();
    expect(screen()).toEqual(['signed-out-screen']);
  });

  it('turns biometric sign-in on after the prompt, then Sign out keeps the Shopify session', async () => {
    element('enable-biometric').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(native.prefs.get('biometricSignInCustomer')!)).toEqual({ id: ALICE.id, email: ALICE.email });

    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
    expect(plugin.clearPreload).toHaveBeenCalledOnce();
    expect(screen()).toEqual(['biometric-screen']);
  });

  it('Sign out without biometric sign-in is the plugin sign-out, with the cart', async () => {
    await addToCartOnce();
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.signOutCustomer).toHaveBeenCalledWith({ cartId: 'gid://shopify/Cart/1' });
  });

  it('Use email instead prefills the saved email and signs in', async () => {
    await restart(SIGNED_IN, true);
    element('use-email').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.signInCustomer).toHaveBeenCalledWith(expect.objectContaining({ loginHint: ALICE.email }));
    expect(screen()).toEqual(['signed-in-screen']);
  });

  it('turns biometric sign-in off when someone else signs in', async () => {
    await restart(SIGNED_IN, true);
    plugin.signInCustomer.mockResolvedValue({ signedIn: true, customer: { id: 'gid://shopify/Customer/2' } });
    element('use-email').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.prefs.has('biometricSignInCustomer')).toBe(false);
  });

  it('Forget this device removes the preference and ends the Shopify session', async () => {
    await restart(SIGNED_IN, true);
    plugin.signOutCustomer.mockImplementation(async () => {
      plugin.getCustomerSession.mockResolvedValue({ signedIn: false });
      await emit('customerSessionChange', { signedIn: false, reason: 'signedOut' });
    });
    element('forget-device').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.prefs.has('biometricSignInCustomer')).toBe(false);
    expect(plugin.signOutCustomer).toHaveBeenCalledOnce();
    expect(screen()).toEqual(['signed-out-screen']);
  });

  it('signs out of the app after five minutes in the background when biometric sign-in is on', async () => {
    await restart(SIGNED_IN, true);
    element('biometric-sign-in').click();
    await vi.advanceTimersByTimeAsync(0);
    native.appListeners.get('pause')!();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1);
    await native.appListeners.get('resume')!();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen()).toEqual(['biometric-screen']);
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
  });

  it('shows signedOut when the session expires while signed in', async () => {
    await emit('customerSessionChange', { signedIn: false, reason: 'expired' });
    await vi.advanceTimersByTimeAsync(0);
    expect(screen()).toEqual(['signed-out-screen']);
  });

  it('logs session changes without the customer', async () => {
    await emit('customerSessionChange', { signedIn: true, reason: 'signedIn', customer: ALICE });
    expect(JSON.stringify(entries())).not.toContain('alice@example.com');
  });
});

describe('biometric sign-in edge cases', () => {
  /** Restarts with biometric sign-in on and signs in with it. */
  async function signedInWithBiometric(): Promise<void> {
    await restart(SIGNED_IN, true);
    element('biometric-sign-in').click();
    await vi.advanceTimersByTimeAsync(0);
  }

  /** Backgrounds the app for more than five minutes and brings it back. */
  async function awayTooLong(): Promise<void> {
    native.appListeners.get('pause')!();
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1);
    await native.appListeners.get('resume')!();
    await vi.advanceTimersByTimeAsync(0);
  }

  it('does not start signed in on a reinstall, where only the Shopify session survived', async () => {
    native.prefs.clear();
    await restart(SIGNED_IN, false);
    expect(plugin.signOutCustomer).toHaveBeenCalledOnce();
    expect(screen()).toEqual(['signed-out-screen']);
  });

  it('does not sign out under an open checkout, and does when it closes', async () => {
    await signedInWithBiometric();
    element('present').click();
    await vi.advanceTimersByTimeAsync(0);
    await awayTooLong();
    expect(screen()).toEqual(['signed-in-screen']);
    await emit('checkoutDismiss');
    await vi.advanceTimersByTimeAsync(0);
    expect(screen()).toEqual(['biometric-screen']);
  });

  it('keeps biometric sign-in on when Forget this device cannot end the session', async () => {
    await restart(SIGNED_IN, true);
    plugin.signOutCustomer.mockRejectedValue(Object.assign(new Error('offline'), { code: 'REQUEST_FAILED' }));
    element('forget-device').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.prefs.has('biometricSignInCustomer')).toBe(true);
  });

  it('gives the biometric prompt three attempts and the passcode no part in turning it on', async () => {
    element('enable-biometric').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.verifyIdentity).toHaveBeenCalledWith(expect.objectContaining({ useFallback: false, maxAttempts: 3 }));
  });
});

describe('Customer data only when signed in', () => {
  it('rejects order, profile and tracking calls on the Face ID screen without calling the plugin', async () => {
    await restart(SIGNED_IN, true);
    for (const id of ['load-orders', 'load-profile', 'list-addresses', 'track-order']) element(id).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.getCustomerOrders).not.toHaveBeenCalled();
    expect(plugin.getCustomerProfile).not.toHaveBeenCalled();
    expect(entries().map((entry) => entry.name)).toEqual(
      expect.arrayContaining(['getCustomerOrders rejected', 'getOrderTracking rejected']),
    );
  });

  it('drops a profile answer that arrives after the app signed out', async () => {
    native.prefs.set('biometricSignInCustomer', JSON.stringify({ id: ALICE.id }));
    plugin.getCustomerProfile.mockReturnValueOnce(
      new Promise((resolve) => setTimeout(() => resolve({ addresses: [{ address1: '1 Private Rd' }] }), 50)),
    );
    element('list-addresses').click();
    await vi.advanceTimersByTimeAsync(0);
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(100);
    expect(JSON.stringify(entries())).not.toContain('1 Private Rd');
  });
});

describe('Check out cart', () => {
  it('attaches the customer and presents the URL attaching returned when signed in', async () => {
    await addToCartOnce();
    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.attachCustomerToCart).toHaveBeenCalledWith({ cartId: 'gid://shopify/Cart/1' });
    expect(plugin.present).toHaveBeenCalledWith({ url: `${URL_OK}?attached=1` });
  });

  it('presents the guest URL without attaching when signed out', async () => {
    await restart({ signedIn: false }, false);
    await addToCartOnce();
    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(plugin.attachCustomerToCart).not.toHaveBeenCalled();
    expect(plugin.present).toHaveBeenCalledWith({ url: `${URL_OK}?key=k` });
  });

  it('forgets an attached cart when Sign out keeps the Shopify session', async () => {
    native.prefs.set('biometricSignInCustomer', JSON.stringify({ id: ALICE.id }));
    await addToCartOnce();
    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(element('checkout-url').value).toBe('');

    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(entries().at(-1)).toMatchObject({ name: 'checkOutCart rejected' });
    expect(plugin.present).toHaveBeenCalledOnce();
  });

  it('keeps a cart that was never attached when Sign out keeps the Shopify session', async () => {
    native.prefs.set('biometricSignInCustomer', JSON.stringify({ id: ALICE.id }));
    await addToCartOnce();
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(element('checkout-url').value).toBe(`${URL_OK}?key=k`);
  });

  it('forgets an attached cart when the session expires', async () => {
    await addToCartOnce();
    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    await emit('customerSessionChange', { signedIn: false, reason: 'expired' });
    await vi.advanceTimersByTimeAsync(0);
    expect(element('checkout-url').value).toBe('');
  });

  it('does not present when the app signed out while attaching', async () => {
    native.prefs.set('biometricSignInCustomer', JSON.stringify({ id: ALICE.id }));
    await addToCartOnce();
    plugin.attachCustomerToCart.mockReturnValueOnce(
      new Promise((resolve) => setTimeout(() => resolve({ checkoutUrl: `${URL_OK}?attached=1` }), 50)),
    );
    element('check-out').click();
    await vi.advanceTimersByTimeAsync(0);
    element('sign-out').click();
    await vi.advanceTimersByTimeAsync(100);
    expect(plugin.present).not.toHaveBeenCalled();
    expect(element('checkout-url').value).toBe('');
  });
});
