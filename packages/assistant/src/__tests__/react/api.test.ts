// The chat's calls to the assistant server (`loadStore`, `loadStarter`, `loadOptionsCard`): where they
// go, how they are authorized, what they accept back, and that they never throw. The server is a fake
// `fetch`; the session token code is the real one, so token caching and the retry after a 401 are
// exercised.
//
//   npx vitest run src/__tests__/react/api.test.ts   (in packages/assistant)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as calls from '../../react/api.js';
import { createSessionTokenSource } from '../../session.js';

/** A session endpoint. */
const SESSION = 'https://chat.example:8443/api/session';
/** The chat endpoint. It has a query, which the other endpoints must not inherit. */
const ENDPOINT = 'https://chat.example:8443/api/chat?v=1';

/** An options card as the server sends it. */
const CARD = {
  productId: 1,
  title: 'Snowboard',
  handle: 'snowboard',
  url: 'https://shop.example/products/snowboard',
  productType: 'snowboard',
  image: null,
  options: [{ name: 'Color', values: [{ value: 'Ice', swatch: null }] }],
  variants: [
    {
      id: 11,
      options: ['Ice'],
      price: '699.95',
      compareAtPrice: null,
      available: true,
      image: null,
      lowStock: 3,
    },
  ],
  selected: ['Ice'],
  siblings: null,
};

/** A welcome shelf as the server sends it. */
const STARTER = {
  label: 'Best sellers',
  products: [
    {
      productId: 1,
      title: 'Snowboard',
      handle: 'snowboard',
      price: '699.95',
      compareAtPrice: '799.95',
      available: true,
      image: 'https://cdn.example/a.jpg',
      url: 'https://shop.example/products/snowboard',
      productType: 'snowboard',
      tags: ['winter'],
      snippet: 'A board.',
    },
  ],
  productCount: 30,
  productCountCapped: true,
  categoryCount: 5,
  suggestions: ['What are your best sellers?'],
};

/** A store's public config as the server sends it, with neither a logo nor a colour of its own. */
const CONFIG = {
  domain: 'shop.example',
  name: 'Shop',
  assistantName: 'Shopping Assistant',
  greeting: 'Hi!',
  logoIsIcon: false,
  brandColor: null,
  brandText: '#ffffff',
  currency: 'USD',
  suggestions: ['Help me find a gift'],
  autoSuggestions: true,
};

/** The server: `fetch` answering the session URL with `token-1`, `token-2`, … and the rest with `api`. */
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
/** Session tokens handed out so far. */
let issued = 0;
/** Answers requests to the session URL. */
const session = vi.fn<() => Promise<Response>>();
/** The fake `globalThis.fetch`, which routes between `session` and `api`. */
const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
  String(input) === SESSION ? session() : api(String(input), init ?? {}),
);

/** A JSON response. */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** The loaders bound to one server connection, as `AssistantChat` uses them, and its token source. */
function load() {
  const getSessionToken = createSessionTokenSource({ url: SESSION });
  const server = { endpoint: ENDPOINT, storeDomain: 'shop.example', getSessionToken };
  return {
    getSessionToken,
    loadStore: (input: Parameters<typeof calls.loadStore>[0]) => calls.loadStore(input, server),
    loadStarter: (input: Parameters<typeof calls.loadStarter>[0]) => calls.loadStarter(input, server),
    loadOptionsCard: (input: Parameters<typeof calls.loadOptionsCard>[0]) => calls.loadOptionsCard(input, server),
  };
}

beforeEach(() => {
  issued = 0;
  api.mockReset();
  session.mockReset().mockImplementation(async () => json({ token: `token-${++issued}`, expiresInSeconds: 600 }));
  fetchFake.mockClear();
  vi.stubGlobal('fetch', fetchFake);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Each loader with what it sends and what it gets back. */
const LOADERS = [
  {
    name: 'loadStore' as const,
    path: '/api/store',
    data: { store: 'shop.example' },
    key: 'config',
    value: CONFIG,
  },
  {
    name: 'loadStarter' as const,
    path: '/api/starter',
    data: { store: 'shop.example' },
    key: 'starter',
    value: STARTER,
  },
  {
    name: 'loadOptionsCard' as const,
    path: '/api/options-card',
    data: { store: 'shop.example', handle: 'snowboard' },
    key: 'card',
    value: CARD,
  },
];

describe.each(LOADERS)('$name', ({ name, path, data, key, value }) => {
  /** Calls the loader. */
  async function call() {
    return (load()[name] as (input: { data: typeof data }) => Promise<unknown>)({ data });
  }

  /** What every failure resolves to. */
  const UNAVAILABLE = { error: 'unavailable' };

  it(`POSTs its input as JSON to ${path} on the chat endpoint's origin, with the session token`, async () => {
    api.mockResolvedValue(json({ [key]: value }));
    await call();

    expect(api).toHaveBeenCalledTimes(1);
    const [url, init] = api.mock.calls[0];
    expect(url).toBe(`https://chat.example:8443${path}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(data);
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-1');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it(`returns { ${key} }`, async () => {
    api.mockResolvedValue(json({ [key]: value }));
    expect(await call()).toEqual({ [key]: value });
  });

  it('drops fields the app does not know', async () => {
    api.mockResolvedValue(json({ [key]: { ...value, notes: 'sales notes' }, debug: true }));
    expect(await call()).toStrictEqual({ [key]: value });
  });

  it("passes on the server's own error message", async () => {
    api.mockResolvedValue(json({ error: 'Product not found' }));
    expect(await call()).toEqual({ error: 'Product not found' });
  });

  it('retries once with a new token after a 401', async () => {
    api.mockResolvedValueOnce(new Response('expired', { status: 401 })).mockResolvedValueOnce(json({ [key]: value }));

    expect(await call()).toEqual({ [key]: value });
    expect(api.mock.calls.map(([, init]) => new Headers(init.headers).get('Authorization'))).toEqual([
      'Bearer token-1',
      'Bearer token-2',
    ]);
    expect(api.mock.calls[1][1].body).toBe(api.mock.calls[0][1].body);
  });

  it('gives up after a second 401', async () => {
    api.mockImplementation(async () => new Response('no', { status: 401 }));
    expect(await call()).toEqual(UNAVAILABLE);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it.each([400, 403, 413, 429, 500, 503])('is unavailable on HTTP %i, whatever the body says', async (status) => {
    api.mockResolvedValue(json({ [key]: value }, status));
    expect(await call()).toEqual(UNAVAILABLE);
  });

  it('is unavailable when the server cannot be reached', async () => {
    api.mockRejectedValue(new TypeError('Load failed'));
    expect(await call()).toEqual(UNAVAILABLE);
  });

  it('is unavailable when there is no session token, without calling the endpoint', async () => {
    session.mockResolvedValue(new Response('slow down', { status: 429 }));
    expect(await call()).toEqual(UNAVAILABLE);
    expect(api).not.toHaveBeenCalled();
  });

  it.each([
    ['not JSON', '<html>'],
    ['empty', ''],
    ['null', 'null'],
    ['an empty object', '{}'],
    ['the value without its wrapper', JSON.stringify(value)],
    ['a value of the wrong shape', JSON.stringify({ [key]: {} })],
    ['an error that is not text', JSON.stringify({ error: 5 })],
  ])('is unavailable when the answer is %s', async (_name, body) => {
    api.mockResolvedValue(new Response(body, { status: 200 }));
    expect(await call()).toEqual(UNAVAILABLE);
  });

  it.each(Object.keys(value))(`is unavailable when the ${key} lacks %s`, async (field) => {
    api.mockResolvedValue(json({ [key]: { ...value, [field]: undefined } }));
    expect(await call()).toEqual(UNAVAILABLE);
  });
});

describe('loadStore', () => {
  it("accepts a store's own logo and colour", async () => {
    const config = { ...CONFIG, logoUrl: 'https://cdn.example/logo.png', logoIsIcon: true, brandColor: '#283455' };
    api.mockResolvedValue(json({ config }));
    const { loadStore } = load();

    expect(await loadStore({ data: { store: 'shop.example' } })).toEqual({ config });
  });
});

describe('the session token', () => {
  it('is requested once for a chat request and the calls of this module together', async () => {
    api.mockImplementation(async () => json({ starter: STARTER }));
    const { loadStarter, loadOptionsCard, getSessionToken } = load();

    expect(await getSessionToken()).toBe('token-1');
    await loadStarter({ data: { store: 'shop.example' } });
    await loadOptionsCard({ data: { store: 'shop.example', handle: 'snowboard' } });

    expect(session).toHaveBeenCalledTimes(1);
    expect(api.mock.calls.map(([, init]) => new Headers(init.headers).get('Authorization'))).toEqual([
      'Bearer token-1',
      'Bearer token-1',
    ]);
  });

  it('refreshed after a 401 here is the one the chat uses next', async () => {
    api
      .mockResolvedValueOnce(new Response('expired', { status: 401 }))
      .mockResolvedValueOnce(json({ starter: STARTER }));
    const { loadStarter, getSessionToken } = load();

    await loadStarter({ data: { store: 'shop.example' } });

    expect(await getSessionToken()).toBe('token-2');
    expect(session).toHaveBeenCalledTimes(2);
  });
});
