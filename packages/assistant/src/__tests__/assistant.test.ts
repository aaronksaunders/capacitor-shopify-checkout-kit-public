// `createAssistant` (src/assistant.ts): what it validates, that constructing it has no side effects,
// what its chat options send, the bodies of the two client tools, and that checkout, start, stop and
// events are wired to the real cart controller and checkout coordinator. The plugin is
// fake-plugin.ts and the Storefront API is fake-shop.ts; nothing touches the network.
//
//   npx vitest run src/__tests__/assistant.test.ts   (in packages/assistant)
import { toServerSentEventsResponse, type StreamChunk } from '@tanstack/ai';
import { ChatClient } from '@tanstack/ai-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAssistant } from '../assistant.js';
import type { Assistant, AssistantClientConfig } from '../assistant.js';
import type { AssistantCheckoutEvent } from '../checkout.js';
import { createFakePlugin } from './fake-plugin.js';
import { SHOP_SETTINGS, SHOP_TOKEN, cartId, checkoutUrl, createFakeShop } from './fake-shop.js';
import { deferred, fakeFetch, fixture, jsonResponse, memoryStorage } from './fake-storefront.js';

/** The chat endpoint used throughout. */
const ENDPOINT = 'https://chat.example/api/chat';

/** A variant to add. */
const VARIANT = 44713213985049;

/** Storage key of the cart id with the default prefix. */
const ID_KEY = 'shopify-assistant.cartId';

/** The cart id an earlier run of the app saved. */
const SAVED = 'gid://shopify/Cart/saved';

/** Arguments of `add_to_cart` as the model sends them. */
const ADD = { variantId: VARIANT, quantity: 1, title: 'Trail Harness - Medium / Blue', price: '49.0' };

/** Every assistant a test started, stopped afterwards so no `visibilitychange` handler is left. */
const assistants: Assistant[] = [];

/** An assistant over fresh fakes; `overrides` replaces parts of the config. */
function setup(overrides: Partial<AssistantClientConfig> = {}, saved: Record<string, string> = {}) {
  const fake = createFakePlugin();
  const shop = createFakeShop();
  const storage = memoryStorage(saved);
  const getSessionToken = vi.fn(async () => 'session-token');
  const config: AssistantClientConfig = {
    plugin: fake.plugin,
    storefront: SHOP_SETTINGS,
    endpoint: ENDPOINT,
    getSessionToken,
    storage,
    fetch: shop.fetch,
    ...overrides,
  };
  const assistant = createAssistant(config);
  assistants.push(assistant);
  return { assistant, fake, shop, storage, getSessionToken, config };
}

/** Runs a client tool as the chat client would. */
async function runTool(assistant: Assistant, name: 'add_to_cart' | 'checkout', input: unknown): Promise<unknown> {
  const tool = assistant.tools.find((candidate) => candidate.name === name);
  const execute = tool?.execute as ((args: unknown) => unknown) | undefined;
  if (!execute) throw new Error(`${name} has no client implementation`);
  return await execute(input);
}

/** Sends one message through a `ChatClient` and returns the requests the chat endpoint got. */
async function sendMessage(overrides: Partial<AssistantClientConfig> = {}) {
  const requests: Array<{ url: string; headers: Headers; body: Record<string, any> }> = [];
  /** A chat endpoint whose run does nothing. */
  const chatFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const { threadId, runId } = requests[requests.length - 1].body;
    /** An empty run. */
    async function* run(): AsyncGenerator<StreamChunk> {
      yield { type: 'RUN_STARTED', threadId, runId, timestamp: 1 } as StreamChunk;
      yield { type: 'RUN_FINISHED', threadId, runId, timestamp: 2, finishReason: 'stop' } as StreamChunk;
    }
    return toServerSentEventsResponse(run());
  }) as typeof fetch;
  const context = setup({ fetch: chatFetch, ...overrides });
  const client = new ChatClient(context.assistant.chatOptions);
  await client.sendMessage('hello');
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  return { ...context, requests };
}

/** Everything written to the console, as one string. */
let logged: () => string;

beforeEach(() => {
  localStorage.clear();
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  logged = () =>
    spies
      .flatMap((spy) => spy.mock.calls.flat())
      .map((value) => (value instanceof Error ? `${value.message} ${JSON.stringify(value)}` : JSON.stringify(value)))
      .join('\n');
});

afterEach(async () => {
  await Promise.all(assistants.splice(0).map((assistant) => assistant.stop()));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('createAssistant: validation', () => {
  it.each(['', '/api/chat', 'chat.example/api/chat', 'ftp://chat.example/api/chat', 'not a url'])(
    'throws TypeError for the endpoint %j',
    (endpoint) => {
      expect(() => setup({ endpoint })).toThrow(TypeError);
    },
  );

  it.each(['http://localhost:3000/api/chat', ENDPOINT])('accepts the endpoint %j', (endpoint) => {
    expect(() => setup({ endpoint })).not.toThrow();
  });

  it.each([
    ['an empty store domain', { storeDomain: '', storefrontAccessToken: SHOP_TOKEN }],
    ['a blank store domain', { storeDomain: '   ', storefrontAccessToken: SHOP_TOKEN }],
    ['an empty access token', { storeDomain: 'shop.example', storefrontAccessToken: '' }],
    ['a blank access token', { storeDomain: 'shop.example', storefrontAccessToken: '   ' }],
  ])('throws TypeError for %s', (_name, storefront) => {
    expect(() => setup({ storefront })).toThrow(TypeError);
  });
});

describe('createAssistant: no side effects', () => {
  it('makes no request, asks for no token and does not touch the plugin', async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal('fetch', globalFetch);
    const configFetch = vi.fn();
    const listen = vi.spyOn(document, 'addEventListener');

    const { fake, getSessionToken } = setup({ fetch: configFetch }, { [ID_KEY]: SAVED });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(globalFetch).not.toHaveBeenCalled();
    expect(configFetch).not.toHaveBeenCalled();
    expect(getSessionToken).not.toHaveBeenCalled();
    expect(fake.addListener).not.toHaveBeenCalled();
    expect(fake.configureStorefront).not.toHaveBeenCalled();
    expect(fake.checkPendingCheckout).not.toHaveBeenCalled();
    expect(listen.mock.calls.map(([type]) => type)).not.toContain('visibilitychange');
  });
});

describe('chat options', () => {
  it('has the two client tools, each with an implementation', () => {
    const { assistant } = setup();
    expect(assistant.tools.map((tool) => tool.name)).toEqual(['add_to_cart', 'checkout']);
    expect(assistant.chatOptions.tools?.map((tool) => tool.name)).toEqual(['add_to_cart', 'checkout']);
    for (const tool of assistant.tools) expect(tool.execute).toBeTypeOf('function');
  });

  it('uses the thread id it is given', () => {
    expect(setup({ threadId: 'thread-7' }).assistant.chatOptions.threadId).toBe('thread-7');
  });

  it('makes up a thread id', () => {
    expect(setup().assistant.chatOptions.threadId).toMatch(/^assistant-\d+$/);
  });

  it('POSTs to the endpoint with the session token', async () => {
    const { requests, getSessionToken } = await sendMessage();
    expect(requests[0].url).toBe(ENDPOINT);
    expect(requests[0].headers.get('authorization')).toBe('Bearer session-token');
    expect(getSessionToken).toHaveBeenCalled();
  });

  it('sends the forwarded props with the client tools, which win over a caller value', async () => {
    const forwardedProps = { store: 'x', clientTools: ['delete_everything'] };
    const { requests } = await sendMessage({ forwardedProps });
    expect(requests[0].body.forwardedProps).toEqual({ store: 'x', clientTools: ['add_to_cart', 'checkout'] });
    expect(forwardedProps).toEqual({ store: 'x', clientTools: ['delete_everything'] });
  });

  it('sends the client tools when there are no forwarded props', async () => {
    const { requests } = await sendMessage();
    expect(requests[0].body.forwardedProps).toEqual({ clientTools: ['add_to_cart', 'checkout'] });
  });

  it('uses the global fetch when none is given', async () => {
    const shop = createFakeShop();
    vi.stubGlobal('fetch', shop.fetch);
    const { assistant } = setup({ fetch: undefined });
    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: true, cartItemCount: 1 });
    expect(shop.names()).toEqual(['cartCreate']);
  });
});

describe('add_to_cart', () => {
  it('adds the variant to a Storefront cart and reports the number of units', async () => {
    const { assistant, shop, storage } = setup();

    await expect(runTool(assistant, 'add_to_cart', { ...ADD, quantity: 2 })).resolves.toEqual({
      added: true,
      cartItemCount: 2,
    });
    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: true, cartItemCount: 3 });

    expect(shop.names()).toEqual(['cartCreate', 'cartLinesAdd']);
    expect(shop.operations[0].url).toContain('https://shop.example/');
    expect(shop.operations[0].variables.input.lines).toEqual([
      { merchandiseId: `gid://shopify/ProductVariant/${VARIANT}`, quantity: 2 },
    ]);
    expect(storage.entries()).toEqual({ [ID_KEY]: cartId(1) });
    expect(assistant.cart.get()?.totalQuantity).toBe(3);
  });

  it('adds one unit when the model gives no quantity', async () => {
    const { assistant } = setup();
    const { quantity: _quantity, ...input } = ADD;
    await expect(runTool(assistant, 'add_to_cart', input)).resolves.toEqual({ added: true, cartItemCount: 1 });
  });

  it('reports the previous count when the Storefront request fails, without error text or token', async () => {
    const { assistant, shop } = setup();
    await runTool(assistant, 'add_to_cart', { ...ADD, quantity: 2 });
    shop.offline = true;

    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: false, cartItemCount: 2 });

    expect(logged()).not.toBe('');
    expect(logged()).not.toContain(SHOP_TOKEN);
  });

  it('reports added when Shopify applied the add but the reply was lost', async () => {
    const shop = createFakeShop();
    let dropReply = false;
    const lossy = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await shop.fetch(input, init);
      if (!dropReply) return response;
      dropReply = false;
      throw new TypeError('connection reset');
    }) as typeof fetch;
    const { assistant } = setup({ fetch: lossy });
    await runTool(assistant, 'add_to_cart', ADD);
    dropReply = true;

    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: true, cartItemCount: 2 });
    expect(shop.names()).toEqual(['cartCreate', 'cartLinesAdd', 'cart']);
  });

  it('reports zero when there is no cart yet', async () => {
    const { assistant, shop } = setup();
    shop.offline = true;
    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: false, cartItemCount: 0 });
  });

  it('does not reject for a variant id the model made up', async () => {
    const { assistant, shop } = setup();
    await expect(runTool(assistant, 'add_to_cart', { ...ADD, variantId: -1 })).resolves.toEqual({
      added: false,
      cartItemCount: 0,
    });
    expect(shop.operations).toEqual([]);
  });
});

describe('add_to_cart and stock', () => {
  /** The `cartCreate` reply made from the payload of a `cartLinesAdd` fixture. */
  const created = (name: string) => {
    const { data } = fixture<{ data: { cartLinesAdd: unknown } }>(name);
    return jsonResponse({ data: { cartCreate: data.cartLinesAdd } });
  };

  it('answers added: false for a sold-out variant and leaves no line behind', async () => {
    const { fetch, requests } = fakeFetch(created('cart-sold-out'), jsonResponse(fixture('cart-lines-remove')));
    const { assistant } = setup({ fetch });

    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: false, cartItemCount: 0 });

    expect(assistant.cart.get()?.lines).toEqual([]);
    expect(requests[1].query).toMatch(/\bcartLinesRemove\s*\(/);
  });

  it('answers added: true with the real count when stock capped the quantity', async () => {
    const { fetch } = fakeFetch(created('cart-not-enough-stock'));
    const { assistant } = setup({ fetch });

    await expect(runTool(assistant, 'add_to_cart', { ...ADD, quantity: 5000 })).resolves.toEqual({
      added: true,
      cartItemCount: 50,
    });
  });
});

describe('add before the cart is restored', () => {
  it('adds to the saved cart when add_to_cart runs before start', async () => {
    const { assistant, shop, storage } = setup({}, { [ID_KEY]: SAVED });
    shop.seed(SAVED, 2);

    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: true, cartItemCount: 3 });

    expect(shop.names()).toEqual(['cartLinesAdd']);
    await assistant.start();
    expect(assistant.cart.get()).toMatchObject({ id: SAVED, totalQuantity: 3 });
    expect(storage.entries()).toEqual({ [ID_KEY]: SAVED });
  });

  it('adds to the saved cart while start is still waiting for the page', async () => {
    const { assistant, shop } = setup({}, { [ID_KEY]: SAVED });
    shop.seed(SAVED, 2);

    const starting = assistant.start();
    const adding = runTool(assistant, 'add_to_cart', ADD);
    await starting;

    await expect(adding).resolves.toEqual({ added: true, cartItemCount: 3 });
    expect(shop.names()).not.toContain('cartCreate');
    expect(assistant.cart.get()).toMatchObject({ id: SAVED, totalQuantity: 3 });
  });

  it('starts a new cart when the saved one is gone, and start keeps it', async () => {
    const { assistant, storage } = setup({}, { [ID_KEY]: SAVED });

    await expect(runTool(assistant, 'add_to_cart', ADD)).resolves.toEqual({ added: true, cartItemCount: 1 });
    await assistant.start();

    expect(assistant.cart.get()?.id).toBe(cartId(1));
    expect(storage.entries()).toEqual({ [ID_KEY]: cartId(1) });
  });
});

describe('storage', () => {
  it('saves the cart in localStorage by default', async () => {
    const { assistant } = setup({ storage: undefined });
    await runTool(assistant, 'add_to_cart', ADD);
    expect(localStorage.getItem(ID_KEY)).toBe(cartId(1));
  });

  it('saves under the prefix it is given', async () => {
    const { assistant, storage } = setup({ storageKeyPrefix: 'ridgeline.assistant' });
    await runTool(assistant, 'add_to_cart', ADD);
    expect(storage.entries()).toEqual({ 'ridgeline.assistant.cartId': cartId(1) });
  });
});

describe('checkout', () => {
  it('reports an empty cart from the tool and from the button', async () => {
    const { assistant, fake } = setup();
    await assistant.start();
    await expect(assistant.checkout()).resolves.toEqual({ opened: false, reason: 'empty_cart' });
    await expect(runTool(assistant, 'checkout', {})).resolves.toEqual({ opened: false, reason: 'empty_cart' });
    expect(fake.present).not.toHaveBeenCalled();
  });

  it.each([
    ['the tool', (assistant: Assistant) => runTool(assistant, 'checkout', {})],
    ['the button', (assistant: Assistant) => assistant.checkout()],
  ])('presents the cart from %s', async (_name, open) => {
    const { assistant, fake } = setup();
    await assistant.start();
    await runTool(assistant, 'add_to_cart', ADD);

    await expect(open(assistant)).resolves.toEqual({ opened: true });

    expect(fake.present).toHaveBeenCalledExactlyOnceWith({ url: checkoutUrl(cartId(1)), cartId: cartId(1) });
  });

  it('shares one checkout between the tool and the button', async () => {
    const { assistant, fake } = setup();
    await assistant.start();
    await runTool(assistant, 'add_to_cart', ADD);
    const presenting = deferred<{ presented: boolean }>();
    fake.present.mockReturnValueOnce(presenting.promise);

    const first = assistant.checkout();
    await expect(runTool(assistant, 'checkout', {})).resolves.toEqual({ opened: false, reason: 'busy' });
    presenting.resolve({ presented: true });

    await expect(first).resolves.toEqual({ opened: true });
    expect(fake.present).toHaveBeenCalledTimes(1);
  });

  it('applies transformCheckoutUrl', async () => {
    const { assistant, fake } = setup({ transformCheckoutUrl: (url) => `${url}?transformed=1` });
    await assistant.start();
    await runTool(assistant, 'add_to_cart', ADD);
    await assistant.checkout();
    expect(fake.present.mock.calls[0][0].url).toBe(`${checkoutUrl(cartId(1))}?transformed=1`);
  });
});

describe('lifecycle', () => {
  it('configures the plugin, listens and restores the cart on start, and stop removes the listeners', async () => {
    const { assistant, fake, shop } = setup({}, { [ID_KEY]: SAVED });
    shop.seed(SAVED);

    await assistant.start();

    expect(fake.configureStorefront).toHaveBeenCalledExactlyOnceWith(SHOP_SETTINGS);
    expect(fake.activeListeners()).toEqual([
      'checkoutComplete',
      'checkoutDismiss',
      'checkoutFail',
      'customerSessionChange',
    ]);
    expect(assistant.cart.get()?.id).toBe(SAVED);

    await assistant.stop();
    expect(fake.activeListeners()).toEqual([]);
  });

  it('relays checkout events to onCheckout until unsubscribed', async () => {
    const { assistant, fake } = setup();
    const events: AssistantCheckoutEvent[] = [];
    const unsubscribe = assistant.onCheckout((event) => events.push(event));
    await assistant.start();
    await runTool(assistant, 'add_to_cart', ADD);
    await assistant.checkout();

    fake.emit('checkoutComplete', { checkout: { order: { label: '#1001' } } });

    await vi.waitFor(() =>
      expect(events).toEqual([
        { type: 'opened', cartId: cartId(1), customerAttached: false },
        { type: 'completed', cartId: cartId(1), orderLabel: '#1001' },
      ]),
    );
    expect(assistant.cart.get()).toBeNull();

    unsubscribe();
    await runTool(assistant, 'add_to_cart', ADD);
    await assistant.checkout();
    expect(events).toHaveLength(2);
  });
});

describe('Assistant.server', () => {
  it('is the configured connection, for callers that need more than the chat', () => {
    /** A token source the test can recognise. */
    const getSessionToken = async () => 'token';
    const assistant = createAssistant({
      plugin: {} as never,
      storefront: { storeDomain: 'shop.example', storefrontAccessToken: 'public' },
      endpoint: 'https://chat.example/api/chat',
      getSessionToken,
    });

    expect(assistant.server).toEqual({
      endpoint: 'https://chat.example/api/chat',
      storeDomain: 'shop.example',
      getSessionToken,
      fetch: undefined,
    });
  });
});
