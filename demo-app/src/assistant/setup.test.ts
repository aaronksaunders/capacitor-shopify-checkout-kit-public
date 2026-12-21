// How the demo app sets the assistant up: which `.env` values switch it on (`readAssistantEnv`), what
// it passes to `createAssistant`, and how the plugin's one-time report of a lost order reaches both the
// assistant and the app's own follow-up (`checkPendingOrder`), and the session token source and server
// URLs it shares with ui/api.ts. The package, the plugin, Preferences and the app's services are fakes; the modules are imported afresh for each set of `.env` values.
//
//   npx vitest run src/assistant/setup.test.ts   (in demo-app)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Everything the module under test touches, as fakes. */
const fakes = vi.hoisted(() => ({
  assistant: { fake: 'assistant' },
  getToken: () => Promise.resolve('token'),
  plugin: {
    present: vi.fn(),
    attachCustomerToCart: vi.fn(),
    getCustomerSession: vi.fn(),
    checkPendingCheckout: vi.fn(),
    configureStorefront: vi.fn(),
    addListener: vi.fn(),
  },
  settings: { devStoreWorkaround: false },
  accounts: { isSignedIn: vi.fn(), present: vi.fn(), onAccountChange: vi.fn() },
  createAssistant: vi.fn(),
  createSessionTokenSource: vi.fn(),
  preferences: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
}));
vi.mock('capacitor-shopify-assistant', () => ({
  createAssistant: fakes.createAssistant,
  createSessionTokenSource: fakes.createSessionTokenSource,
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: fakes.plugin }));
vi.mock('../account/accounts', () => ({ accounts: fakes.accounts }));
vi.mock('@capacitor/preferences', () => ({ Preferences: fakes.preferences }));
vi.mock('../services', () => ({ settings: { get: () => fakes.settings, subscribe: () => () => {} } }));

/** A chat endpoint. */
const ENDPOINT = 'https://chat.example/api/chat';
/** A session endpoint. */
const SESSION = 'https://chat.example/api/session';
/** A complete `.env`. */
const ENV = {
  VITE_ASSISTANT_ENDPOINT: ENDPOINT,
  VITE_ASSISTANT_SESSION_URL: SESSION,
  VITE_SHOPIFY_STORE_DOMAIN: 'shop.example',
  VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN: 'public-token',
};

/** Imports the module as an app built with `env` would see it. */
async function load(env: Partial<typeof ENV> = {}) {
  for (const [name, value] of Object.entries({ ...ENV, ...env })) vi.stubEnv(name, value);
  vi.resetModules();
  return import('./setup');
}

/** The configuration the module passed to `createAssistant`. */
function config() {
  expect(fakes.createAssistant).toHaveBeenCalledTimes(1);
  return fakes.createAssistant.mock.calls[0][0];
}

beforeEach(() => {
  fakes.settings.devStoreWorkaround = false;
  fakes.createAssistant.mockReset().mockReturnValue(fakes.assistant);
  fakes.createSessionTokenSource.mockReset().mockReturnValue(fakes.getToken);
  fakes.preferences.get.mockReset().mockResolvedValue({ value: null });
  fakes.preferences.set.mockReset().mockResolvedValue(undefined);
  fakes.preferences.remove.mockReset().mockResolvedValue(undefined);
  for (const method of Object.values(fakes.plugin)) method.mockReset().mockResolvedValue(undefined);
  fakes.plugin.present.mockResolvedValue({ presented: true });
  fakes.plugin.checkPendingCheckout.mockResolvedValue({ status: 'none' });
  fakes.accounts.isSignedIn.mockReset().mockReturnValue(true);
  // The package's `present` passes the options on to the plugin.
  fakes.accounts.present.mockReset().mockImplementation((options) => fakes.plugin.present(options));
  fakes.accounts.onAccountChange.mockReset().mockReturnValue(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('readAssistantEnv', () => {
  /** `readAssistantEnv` of the two URLs. */
  async function read(endpoint: string | undefined, sessionUrl: string | undefined) {
    const { readAssistantEnv } = await load();
    return readAssistantEnv({
      VITE_ASSISTANT_ENDPOINT: endpoint,
      VITE_ASSISTANT_SESSION_URL: sessionUrl,
    } as ImportMetaEnv);
  }

  it('returns both URLs', async () => {
    expect(await read(ENDPOINT, SESSION)).toEqual({ endpoint: ENDPOINT, sessionUrl: SESSION });
  });

  it('trims them', async () => {
    expect(await read(` ${ENDPOINT} `, `${SESSION}\n`)).toEqual({ endpoint: ENDPOINT, sessionUrl: SESSION });
  });

  it('accepts a local http server', async () => {
    expect(await read('http://localhost:3000/api/chat', 'http://localhost:3000/api/session')).not.toBeNull();
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '   '],
    ['relative', '/api/chat'],
    ['without a scheme', 'chat.example/api/chat'],
    ['without slashes', 'https:chat.example'],
    ['not http', 'ftp://chat.example/api/chat'],
    ['an unfilled <host>', 'https://<host>/api/chat'],
  ])('is null when either URL is %s', async (_name, bad) => {
    expect(await read(bad, SESSION)).toBeNull();
    expect(await read(ENDPOINT, bad)).toBeNull();
  });

  it('is null while either URL is still the placeholder', async () => {
    expect(await read('https://your-assistant-host/api/chat', SESSION)).toBeNull();
    expect(await read(ENDPOINT, 'https://your-assistant-host/api/session')).toBeNull();
  });
});

describe('assistant', () => {
  it('is created when the URLs and the Storefront settings are present', async () => {
    const setup = await load();
    expect(setup.assistantAvailable).toBe(true);
    expect(setup.assistant).toBe(fakes.assistant);
  });

  it.each([
    ['the chat URL', { VITE_ASSISTANT_ENDPOINT: '' }],
    ['the session URL', { VITE_ASSISTANT_SESSION_URL: '' }],
    ['the store domain', { VITE_SHOPIFY_STORE_DOMAIN: '' }],
    ['the Storefront token', { VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN: '' }],
    ['a real Storefront token', { VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN: 'your-storefront-access-token' }],
  ])('is null without %s', async (_name, env) => {
    const setup = await load(env);
    expect(setup.assistantAvailable).toBe(false);
    expect(setup.assistant).toBeNull();
    expect(fakes.createAssistant).not.toHaveBeenCalled();
  });

  it('gets the plugin, the store, the endpoint and its own storage prefix', async () => {
    await load();
    expect(config()).toMatchObject({
      endpoint: ENDPOINT,
      storefront: { storeDomain: 'shop.example', storefrontAccessToken: 'public-token' },
      storageKeyPrefix: 'ridgeline.assistant',
      forwardedProps: { store: 'shop.example' },
    });
  });

  it.each(['attachCustomerToCart', 'configureStorefront', 'addListener'] as const)(
    'passes %s on to the plugin',
    async (method) => {
      await load();
      await config().plugin[method]('first', 'second');
      expect(fakes.plugin[method].mock.calls[0][0]).toBe('first');
    },
  );

  it('treats a customer signed out of the app as signed out, and says so when it happens', async () => {
    await load();
    const { plugin } = config();
    fakes.accounts.isSignedIn.mockReturnValue(false);
    expect(await plugin.getCustomerSession()).toEqual({ signedIn: false });
    await expect(plugin.attachCustomerToCart({ cartId: 'c' })).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(fakes.plugin.attachCustomerToCart).not.toHaveBeenCalled();

    const remove = vi.fn();
    const stop = vi.fn();
    fakes.plugin.addListener.mockResolvedValue({ remove });
    fakes.accounts.onAccountChange.mockReturnValue(stop);
    const listener = vi.fn();
    const handle = await plugin.addListener('customerSessionChange', listener);
    const [onChange] = fakes.accounts.onAccountChange.mock.lastCall!;
    onChange({ kind: 'biometricSignIn' }, { customerChanged: false });
    expect(listener).not.toHaveBeenCalled();
    onChange({ kind: 'biometricSignIn' }, { customerChanged: true });
    expect(listener).toHaveBeenCalledWith({ signedIn: false, reason: 'signedOut' });
    await handle.remove();
    expect(stop).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  it('asks the plugin for the customer session', async () => {
    await load();
    fakes.plugin.getCustomerSession.mockResolvedValueOnce({ signedIn: true });
    expect(await config().plugin.getCustomerSession()).toEqual({ signedIn: true });
  });

  it('gets session tokens from the session URL', async () => {
    await load();
    expect(fakes.createSessionTokenSource).toHaveBeenCalledWith(expect.objectContaining({ url: SESSION }));
    expect(config().getSessionToken).toBe(fakes.getToken);
  });

  it('saves its cart in Preferences, removing a key set to null', async () => {
    await load();
    const { storage } = config();

    fakes.preferences.get.mockResolvedValueOnce({ value: 'cart-1' });
    expect(await storage.get('k')).toBe('cart-1');
    expect(fakes.preferences.get).toHaveBeenCalledWith({ key: 'k' });

    await storage.set('k', 'cart-2');
    expect(fakes.preferences.set).toHaveBeenCalledWith({ key: 'k', value: 'cart-2' });
    expect(fakes.preferences.remove).not.toHaveBeenCalled();

    await storage.set('k', null);
    expect(fakes.preferences.remove).toHaveBeenCalledWith({ key: 'k' });
    expect(fakes.preferences.set).toHaveBeenCalledTimes(1);
  });

  it('applies the dev store workaround to checkout URLs only while its setting is on', async () => {
    await load();
    const { transformCheckoutUrl } = config();
    const url = 'https://shop.example/cart/c/abc?key=1';

    expect(transformCheckoutUrl(url)).toBe(url);

    fakes.settings.devStoreWorkaround = true;
    expect(new URL(transformCheckoutUrl(url)).searchParams.get('channel')).toBe('headless-storefronts');

    fakes.settings.devStoreWorkaround = false;
    expect(transformCheckoutUrl(url)).toBe(url);
  });
});

describe('the report of a lost order, which the plugin gives only once', () => {
  /** What the plugin reports for a cart whose order it noticed. */
  const ordered = (cartId: string) => ({ status: 'ordered' as const, cartId });

  /** Preferences that remember what was set, as on a device across restarts. */
  function rememberingPreferences(): void {
    const saved = new Map<string, string>();
    fakes.preferences.get.mockImplementation(async ({ key }) => ({ value: saved.get(key) ?? null }));
    fakes.preferences.set.mockImplementation(async ({ key, value }) => void saved.set(key, value));
  }

  /** One run of the app: `assistant` is the plugin the package sees, `app` the app's own check. */
  async function run() {
    fakes.createAssistant.mockClear();
    await load();
    const { checkPendingOrder } = await import('../checkout/checkout');
    return { assistant: config().plugin, app: checkPendingOrder };
  }

  beforeEach(rememberingPreferences);

  it('presents the assistant checkout through the plugin', async () => {
    const { assistant } = await run();
    const options = { url: 'https://shop.example/cart/c/a', cartId: 'assistant-cart' };

    expect(await assistant.present(options)).toEqual({ presented: true });
    expect(fakes.plugin.present).toHaveBeenCalledWith(options);
  });

  it("reaches the app when the assistant's check received it, once", async () => {
    const { assistant, app } = await run();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce(ordered('app-cart'));

    expect(await assistant.checkPendingCheckout()).toEqual(ordered('app-cart'));
    expect(await app()).toEqual(ordered('app-cart'));
    expect(await app()).toEqual({ status: 'none' });
  });

  it("reaches the assistant when the app's check received it", async () => {
    const { assistant, app } = await run();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce(ordered('app-cart'));

    expect(await app()).toEqual(ordered('app-cart'));
    expect(await assistant.checkPendingCheckout()).toEqual(ordered('app-cart'));
  });

  it('asks the plugin once for checks that overlap, and answers both', async () => {
    const { assistant, app } = await run();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce(ordered('app-cart'));

    expect(await Promise.all([app(), assistant.checkPendingCheckout()])).toEqual([
      ordered('app-cart'),
      ordered('app-cart'),
    ]);
    expect(fakes.plugin.checkPendingCheckout).toHaveBeenCalledTimes(1);
  });

  it("is not shown to the app for the assistant's cart, also after a restart", async () => {
    await (await run()).assistant.present({ url: 'https://shop.example/cart/c/a', cartId: 'assistant-cart' });
    const { assistant, app } = await run();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce(ordered('assistant-cart'));

    expect(await app()).toEqual({ status: 'none' });
    expect(await assistant.checkPendingCheckout()).toEqual(ordered('assistant-cart'));
  });

  it('still presents when the assistant cart cannot be remembered', async () => {
    const { assistant } = await run();
    fakes.preferences.set.mockRejectedValueOnce(new Error('storage full'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(await assistant.present({ url: 'https://shop.example/cart/c/a', cartId: 'a' })).toEqual({
      presented: true,
    });
  });

  it('does not replace the status of a later checkout', async () => {
    const { app } = await run();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce(ordered('app-cart'));
    await app();
    fakes.plugin.checkPendingCheckout.mockResolvedValueOnce({ status: 'open', cartId: 'next-cart' });

    expect(await app()).toEqual({ status: 'open', cartId: 'next-cart' });
  });

  it('asks again after a check that failed', async () => {
    const { assistant } = await run();
    fakes.plugin.checkPendingCheckout.mockRejectedValueOnce(new Error('NOT_CONFIGURED'));

    await expect(assistant.checkPendingCheckout()).rejects.toThrow('NOT_CONFIGURED');
    expect(await assistant.checkPendingCheckout()).toEqual({ status: 'none' });
  });
});
