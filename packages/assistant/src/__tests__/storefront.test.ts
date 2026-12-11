// @vitest-environment node
//
// The Storefront cart client (src/storefront.ts): the requests it sends, how it maps the response to
// a `Cart`, and which `StorefrontError` each failure becomes. All requests go to a fake `fetch`; the
// responses are the synthetic files in fixtures/storefront/.
//
//   npx vitest run src/__tests__/storefront.test.ts   (in packages/assistant)
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Cart } from '../cart.js';
import { DEFAULT_STOREFRONT_API_VERSION, StorefrontError, createStorefrontCartApi } from '../storefront.js';
import type { StorefrontCartApi, StorefrontCartApiOptions } from '../storefront.js';
import { TOKEN, fakeFetch, fixture, jsonResponse } from './fake-storefront.js';

/** The cart id used by the fixtures. */
const CART_ID = 'gid://shopify/Cart/Z2NwLXVzLWVhc3QxOjAxSFNZTlRIRVRJQw?key=0123456789abcdef';
/** A cart line to send. */
const LINE = { merchandiseId: 'gid://shopify/ProductVariant/44713213985049', quantity: 2 };
/** A line id to change or remove. */
const LINE_ID = 'gid://shopify/CartLine/line-1?cart=Z2NwLXVzLWVhc3QxOjAxSFNZTlRIRVRJQw';

/** What `cart.json` maps to. */
const MAPPED: Cart = {
  id: CART_ID,
  checkoutUrl: 'https://example.myshopify.com/cart/c/Z2NwLXVzLWVhc3QxOjAxSFNZTlRIRVRJQw?key=0123456789abcdef',
  totalQuantity: 3,
  subtotal: '74.0',
  currencyCode: 'USD',
  lines: [
    {
      id: LINE_ID,
      variantId: 44713213985049,
      title: 'Trail Harness - Medium / Blue',
      quantity: 1,
      price: '49.0',
      image: 'https://cdn.shopify.com/s/files/synthetic/harness-blue.jpg',
    },
    {
      id: 'gid://shopify/CartLine/line-2?cart=Z2NwLXVzLWVhc3QxOjAxSFNZTlRIRVRJQw',
      variantId: 44713213985050,
      title: 'Water Bottle',
      quantity: 2,
      price: '12.5',
      image: null,
    },
  ],
};

/** A client for the example store using `fetch`. */
function client(fetch: typeof globalThis.fetch, options: Partial<StorefrontCartApiOptions> = {}): StorefrontCartApi {
  return createStorefrontCartApi({
    storeDomain: 'example.myshopify.com',
    storefrontAccessToken: TOKEN,
    fetch,
    ...options,
  });
}

/** The error `promise` rejects with, checked to be a `StorefrontError` that does not reveal the token. */
async function failure(promise: Promise<unknown>): Promise<StorefrontError> {
  const error = await promise.then(
    () => {
      throw new Error('Expected the request to fail');
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(StorefrontError);
  const storefrontError = error as StorefrontError;
  expect(storefrontError.message).not.toContain(TOKEN);
  expect(JSON.stringify(storefrontError)).not.toContain(TOKEN);
  expect(String((storefrontError as { cause?: unknown }).cause)).not.toContain(TOKEN);
  return storefrontError;
}

/** Each operation: how to call it, the fixture that answers it, and the GraphQL field it must use. */
const OPERATIONS: Array<[string, string, RegExp, (api: StorefrontCartApi) => Promise<unknown>]> = [
  ['fetchCart', 'cart', /\bcart\s*\(\s*id\s*:/, (api) => api.fetchCart(CART_ID)],
  ['createCart', 'cart-create', /\bcartCreate\s*\(/, (api) => api.createCart([LINE])],
  ['addLines', 'cart-lines-add', /\bcartLinesAdd\s*\(/, (api) => api.addLines(CART_ID, [LINE])],
  ['updateLine', 'cart-lines-update', /\bcartLinesUpdate\s*\(/, (api) => api.updateLine(CART_ID, LINE_ID, 3)],
  ['removeLines', 'cart-lines-remove', /\bcartLinesRemove\s*\(/, (api) => api.removeLines(CART_ID, [LINE_ID])],
];

/** The four operations that change a cart, with the response field each reads. */
const MUTATIONS: Array<[string, string, (api: StorefrontCartApi) => Promise<unknown>]> = [
  ['createCart', 'cartCreate', (api) => api.createCart([LINE])],
  ['addLines', 'cartLinesAdd', (api) => api.addLines(CART_ID, [LINE])],
  ['updateLine', 'cartLinesUpdate', (api) => api.updateLine(CART_ID, LINE_ID, 3)],
  ['removeLines', 'cartLinesRemove', (api) => api.removeLines(CART_ID, [LINE_ID])],
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('requests', () => {
  it('defaults to API version 2026-10', () => {
    expect(DEFAULT_STOREFRONT_API_VERSION).toBe('2026-10');
  });

  it('makes no request until a method is called', () => {
    const { fetch, requests } = fakeFetch();
    client(fetch);
    expect(requests).toHaveLength(0);
  });

  it.each(OPERATIONS)('%s posts to the store with the token header', async (_name, file, field, call) => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture(file)));
    await call(client(fetch));
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.url).toBe('https://example.myshopify.com/api/2026-10/graphql.json');
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.get('X-Shopify-Storefront-Access-Token')).toBe(TOKEN);
    expect(request.query).toMatch(field);
  });

  it.each([
    'https://example.myshopify.com',
    'http://example.myshopify.com/',
    'example.myshopify.com/',
    '  example.myshopify.com  ',
  ])('normalises the store domain %j', async (storeDomain) => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart')));
    await client(fetch, { storeDomain }).fetchCart(CART_ID);
    expect(requests[0].url).toBe('https://example.myshopify.com/api/2026-10/graphql.json');
  });

  it('uses the API version it is given', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart')));
    await client(fetch, { apiVersion: '2026-07' }).fetchCart(CART_ID);
    expect(requests[0].url).toBe('https://example.myshopify.com/api/2026-07/graphql.json');
  });

  it('uses the global fetch when none is given', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart')));
    vi.stubGlobal('fetch', fetch);
    const api = createStorefrontCartApi({ storeDomain: 'example.myshopify.com', storefrontAccessToken: TOKEN });
    await api.fetchCart(CART_ID);
    expect(requests).toHaveLength(1);
  });

  it.each(OPERATIONS)('%s selects the whole cart', async (_name, file, _field, call) => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture(file)));
    await call(client(fetch));
    const query = requests[0].query.replace(/\s+/g, ' ');
    for (const part of [
      'checkoutUrl',
      'totalQuantity',
      'subtotalAmount',
      'currencyCode',
      'amountPerQuantity',
      '... on ProductVariant',
      'image',
      'product',
    ]) {
      expect(query).toContain(part);
    }
    expect(query).toMatch(/lines ?\( ?first: ?100 ?\)/);
  });

  it.each(MUTATIONS)('%s asks for userErrors with their codes', async (_name, field, call) => {
    const body = {
      data: { [field]: { cart: fixture<{ data: { cart: unknown } }>('cart').data.cart, userErrors: [] } },
    };
    const { fetch, requests } = fakeFetch(jsonResponse(body));
    await call(client(fetch));
    expect(requests[0].query).toMatch(/userErrors\s*\{[^}]*\bcode\b/);
  });

  it.each(OPERATIONS)('%s keeps ids and quantities out of the document', async (_name, file, _field, call) => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture(file)));
    await call(client(fetch));
    expect(requests[0].query).not.toContain('gid://');
  });

  it('sends the lines of a new cart', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart-create')));
    await client(fetch).createCart([LINE]);
    expect(JSON.stringify(requests[0].variables)).toContain(JSON.stringify([LINE]));
  });

  it('sends the cart id and the lines to add', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart-lines-add')));
    await client(fetch).addLines(CART_ID, [LINE]);
    const variables = JSON.stringify(requests[0].variables);
    expect(variables).toContain(JSON.stringify(CART_ID));
    expect(variables).toContain(JSON.stringify([LINE]));
  });

  it('sends the cart id, line id and new quantity', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart-lines-update')));
    await client(fetch).updateLine(CART_ID, LINE_ID, 3);
    const variables = JSON.stringify(requests[0].variables);
    expect(variables).toContain(JSON.stringify(CART_ID));
    expect(variables).toContain(JSON.stringify(LINE_ID));
    expect(variables).toMatch(/"quantity":3/);
  });

  it('sends the cart id and the lines to remove', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart-lines-remove')));
    await client(fetch).removeLines(CART_ID, [LINE_ID]);
    const variables = JSON.stringify(requests[0].variables);
    expect(variables).toContain(JSON.stringify(CART_ID));
    expect(variables).toContain(JSON.stringify([LINE_ID]));
  });
});

describe('mapping', () => {
  it('maps a cart, joining product and variant titles', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart')));
    await expect(client(fetch).fetchCart(CART_ID)).resolves.toEqual(MAPPED);
  });

  it('resolves null for a cart Shopify does not have', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-not-found')));
    await expect(client(fetch).fetchCart(CART_ID)).resolves.toBeNull();
  });

  it('returns the cart a new cart request created', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-create')));
    await expect(client(fetch).createCart([LINE])).resolves.toEqual({
      ...MAPPED,
      totalQuantity: 1,
      subtotal: '49.0',
      lines: [MAPPED.lines[0]],
    });
  });

  it('returns the cart after adding lines', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-lines-add')));
    await expect(client(fetch).addLines(CART_ID, [LINE])).resolves.toEqual(MAPPED);
  });

  it('returns the cart after updating a line', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-lines-update')));
    const cart = await client(fetch).updateLine(CART_ID, LINE_ID, 3);
    expect(cart.totalQuantity).toBe(5);
    expect(cart.lines[0].quantity).toBe(3);
  });

  it('returns the cart after removing a line', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-lines-remove')));
    const cart = await client(fetch).removeLines(CART_ID, [LINE_ID]);
    expect(cart.lines).toEqual([MAPPED.lines[1]]);
  });
});

describe('errors', () => {
  it('is an Error carrying its code, status and user errors', () => {
    const userErrors = [{ code: 'INVALID', field: ['cartId'], message: 'no' }];
    const error = new StorefrontError('user_error', 'refused', { status: 200, userErrors });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('StorefrontError');
    expect(error.message).toBe('refused');
    expect(error.code).toBe('user_error');
    expect(error.status).toBe(200);
    expect(error.userErrors).toEqual(userErrors);
  });

  it.each([{ storeDomain: '' }, { storeDomain: 'https://' }, { storefrontAccessToken: '' }])(
    'reports not_configured for %j without a request',
    async (settings) => {
      const { fetch, requests } = fakeFetch();
      const error = await failure(client(fetch, settings).fetchCart(CART_ID));
      expect(error.code).toBe('not_configured');
      expect(requests).toHaveLength(0);
    },
  );

  it('reports network when fetch rejects, without repeating a token in its message', async () => {
    const { fetch } = fakeFetch(new TypeError(`Failed to fetch with header ${TOKEN}`));
    expect((await failure(client(fetch).fetchCart(CART_ID))).code).toBe('network');
  });

  it.each([
    [10000, undefined],
    [250, 250],
  ])('aborts after %d ms and reports timeout', async (limit, timeoutMs) => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    /** Never answers; rejects only when aborted, as the real fetch does. */
    const hanging = ((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        signal = init?.signal;
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })) as typeof fetch;
    let settled = false;
    const result = failure(client(hanging, { timeoutMs }).fetchCart(CART_ID)).finally(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).toBe(false);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect((await result).code).toBe('timeout');
  });

  it('leaves no timer behind after a response', async () => {
    vi.useFakeTimers();
    const { fetch } = fakeFetch(jsonResponse(fixture('cart')));
    await client(fetch).fetchCart(CART_ID);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([401, 500])('reports http with status %d', async (status) => {
    const { fetch } = fakeFetch(new Response(`denied ${TOKEN}`, { status }));
    const error = await failure(client(fetch).fetchCart(CART_ID));
    expect(error.code).toBe('http');
    expect(error.status).toBe(status);
  });

  it.each(OPERATIONS)('%s reports graphql for top-level errors', async (_name, _file, _field, call) => {
    const { fetch } = fakeFetch(jsonResponse(fixture('graphql-error')));
    expect((await failure(call(client(fetch)))).code).toBe('graphql');
  });

  it('does not repeat a token that a GraphQL error echoes', async () => {
    const { fetch } = fakeFetch(jsonResponse({ errors: [{ message: `Invalid token ${TOKEN}` }] }));
    expect((await failure(client(fetch).fetchCart(CART_ID))).code).toBe('graphql');
  });

  it('reports user_error with Shopify userErrors', async () => {
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-user-error')));
    const error = await failure(client(fetch).addLines(CART_ID, [LINE]));
    expect(error.code).toBe('user_error');
    expect(error.userErrors).toEqual([
      { code: 'INVALID', field: ['cartId'], message: 'The specified cart does not exist.' },
    ]);
  });

  it.each(MUTATIONS)('%s reports user_error even when a cart comes with the errors', async (_name, field, call) => {
    const cart = fixture<{ data: { cart: unknown } }>('cart').data.cart;
    const userErrors = [{ code: 'INVALID', field: ['lines'], message: 'Not enough stock' }];
    const { fetch } = fakeFetch(jsonResponse({ data: { [field]: { cart, userErrors } } }));
    const error = await failure(call(client(fetch)));
    expect(error.code).toBe('user_error');
    expect(error.userErrors).toEqual(userErrors);
  });

  it.each(MUTATIONS)('%s reports user_error when no cart comes back', async (_name, field, call) => {
    const { fetch } = fakeFetch(jsonResponse({ data: { [field]: { cart: null, userErrors: [] } } }));
    const error = await failure(call(client(fetch)));
    expect(error.code).toBe('user_error');
    expect(error.userErrors).toEqual([]);
  });

  it('does not repeat a token that a user error echoes', async () => {
    const userErrors = [{ message: `Bad token ${TOKEN}` }];
    const { fetch } = fakeFetch(jsonResponse({ data: { cartCreate: { cart: null, userErrors } } }));
    expect((await failure(client(fetch).createCart([LINE]))).code).toBe('user_error');
  });

  it.each([
    ['not JSON', `<html>${TOKEN}</html>`],
    ['JSON null', 'null'],
    ['without data', '{}'],
    // Reading this as "no such cart" would make the controller forget a good cart.
    ['without the cart field', '{"data":{}}'],
    ['with a cart of the wrong shape', '{"data":{"cart":{"id":"gid://shopify/Cart/x"}}}'],
  ])('reports bad_response for a body that is %s', async (_name, body) => {
    const { fetch } = fakeFetch(new Response(body, { status: 200 }));
    expect((await failure(client(fetch).fetchCart(CART_ID))).code).toBe('bad_response');
  });

  it('reports bad_response when a mutation result is missing', async () => {
    const { fetch } = fakeFetch(jsonResponse({ data: {} }));
    expect((await failure(client(fetch).createCart([LINE]))).code).toBe('bad_response');
  });
});

describe('stock warnings', () => {
  /** The body of a fixture's mutation payload under another field name. */
  const as = (field: string, name: string) => {
    const { data } = fixture<{ data: { cartLinesAdd: unknown } }>(name);
    return { data: { [field]: data.cartLinesAdd } };
  };
  /** A reply to the removal of a zero-quantity line. */
  const removed = () => jsonResponse(fixture('cart-lines-remove'));

  it.each(OPERATIONS.slice(1))('%s selects the warnings', async (_name, file, _field, run) => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture(file)));
    await run(client(fetch));
    expect(requests[0].query).toMatch(/warnings\s*\{\s*code\s+message\s*\}/);
  });

  it('reports the warning of a capped add with the quantity Shopify really added', async () => {
    const { fetch, requests } = fakeFetch(jsonResponse(fixture('cart-not-enough-stock')));
    const cart = await client(fetch).addLines(CART_ID, [{ ...LINE, quantity: 5000 }]);
    expect(cart.totalQuantity).toBe(50);
    expect(cart.lines.map((line) => line.quantity)).toEqual([50]);
    expect(cart.warnings).toEqual([
      { code: 'MERCHANDISE_NOT_ENOUGH_STOCK', message: 'Only 50 items were added to your cart due to availability.' },
    ]);
    expect(requests).toHaveLength(1);
  });

  it.each([
    ['cartCreate', (api: StorefrontCartApi) => api.createCart([LINE])],
    ['cartLinesAdd', (api: StorefrontCartApi) => api.addLines(CART_ID, [LINE])],
    ['cartLinesUpdate', (api: StorefrontCartApi) => api.updateLine(CART_ID, LINE_ID, 3)],
  ])('%s leaves out a sold-out line and removes it from the cart at Shopify', async (field, run) => {
    const { fetch, requests } = fakeFetch(jsonResponse(as(field, 'cart-sold-out')), removed());
    const cart = await run(client(fetch));
    expect(cart.lines).toEqual([]);
    expect(cart.totalQuantity).toBe(0);
    expect(cart.warnings?.map((warning) => warning.code)).toEqual(['MERCHANDISE_OUT_OF_STOCK']);
    expect(requests).toHaveLength(2);
    expect(requests[1].query).toMatch(/\bcartLinesRemove\s*\(/);
    expect(requests[1].variables).toEqual({ cartId: CART_ID, lineIds: [LINE_ID] });
  });

  it.each([
    ['the connection drops', () => new TypeError('offline')],
    ['Shopify refuses', () => jsonResponse({ errors: [{ message: 'no' }] })],
  ])('still resolves when %s while removing the sold-out line', async (_name, reply) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { fetch } = fakeFetch(jsonResponse(fixture('cart-sold-out')), reply());
    await expect(client(fetch).addLines(CART_ID, [LINE])).resolves.toMatchObject({ lines: [], totalQuantity: 0 });
    expect(warn).toHaveBeenCalled();
  });

  it('leaves a zero-quantity line out of a fetched cart without changing anything', async () => {
    const { data } = fixture<{ data: { cartLinesAdd: { cart: unknown } } }>('cart-sold-out');
    const { fetch, requests } = fakeFetch(jsonResponse({ data: { cart: data.cartLinesAdd.cart } }));
    await expect(client(fetch).fetchCart(CART_ID)).resolves.toMatchObject({ lines: [] });
    expect(requests).toHaveLength(1);
  });

  it('gives a cart no warnings field when there are none', async () => {
    const body = fixture<{ data: { cartLinesAdd: Record<string, unknown> } }>('cart-lines-add');
    body.data.cartLinesAdd.warnings = [];
    const { fetch } = fakeFetch(jsonResponse(body));
    await expect(client(fetch).addLines(CART_ID, [LINE])).resolves.toEqual(MAPPED);
  });

  it('blanks the access token in a warning', async () => {
    const body = fixture<{ data: { cartLinesAdd: Record<string, unknown> } }>('cart-lines-add');
    body.data.cartLinesAdd.warnings = [{ code: 'OTHER', message: `echo ${TOKEN}` }];
    const { fetch } = fakeFetch(jsonResponse(body));
    const cart = await client(fetch).addLines(CART_ID, [LINE]);
    expect(JSON.stringify(cart)).not.toContain(TOKEN);
  });

  it.each([['a string'], [[null]]])('rejects warnings of %j as a bad response', async (warnings) => {
    const body = fixture<{ data: { cartLinesAdd: Record<string, unknown> } }>('cart-lines-add');
    body.data.cartLinesAdd.warnings = warnings;
    const { fetch } = fakeFetch(jsonResponse(body));
    expect((await failure(client(fetch).addLines(CART_ID, [LINE]))).code).toBe('bad_response');
  });
});
