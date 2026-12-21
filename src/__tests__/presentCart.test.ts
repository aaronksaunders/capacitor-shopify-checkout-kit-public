// Web `presentCart` and the web `configureStorefront` it depends on: validation, the `cartCreate` request,
// reject codes and navigation. The network (`fetchStorefront`) and the page navigation (`navigate`) are
// replaced, so nothing leaves the test. The native counterparts are PresentCartTests.swift and
// PresentCartTest.kt. Run with `npm test`, or alone with `npx vitest run presentCart`.
import { beforeEach, describe, expect, it } from 'vitest';

import type { PresentCartOptions, StorefrontOptions } from '../definitions';
import { ShopifyCheckoutKitWeb } from '../web';

/** Storefront settings used unless a test says otherwise. */
const STOREFRONT: StorefrontOptions = { storeDomain: 'shop.myshopify.com', storefrontAccessToken: 'sf-token' };

/** A valid variant GID. */
const VARIANT = 'gid://shopify/ProductVariant/44713213985049';

/** The ID of the cart the scripted reply creates. */
const CART_ID = 'gid://shopify/Cart/abc?key=k1';

/** The checkout URL of the cart the scripted reply creates. */
const CHECKOUT_URL = 'https://shop.myshopify.com/cart/c/abc?key=k1';

/** The smallest valid options. */
const OPTIONS: PresentCartOptions = { lines: [{ merchandiseId: VARIANT, quantity: 1 }] };

/** A `cartCreate` reply body; `payload` replaces fields of a successful one. */
function cartCreated(payload: Record<string, unknown> = {}): unknown {
  return { data: { cartCreate: { cart: { id: CART_ID, checkoutUrl: CHECKOUT_URL }, userErrors: [], ...payload } } };
}

/** Records requests and navigations; answers every request with `reply`. */
class TestWeb extends ShopifyCheckoutKitWeb {
  /** URLs passed to `navigate`, in order. */
  readonly navigated: string[] = [];
  /** Requests passed to `fetchStorefront`, in order. */
  readonly requests: { url: string; init: RequestInit }[] = [];
  /** Produces the answer to each request; throw to simulate a network failure. */
  reply: () => Response = () => new Response(JSON.stringify(cartCreated()), { status: 200 });

  /** Records the URL instead of leaving the page. */
  protected navigate(url: string): void {
    this.navigated.push(url);
  }

  /** Records the request and answers with `reply`. */
  protected async fetchStorefront(url: string, init: RequestInit): Promise<Response> {
    this.requests.push({ url, init });
    return this.reply();
  }

  /** Answers every later request with `body` as JSON. */
  answer(body: unknown, status = 200): void {
    this.reply = () => new Response(JSON.stringify(body), { status });
  }
}

let web: TestWeb;

beforeEach(() => {
  web = new TestWeb();
});

describe('configureStorefront on the web', () => {
  it.each([
    'shop.example.com',
    'myshopify.com',
    '-shop.myshopify.com',
    'a.b.myshopify.com',
    'shop.myshopify.com.evil.com',
    'evilmyshopify.com',
    'user@shop.myshopify.com',
    'shop.myshopify.com.',
    'shop.myshopify.com?x',
    'shop_1.myshopify.com',
    'shöp.myshopify.com',
    'shop.myshopify.com\nevil.com',
    '{your-store}.myshopify.com',
  ])('rejects the store domain %j, which is not a myshopify.com domain', async (storeDomain) => {
    await expect(
      new ShopifyCheckoutKitWeb().configureStorefront({ storeDomain, storefrontAccessToken: 't' }),
    ).rejects.toMatchObject({ code: 'INVALID_OPTIONS', message: expect.stringContaining('<store>.myshopify.com') });
  });

  it.each<[string, unknown]>([
    ['no options', undefined],
    ['no domain', { storefrontAccessToken: 't' }],
    ['a blank domain', { storeDomain: '  ', storefrontAccessToken: 't' }],
    ['no token', { storeDomain: 'shop.myshopify.com' }],
    ['a blank token', { storeDomain: 'shop.myshopify.com', storefrontAccessToken: ' ' }],
    ['a domain with a scheme', { storeDomain: 'https://shop.myshopify.com', storefrontAccessToken: 't' }],
    ['a domain with a path', { storeDomain: 'shop.myshopify.com/cart', storefrontAccessToken: 't' }],
    ['a domain with a port', { storeDomain: 'shop.myshopify.com:443', storefrontAccessToken: 't' }],
  ])('rejects INVALID_OPTIONS for %s', async (_name, options) => {
    await expect(web.configureStorefront(options as StorefrontOptions)).rejects.toMatchObject({
      code: 'INVALID_OPTIONS',
    });
  });

  it.each(['2026-1', '26-10', '2026-00', '2026-13', 'latest', 'Unstable', '2026-10/../x', '2026-10?a', '2026 10'])(
    'rejects INVALID_OPTIONS for apiVersion %o',
    async (apiVersion) => {
      await expect(
        web.configureStorefront({ storeDomain: 'shop.myshopify.com', storefrontAccessToken: 't', apiVersion }),
      ).rejects.toMatchObject({ code: 'INVALID_OPTIONS', message: 'apiVersion must be YYYY-MM or unstable.' });
    },
  );

  it.each([
    [' unstable\n', 'unstable'],
    ['  ', '2026-10'],
  ])('reads apiVersion %o as %o', async (apiVersion, used) => {
    await web.configureStorefront({ storeDomain: 'shop.myshopify.com', storefrontAccessToken: 't', apiVersion });
    await web.presentCart(OPTIONS);
    expect(web.requests[0].url).toBe(`https://shop.myshopify.com/api/${used}/graphql.json`);
  });

  it('keeps the settings for presentCart, trimmed, with the given apiVersion', async () => {
    await web.configureStorefront({
      storeDomain: ' other.myshopify.com ',
      storefrontAccessToken: ' other-token ',
      apiVersion: '2027-01',
    });
    await web.presentCart(OPTIONS);

    expect(web.requests[0].url).toBe('https://other.myshopify.com/api/2027-01/graphql.json');
    expect(new Headers(web.requests[0].init.headers).get('X-Shopify-Storefront-Access-Token')).toBe('other-token');
  });

  it('uses the latest settings, and a rejected call leaves them unchanged', async () => {
    await web.configureStorefront({ storeDomain: 'first.myshopify.com', storefrontAccessToken: 'a' });
    await web.configureStorefront({ storeDomain: 'second.myshopify.com', storefrontAccessToken: 'b' });
    await expect(web.configureStorefront({ storeDomain: '', storefrontAccessToken: 'c' })).rejects.toMatchObject({
      code: 'INVALID_OPTIONS',
    });
    await web.presentCart(OPTIONS);

    expect(web.requests[0].url).toBe('https://second.myshopify.com/api/2026-10/graphql.json');
  });
});

describe('presentCart on the web', () => {
  it('sends cartCreate with the lines to the Storefront API', async () => {
    await web.configureStorefront(STOREFRONT);
    const lines = [
      { merchandiseId: VARIANT, quantity: 2 },
      { merchandiseId: 'gid://shopify/ProductVariant/2', quantity: 1 },
    ];

    await web.presentCart({ lines });

    expect(web.requests).toHaveLength(1);
    const { url, init } = web.requests[0];
    expect(url).toBe('https://shop.myshopify.com/api/2026-10/graphql.json');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-Shopify-Storefront-Access-Token')).toBe('sf-token');
    const body = JSON.parse(init.body as string);
    expect(body.query).toContain('cartCreate');
    expect(body.query).toContain('checkoutUrl');
    expect(body.query).toContain('userErrors');
    expect(body.variables).toEqual({ input: { lines } });
  });

  it('navigates to the checkout URL and resolves with the cart', async () => {
    await web.configureStorefront(STOREFRONT);

    await expect(web.presentCart(OPTIONS)).resolves.toEqual({
      presented: true,
      cartId: CART_ID,
      checkoutUrl: CHECKOUT_URL,
      customerAttached: false,
    });
    expect(web.navigated).toEqual([CHECKOUT_URL]);
  });

  it.each([undefined, true, false])('never attaches a customer (attachCustomer: %s)', async (attachCustomer) => {
    await web.configureStorefront(STOREFRONT);

    const result = await web.presentCart({ ...OPTIONS, attachCustomer, linkAction: 'cancel' });

    expect(result.customerAttached).toBe(false);
    expect(web.requests).toHaveLength(1);
  });

  it('accepts a quantity of 2147483647, the largest GraphQL Int', async () => {
    await web.configureStorefront(STOREFRONT);

    await web.presentCart({ lines: [{ merchandiseId: VARIANT, quantity: 2147483647 }] });

    expect(JSON.parse(web.requests[0].init.body as string).variables.input.lines[0].quantity).toBe(2147483647);
  });

  it('creates a new cart on every call', async () => {
    await web.configureStorefront(STOREFRONT);

    await web.presentCart(OPTIONS);
    await web.presentCart(OPTIONS);

    expect(web.requests).toHaveLength(2);
  });

  it.each<[string, unknown]>([
    ['no options', undefined],
    ['no lines', {}],
    ['empty lines', { lines: [] }],
    ['lines that are not an array', { lines: { merchandiseId: VARIANT, quantity: 1 } }],
    ['a line that is null', { lines: [null] }],
    ['a missing merchandiseId', { lines: [{ quantity: 1 }] }],
    ['an empty merchandiseId', { lines: [{ merchandiseId: '', quantity: 1 }] }],
    ['a bare variant number', { lines: [{ merchandiseId: '44713213985049', quantity: 1 }] }],
    ['a product GID', { lines: [{ merchandiseId: 'gid://shopify/Product/1', quantity: 1 }] }],
    ['a GID without an ID', { lines: [{ merchandiseId: 'gid://shopify/ProductVariant/', quantity: 1 }] }],
    ['a GID with a non-numeric ID', { lines: [{ merchandiseId: 'gid://shopify/ProductVariant/abc', quantity: 1 }] }],
    ['a GID with a suffix', { lines: [{ merchandiseId: `${VARIANT}/x`, quantity: 1 }] }],
    ['a GID with a prefix', { lines: [{ merchandiseId: ` x${VARIANT}`, quantity: 1 }] }],
    ['a missing quantity', { lines: [{ merchandiseId: VARIANT }] }],
    ['quantity 0', { lines: [{ merchandiseId: VARIANT, quantity: 0 }] }],
    ['a negative quantity', { lines: [{ merchandiseId: VARIANT, quantity: -1 }] }],
    ['a fractional quantity', { lines: [{ merchandiseId: VARIANT, quantity: 1.5 }] }],
    ['a NaN quantity', { lines: [{ merchandiseId: VARIANT, quantity: Number.NaN }] }],
    ['an infinite quantity', { lines: [{ merchandiseId: VARIANT, quantity: Number.POSITIVE_INFINITY }] }],
    ['a string quantity', { lines: [{ merchandiseId: VARIANT, quantity: '1' }] }],
    ['a quantity above 2147483647', { lines: [{ merchandiseId: VARIANT, quantity: 2147483648 }] }],
    ['a bad second line', { lines: [OPTIONS.lines[0], { merchandiseId: VARIANT, quantity: 0 }] }],
  ])('rejects INVALID_OPTIONS without a request for %s', async (_name, options) => {
    await web.configureStorefront(STOREFRONT);

    await expect(web.presentCart(options as PresentCartOptions)).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
    expect(web.requests).toEqual([]);
    expect(web.navigated).toEqual([]);
  });

  it('rejects NOT_CONFIGURED without a request before configureStorefront', async () => {
    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(web.requests).toEqual([]);
    expect(web.navigated).toEqual([]);
  });

  it('checks the options before the configuration', async () => {
    await expect(web.presentCart({ lines: [] })).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
  });

  it.each<[string, () => Response]>([
    [
      'a network failure',
      () => {
        throw new TypeError('Failed to fetch');
      },
    ],
    ['an HTTP 500', () => new Response('oops', { status: 500 })],
    ['a non-2xx status with a cart in the body', () => new Response(JSON.stringify(cartCreated()), { status: 401 })],
    ['GraphQL errors', () => new Response(JSON.stringify({ errors: [{ message: 'bad token' }] }), { status: 200 })],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
    ['a body without data', () => new Response('{}', { status: 200 })],
  ])('rejects REQUEST_FAILED for %s', async (_name, reply) => {
    await web.configureStorefront(STOREFRONT);
    web.reply = reply;

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
    expect(web.navigated).toEqual([]);
  });

  it('rejects CART_UPDATE_FAILED with the messages of userErrors, even when a cart came back', async () => {
    await web.configureStorefront(STOREFRONT);
    web.answer(cartCreated({ userErrors: [{ message: 'The merchandise does not exist.' }] }));

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({
      code: 'CART_UPDATE_FAILED',
      message: expect.stringContaining('The merchandise does not exist.'),
    });
    expect(web.navigated).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no cart', { cart: null }],
    ['a cart without a checkoutUrl', { cart: { id: CART_ID } }],
    ['a cart without an id', { cart: { checkoutUrl: CHECKOUT_URL } }],
  ])('rejects CART_UPDATE_FAILED for %s', async (_name, payload) => {
    await web.configureStorefront(STOREFRONT);
    web.answer(cartCreated(payload));

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({ code: 'CART_UPDATE_FAILED' });
    expect(web.navigated).toEqual([]);
  });

  it('asks cartCreate for the total quantity and the warnings', async () => {
    await web.configureStorefront(STOREFRONT);

    await web.presentCart(OPTIONS);

    const { query } = JSON.parse(web.requests[0].init.body as string);
    expect(query).toContain('totalQuantity');
    expect(query).toContain('warnings { code message }');
  });

  it('rejects CART_UPDATE_FAILED with the warnings when the cart comes back empty', async () => {
    await web.configureStorefront(STOREFRONT);
    web.answer(
      cartCreated({
        cart: { id: CART_ID, checkoutUrl: CHECKOUT_URL, totalQuantity: 0 },
        warnings: [{ code: 'MERCHANDISE_OUT_OF_STOCK', message: 'The product is already sold out.' }],
      }),
    );

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({
      code: 'CART_UPDATE_FAILED',
      message: expect.stringContaining('The product is already sold out.'),
    });
    expect(web.navigated).toEqual([]);
  });

  it('rejects CART_UPDATE_FAILED for an empty cart that carries no warning', async () => {
    await web.configureStorefront(STOREFRONT);
    web.answer(cartCreated({ cart: { id: CART_ID, checkoutUrl: CHECKOUT_URL, totalQuantity: 0 } }));

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({
      code: 'CART_UPDATE_FAILED',
      message: expect.stringContaining('empty cart'),
    });
    expect(web.navigated).toEqual([]);
  });

  it('presents a cart that has fewer units than asked for', async () => {
    await web.configureStorefront(STOREFRONT);
    web.answer(
      cartCreated({
        cart: { id: CART_ID, checkoutUrl: CHECKOUT_URL, totalQuantity: 1 },
        warnings: [{ code: 'MERCHANDISE_NOT_ENOUGH_STOCK', message: 'Only 1 item was added.' }],
      }),
    );

    await expect(web.presentCart(OPTIONS)).resolves.toMatchObject({ presented: true });
    expect(web.navigated).toEqual([CHECKOUT_URL]);
  });

  it("rejects present's INVALID_URL when the cart's checkout URL is not https", async () => {
    await web.configureStorefront(STOREFRONT);
    web.answer(cartCreated({ cart: { id: CART_ID, checkoutUrl: 'http://shop.myshopify.com/cart/c/abc' } }));

    await expect(web.presentCart(OPTIONS)).rejects.toMatchObject({ code: 'INVALID_URL' });
    expect(web.navigated).toEqual([]);
  });
});
