// Unit tests for the Storefront API client: request shape, response mapping and error kinds. Run: npm test
import { describe, expect, it, vi } from 'vitest';

import {
  StorefrontError,
  createStorefrontClient,
  maskDomain,
  normalizeDomain,
  readSetting,
  withDevStorePasswordWorkaround,
} from './storefront';

/** A `fetch` that answers every request with `body` and `status`. */
function answer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

/** A raw cart as the API returns it. */
const rawCart = {
  id: 'gid://shopify/Cart/1',
  checkoutUrl: 'https://shop.example/cart/c/1?key=k',
  totalQuantity: 2,
  cost: { subtotalAmount: { amount: '20.0', currencyCode: 'USD' } },
  lines: {
    nodes: [
      {
        id: 'line-1',
        quantity: 2,
        cost: { totalAmount: { amount: '20.0', currencyCode: 'USD' } },
        merchandise: {
          id: 'variant-1',
          title: 'Ice',
          image: null,
          price: { amount: '10.0', currencyCode: 'USD' },
          product: { title: 'Board', handle: 'board', featuredImage: { url: 'https://cdn/p.png', altText: null } },
        },
      },
    ],
  },
};

/** Calls `run` and returns the `StorefrontError` it rejects with. */
async function failure(run: () => Promise<unknown>): Promise<StorefrontError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(StorefrontError);
    return error as StorefrontError;
  }
  throw new Error('expected a rejection');
}

describe('settings', () => {
  it('treats placeholders and blanks as not set, and normalizes the domain', () => {
    expect(readSetting(' your-dev-store.myshopify.com ')).toBe('');
    expect(readSetting(undefined)).toBe('');
    expect(readSetting(' tok ')).toBe('tok');
    expect(normalizeDomain('https://shop.example//')).toBe('shop.example');
  });
});

describe('createStorefrontClient', () => {
  it("reads the store's currency", async () => {
    const fetch = answer({ data: { shop: { paymentSettings: { currencyCode: 'CAD' } } } });
    const client = createStorefrontClient({ storeDomain: 'shop.example', accessToken: 't', fetch });
    await expect(client.fetchShopCurrency()).resolves.toBe('CAD');
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).query).toContain('paymentSettings { currencyCode }');
  });

  it('sends the token header to the versioned endpoint', async () => {
    const fetch = answer({ data: { products: { nodes: [] } } });
    const client = createStorefrontClient({ storeDomain: 'https://shop.example/', accessToken: 'public', fetch });
    await client.fetchProducts(3);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://shop.example/api/2026-10/graphql.json');
    expect((init.headers as Record<string, string>)['X-Shopify-Storefront-Access-Token']).toBe('public');
    expect(JSON.parse(init.body as string).variables).toEqual({ first: 3 });
  });

  it('loads the grid with every detail field, so the product screen needs no second request', async () => {
    const raw = {
      id: 'p1',
      handle: 'board',
      title: 'Board',
      availableForSale: true,
      featuredImage: null,
      priceRange: { minVariantPrice: { amount: '10.0', currencyCode: 'USD' } },
      compareAtPriceRange: null,
      description: 'Fast.',
      images: { nodes: [] },
      options: [{ name: 'Color', optionValues: [{ name: 'Ice' }] }],
      variants: { nodes: [{ id: 'v1' }] },
    };
    const fetch = answer({ data: { products: { nodes: [raw] } } });
    const client = createStorefrontClient({ storeDomain: 'shop.example', accessToken: 't', fetch });
    const [product] = await client.fetchProducts();
    expect(product).toMatchObject({
      id: 'p1',
      handle: 'board',
      price: { amount: '10.0', currencyCode: 'USD' },
      compareAtPrice: null,
      description: 'Fast.',
      options: [{ name: 'Color', values: ['Ice'] }],
      variants: [{ id: 'v1' }],
    });
    const query = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
      .query as string;
    expect(query).toContain('variants(first: 50)');
    expect(query).toContain('description');
  });

  it('maps a product with options and returns null for an unknown handle', async () => {
    const product = {
      id: 'p1',
      handle: 'board',
      title: 'Board',
      availableForSale: true,
      featuredImage: null,
      priceRange: { minVariantPrice: { amount: '10.0', currencyCode: 'USD' } },
      compareAtPriceRange: { minVariantPrice: { amount: '12.0', currencyCode: 'USD' } },
      description: 'Fast.',
      images: { nodes: [{ url: 'https://cdn/1.png', altText: 'Top' }] },
      options: [{ name: 'Color', optionValues: [{ name: 'Ice' }, { name: 'Dawn' }] }],
      variants: { nodes: [] },
    };
    const client = createStorefrontClient({ storeDomain: 's', accessToken: 't', fetch: answer({ data: { product } }) });
    const detail = await client.fetchProduct('board');
    expect(detail?.options).toEqual([{ name: 'Color', values: ['Ice', 'Dawn'] }]);
    expect(detail?.compareAtPrice).toEqual({ amount: '12.0', currencyCode: 'USD' });
    expect(detail?.images).toHaveLength(1);
    const missing = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: answer({ data: { product: null } }),
    });
    expect(await missing.fetchProduct('nope')).toBeNull();
  });

  it('resolves a product ID to its handle, and to null when the store does not sell it', async () => {
    const found = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: answer({ data: { product: { handle: 'board' } } }),
    });
    expect(await found.fetchProductHandle('gid://shopify/Product/7')).toBe('board');
    const gone = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: answer({ data: { product: null } }),
    });
    expect(await gone.fetchProductHandle('gid://shopify/Product/8')).toBeNull();
  });

  it('maps carts, using the product image when the variant has none', async () => {
    const client = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: answer({ data: { cartCreate: { cart: rawCart, userErrors: [] } } }),
    });
    const cart = await client.createCart('variant-1', 2);
    expect(cart.subtotal).toEqual({ amount: '20.0', currencyCode: 'USD' });
    expect(cart.lines[0].merchandise.image?.url).toBe('https://cdn/p.png');
    expect(cart.lines[0].total.amount).toBe('20.0');
  });

  it('sends each cart mutation with its variables', async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const query = JSON.parse(init.body as string).query as string;
      const name = /(cartLinesAdd|cartLinesUpdate|cartLinesRemove)/.exec(query)![1];
      return new Response(JSON.stringify({ data: { [name]: { cart: rawCart, userErrors: [] } } }));
    });
    const client = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    await client.addLines('c', 'v', 2);
    await client.updateLine('c', 'l', 3);
    await client.removeLines('c', ['l']);
    const variables = fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).variables);
    expect(variables).toEqual([
      { cartId: 'c', lines: [{ merchandiseId: 'v', quantity: 2 }] },
      { cartId: 'c', lines: [{ id: 'l', quantity: 3 }] },
      { cartId: 'c', lineIds: ['l'] },
    ]);
  });

  it('returns null for a cart Shopify no longer has', async () => {
    const client = createStorefrontClient({
      storeDomain: 's',
      accessToken: 't',
      fetch: answer({ data: { cart: null } }),
    });
    expect(await client.fetchCart('gone')).toBeNull();
  });

  it('classifies failures', async () => {
    const notConfigured = createStorefrontClient({ storeDomain: '', accessToken: '', fetch: answer({}) });
    expect(notConfigured.configured).toBe(false);
    expect((await failure(() => notConfigured.fetchProducts())).kind).toBe('not-configured');

    const offline = vi.fn(async () => {
      throw new TypeError('Load failed');
    });
    const offlineClient = createStorefrontClient({ storeDomain: 's', accessToken: 't', fetch: offline });
    expect((await failure(() => offlineClient.fetchProducts())).kind).toBe('offline');

    const http = await failure(() =>
      createStorefrontClient({ storeDomain: 's', accessToken: 't', fetch: answer({}, 401) }).fetchProducts(),
    );
    expect([http.kind, http.status]).toEqual(['http', 401]);

    const api = await failure(() =>
      createStorefrontClient({
        storeDomain: 's',
        accessToken: 't',
        fetch: answer({ errors: [{ message: 'denied' }] }),
      }).fetchProducts(),
    );
    expect([api.kind, api.message]).toEqual(['api', 'denied']);

    const notJson = vi.fn(async () => new Response('<html>', { status: 200 }));
    expect(
      (
        await failure(() =>
          createStorefrontClient({ storeDomain: 's', accessToken: 't', fetch: notJson }).fetchProducts(),
        )
      ).kind,
    ).toBe('api');

    const cart = await failure(() =>
      createStorefrontClient({
        storeDomain: 's',
        accessToken: 't',
        fetch: answer({ data: { cartCreate: { cart: null, userErrors: [{ field: null, message: 'Sold out' }] } } }),
      }).createCart('v', 1),
    );
    expect([cart.kind, cart.userMessages]).toEqual(['cart', ['Sold out']]);
  });
});

describe('withDevStorePasswordWorkaround', () => {
  it('sets channel=headless-storefronts and keeps other parameters', () => {
    expect(withDevStorePasswordWorkaround('https://s.example/cart/c/1?key=k')).toBe(
      'https://s.example/cart/c/1?key=k&channel=headless-storefronts',
    );
    expect(withDevStorePasswordWorkaround('https://s.example/c?channel=web')).toBe(
      'https://s.example/c?channel=headless-storefronts',
    );
  });
});

describe('maskDomain', () => {
  it('masks the store domain for display', () => {
    expect(maskDomain('test-store-sample.myshopify.com')).toBe('tes•••.myshopify.com');
    expect(maskDomain('ab.example')).toBe('ab•••.example');
    expect(maskDomain('localhost')).toBe('loc•••');
    expect(maskDomain('')).toBe('');
  });
});
