/**
 * Storefront API client for the demo: the product list, one product with its variants, and the cart
 * mutations. It talks to Shopify with the PUBLIC Storefront token from `.env`, the same settings
 * example-app reads. Every failure is a `StorefrontError` with a `kind`, so screens can show a
 * friendly message (see `describeError` in `errors.ts`) instead of raw GraphQL output.
 *
 * This file sends the requests (`createStorefrontClient`); the types live in `storefrontTypes.ts`, the
 * queries and mappers in `storefrontQueries.ts` and the settings helpers in `storefrontSettings.ts`.
 * The types and settings helpers are re-exported here (the query helpers are used internally), so the rest of the app imports from `lib/storefront`.
 */
import { CART, CART_PAYLOAD, DETAIL, toCart, toDetail, unwrapCart } from './storefrontQueries';
import type { CartPayload, RawCart, RawDetail } from './storefrontQueries';
import { STOREFRONT_API_VERSION, normalizeDomain } from './storefrontSettings';
import { StorefrontError } from './storefrontTypes';
import type { StorefrontClient, StorefrontConfig } from './storefrontTypes';

export { StorefrontError } from './storefrontTypes';
export type {
  Cart,
  CartLine,
  ProductDetail,
  ProductOption,
  ProductSummary,
  ProductVariant,
  ShopImage,
  StorefrontClient,
  StorefrontConfig,
  StorefrontErrorKind,
} from './storefrontTypes';
export {
  STOREFRONT_API_VERSION,
  maskDomain,
  normalizeDomain,
  readSetting,
  withDevStorePasswordWorkaround,
} from './storefrontSettings';

/** Creates a client for one store. Nothing is sent until a method is called. */
export function createStorefrontClient(config: StorefrontConfig): StorefrontClient {
  const storeDomain = normalizeDomain(config.storeDomain);
  const { accessToken } = config;
  const configured = storeDomain !== '' && accessToken !== '';

  /** Sends one GraphQL request and returns `data`, or throws a `StorefrontError`. */
  async function request<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    if (!configured) throw new StorefrontError('not-configured', 'Store domain or Storefront token missing in .env');
    const doFetch = config.fetch ?? fetch;
    let response: Response;
    try {
      response = await doFetch(`https://${storeDomain}/api/${STOREFRONT_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': accessToken },
        body: JSON.stringify({ query, variables }),
      });
    } catch (error) {
      throw new StorefrontError('offline', `Network request failed: ${String(error)}`);
    }
    if (!response.ok) {
      throw new StorefrontError('http', `Storefront API returned HTTP ${response.status}`, { status: response.status });
    }
    let body: { data?: T; errors?: { message: string }[] };
    try {
      body = await response.json();
    } catch {
      throw new StorefrontError('api', 'Storefront API returned a body that is not JSON');
    }
    if (body.errors?.length || !body.data) {
      throw new StorefrontError('api', body.errors?.map((error) => error.message).join('; ') || 'No data');
    }
    return body.data;
  }

  return {
    configured,
    storeDomain,

    async fetchShopCurrency() {
      const data = await request<{ shop: { paymentSettings: { currencyCode: string } } }>(
        'query ShopCurrency { shop { paymentSettings { currencyCode } } }',
      );
      return data.shop.paymentSettings.currencyCode;
    },

    async fetchProducts(first = 24) {
      const data = await request<{ products: { nodes: RawDetail[] } }>(
        `query Products($first: Int!) { products(first: $first) { nodes { ${DETAIL} } } }`,
        { first },
      );
      return data.products.nodes.map(toDetail);
    },

    async fetchProduct(handle) {
      const data = await request<{ product: RawDetail | null }>(
        `query Product($handle: String!) { product(handle: $handle) { ${DETAIL} } }`,
        { handle },
      );
      return data.product ? toDetail(data.product) : null;
    },

    async fetchProductHandle(productId) {
      const data = await request<{ product: { handle: string } | null }>(
        'query ProductHandle($id: ID!) { product(id: $id) { handle } }',
        { id: productId },
      );
      return data.product?.handle ?? null;
    },

    async fetchCart(cartId) {
      const data = await request<{ cart: RawCart | null }>(`query Cart($id: ID!) { cart(id: $id) { ${CART} } }`, {
        id: cartId,
      });
      return data.cart ? toCart(data.cart) : null;
    },

    async createCart(variantId, quantity) {
      const data = await request<{ cartCreate: CartPayload }>(
        `mutation Create($input: CartInput) { cartCreate(input: $input) { ${CART_PAYLOAD} } }`,
        { input: { lines: [{ merchandiseId: variantId, quantity }] } },
      );
      return unwrapCart(data.cartCreate);
    },

    async addLines(cartId, variantId, quantity) {
      const data = await request<{ cartLinesAdd: CartPayload }>(
        `mutation Add($cartId: ID!, $lines: [CartLineInput!]!) {
          cartLinesAdd(cartId: $cartId, lines: $lines) { ${CART_PAYLOAD} } }`,
        { cartId, lines: [{ merchandiseId: variantId, quantity }] },
      );
      return unwrapCart(data.cartLinesAdd);
    },

    async updateLine(cartId, lineId, quantity) {
      const data = await request<{ cartLinesUpdate: CartPayload }>(
        `mutation Update($cartId: ID!, $lines: [CartLineUpdateInput!]!) {
          cartLinesUpdate(cartId: $cartId, lines: $lines) { ${CART_PAYLOAD} } }`,
        { cartId, lines: [{ id: lineId, quantity }] },
      );
      return unwrapCart(data.cartLinesUpdate);
    },

    async removeLines(cartId, lineIds) {
      const data = await request<{ cartLinesRemove: CartPayload }>(
        `mutation Remove($cartId: ID!, $lineIds: [ID!]!) {
          cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { ${CART_PAYLOAD} } }`,
        { cartId, lineIds },
      );
      return unwrapCart(data.cartLinesRemove);
    },
  };
}
