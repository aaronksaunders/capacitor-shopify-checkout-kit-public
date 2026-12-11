// The Storefront API client (storefront.ts) against a fake `fetch`. Run with `npm test` in example-app/.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Fake store settings the module is loaded with. */
const DOMAIN = 'unit-test.myshopify.com';
const TOKEN = 'unit-test-token';

/** The module reads `import.meta.env` when it loads, so load it fresh for each environment. */
async function load(domain = DOMAIN, token = TOKEN) {
  vi.resetModules();
  vi.stubEnv('VITE_SHOPIFY_STORE_DOMAIN', domain);
  vi.stubEnv('VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN', token);
  return import('../src/storefront');
}

/** Replaces the global `fetch`. */
const fetchMock = vi.fn();

/** Queues the next `fetch` response. */
function respond(body: unknown, status = 200): void {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
}

/** The last request sent, with its body decoded. */
function sentRequest(): { url: string; init: RequestInit; query: string; variables: unknown } {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: unknown };
  return { url, init, query, variables };
}

/** A cart as the Storefront API returns it. */
const cart = { id: 'gid://shopify/Cart/1', checkoutUrl: 'https://x.test/cart/c/1', totalQuantity: 1 };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('environment', () => {
  it('reads the domain and token', async () => {
    const module = await load();
    expect(module.storeDomain).toBe(DOMAIN);
    expect(module.hasAccessToken).toBe(true);
  });

  it('trims whitespace, a scheme and trailing slashes from the domain', async () => {
    const module = await load(`  https://${DOMAIN}//  `);
    expect(module.storeDomain).toBe(DOMAIN);
  });

  it('treats the .env.example placeholders as unset', async () => {
    const module = await load('your-dev-store.myshopify.com', 'your-storefront-access-token');
    expect(module.storeDomain).toBe('');
    expect(module.hasAccessToken).toBe(false);
  });

  it('treats missing variables as unset', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SHOPIFY_STORE_DOMAIN', undefined);
    vi.stubEnv('VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN', undefined);
    const module = await import('../src/storefront');
    expect(module.storeDomain).toBe('');
    expect(module.hasAccessToken).toBe(false);
  });

  it.each([
    ['', TOKEN],
    [DOMAIN, ''],
  ])('refuses to call the API without both values (%j, %j)', async (domain, token) => {
    const module = await load(domain, token);
    await expect(module.fetchProducts()).rejects.toThrow('example-app/.env');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchProducts', () => {
  it('posts a GraphQL query with the public token header', async () => {
    const module = await load();
    respond({ data: { products: { nodes: [] } } });
    await module.fetchProducts(3);

    const { url, init, query, variables } = sentRequest();
    expect(url).toBe(`https://${DOMAIN}/api/2026-10/graphql.json`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': TOKEN,
    });
    expect(query).toContain('products(first: $first)');
    expect(variables).toEqual({ first: 3 });
  });

  it('defaults to five products', async () => {
    const module = await load();
    respond({ data: { products: { nodes: [] } } });
    await module.fetchProducts();
    expect(sentRequest().variables).toEqual({ first: 5 });
  });

  it('maps the first variant and skips products without one', async () => {
    const module = await load();
    const variant = { id: 'v1', availableForSale: false, price: { amount: '10.0', currencyCode: 'USD' } };
    respond({
      data: {
        products: {
          nodes: [
            { title: 'Shirt', variants: { nodes: [variant] } },
            { title: 'Empty', variants: { nodes: [] } },
          ],
        },
      },
    });
    await expect(module.fetchProducts()).resolves.toEqual([
      { title: 'Shirt', variantId: 'v1', price: '10.0 USD', availableForSale: false },
    ]);
  });

  it.each([
    [{ errors: [{ message: 'Access denied' }, { message: 'Bad field' }] }, 200, 'Access denied; Bad field'],
    [{}, 200, 'returned no data'],
    [{}, 401, 'HTTP 401'],
  ])('rejects the response %j with status %i', async (body, status, message) => {
    const module = await load();
    respond(body, status);
    await expect(module.fetchProducts()).rejects.toThrow(message);
  });

  it('passes a network failure through', async () => {
    const module = await load();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(module.fetchProducts()).rejects.toThrow('Failed to fetch');
  });
});

describe('addToCart', () => {
  it('creates a cart when there is none', async () => {
    const module = await load();
    respond({ data: { cartCreate: { cart, userErrors: [] } } });
    await expect(module.addToCart('v1')).resolves.toEqual(cart);

    const { query, variables } = sentRequest();
    expect(query).toContain('cartCreate(input: $input)');
    expect(query).toContain('checkoutUrl');
    expect(variables).toEqual({ input: { lines: [{ merchandiseId: 'v1', quantity: 1 }] } });
  });

  it('adds a line to an existing cart', async () => {
    const module = await load();
    respond({ data: { cartLinesAdd: { cart, userErrors: [] } } });
    await expect(module.addToCart('v2', cart.id)).resolves.toEqual(cart);

    const { query, variables } = sentRequest();
    expect(query).toContain('cartLinesAdd(cartId: $cartId, lines: $lines)');
    expect(variables).toEqual({ cartId: cart.id, lines: [{ merchandiseId: 'v2', quantity: 1 }] });
  });

  it.each([
    [{ cart: null, userErrors: [{ field: null, message: 'Cart does not exist' }] }, 'Cart does not exist'],
    [{ cart, userErrors: [{ field: ['lines'], message: 'Invalid line' }] }, 'Invalid line'],
    [{ cart: null, userErrors: [] }, 'No cart returned'],
  ])('rejects the payload %j', async (payload, message) => {
    const module = await load();
    respond({ data: { cartCreate: payload } });
    await expect(module.addToCart('v1')).rejects.toThrow(message);
  });
});

describe('withDevStorePasswordWorkaround', () => {
  it('adds the channel parameter and keeps the cart key', async () => {
    const { withDevStorePasswordWorkaround } = await load();
    expect(withDevStorePasswordWorkaround('https://x.test/cart/c/1?key=abc')).toBe(
      'https://x.test/cart/c/1?key=abc&channel=headless-storefronts',
    );
  });

  it('replaces an existing channel value', async () => {
    const { withDevStorePasswordWorkaround } = await load();
    expect(withDevStorePasswordWorkaround('https://x.test/c?channel=online_store')).toBe(
      'https://x.test/c?channel=headless-storefronts',
    );
  });
});
