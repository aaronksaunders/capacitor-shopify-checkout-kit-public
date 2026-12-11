/**
 * The sample controls and listeners in main.ts, with a fake DOM and a fake plugin.
 * Run with `npm test` in example-app/.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin; `listeners` holds what main.ts registered, by event name. */
const plugin = vi.hoisted(() => ({
  listeners: new Map<string, (event?: unknown) => void>(),
  addListener: vi.fn(),
  present: vi.fn(),
  dismiss: vi.fn(),
  configureCustomerAccounts: vi.fn(),
  getCustomerOrders: vi.fn(),
  getCustomerProfile: vi.fn(),
  signOutCustomer: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));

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
  plugin.addListener.mockReset().mockImplementation(async (name: string, listener: () => void) => {
    plugin.listeners.set(name, listener);
  });
  // Customer accounts need all four settings; the orders buttons reject without them.
  vi.stubEnv('VITE_SHOPIFY_STORE_DOMAIN', 'shop.myshopify.com');
  vi.stubEnv('VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN', 'token');
  vi.stubEnv('VITE_SHOPIFY_CA_SHOP_ID', '123');
  vi.stubEnv('VITE_SHOPIFY_CA_CLIENT_ID', 'client');
  plugin.configureCustomerAccounts.mockReset().mockResolvedValue({ signedIn: false });
  plugin.getCustomerOrders.mockReset();
  plugin.getCustomerProfile.mockReset();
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
    plugin.listeners.get('checkoutComplete')!({ checkout: { id: '1' } });

    expect(element('checkout-url').value).toBe('');
    expect(element('cart-status').textContent).toBe('');
  });

  it('keeps the URL after a dismissal without completion', () => {
    plugin.listeners.get('checkoutDismiss')!();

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
    plugin.listeners.get('customerSessionChange')!(event);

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
    plugin.listeners.get('customerSessionChange')!({ signedIn: true, reason: 'signedIn', customer: { id: 'B' } });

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
    plugin.listeners.get('customerSessionChange')!({ signedIn: false, reason: 'signedOut' });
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
