/**
 * Minimal Storefront API client: just enough to turn a product into a checkout URL. The store domain
 * and public access token come from `example-app/.env` at build time.
 */

/** Storefront API version every request uses. */
export const STOREFRONT_API_VERSION = '2026-10';

/** Values from `.env.example`, treated as not set. */
const PLACEHOLDERS = ['your-dev-store.myshopify.com', 'your-storefront-access-token'];

/** The trimmed `.env` value, or `''` when missing or still the placeholder. */
function setting(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return PLACEHOLDERS.includes(trimmed) ? '' : trimmed;
}

/** Store host name without scheme or trailing slash; `''` when not set. */
export const storeDomain = setting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN)
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '');
/** Public Storefront API token. It ships in the app binary; never use a private one. */
const accessToken = setting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN);
/** Whether a token is set, so the UI can say so without showing it. */
export const hasAccessToken = accessToken !== '';

/** A product, reduced to its first variant. */
export interface Product {
  /** Product title. */
  title: string;
  /** Global id of the first variant. */
  variantId: string;
  /** Amount and currency code, for display. */
  price: string;
  /** Whether the variant can be added to a cart. */
  availableForSale: boolean;
}

/** The cart fields the sample uses. */
export interface Cart {
  /** Global cart id. */
  id: string;
  /** URL to pass to `present`. It carries the cart key, so do not log it. */
  checkoutUrl: string;
  /** Number of items in the cart. */
  totalQuantity: number;
}

/** A Storefront API mutation error. */
interface UserError {
  /** Path of the offending input, when there is one. */
  field: string[] | null;
  /** Human-readable description. */
  message: string;
}

/** What both cart mutations return. */
interface CartPayload {
  /** The updated cart, or null when the mutation failed. */
  cart: Cart | null;
  /** Why it failed; empty on success. */
  userErrors: UserError[];
}

/**
 * Sends a GraphQL request and returns its `data`. Throws when `.env` is not set, on a non-2xx
 * status, on GraphQL errors and when there is no data.
 */
async function storefront<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  if (!storeDomain || !accessToken) {
    throw new Error('Set the store domain and Storefront access token in example-app/.env, then rebuild.');
  }
  const response = await fetch(`https://${storeDomain}/api/${STOREFRONT_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`Storefront API returned HTTP ${response.status}`);
  }
  const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length || !body.data) {
    throw new Error(body.errors?.map((error) => error.message).join('; ') || 'Storefront API returned no data');
  }
  return body.data;
}

/** The first `first` products; products without a variant are left out. */
export async function fetchProducts(first = 5): Promise<Product[]> {
  const data = await storefront<{
    products: {
      nodes: {
        title: string;
        variants: {
          nodes: { id: string; availableForSale: boolean; price: { amount: string; currencyCode: string } }[];
        };
      }[];
    };
  }>(
    `query Products($first: Int!) {
      products(first: $first) {
        nodes {
          title
          variants(first: 1) {
            nodes { id availableForSale price { amount currencyCode } }
          }
        }
      }
    }`,
    { first },
  );
  return data.products.nodes.flatMap((product) => {
    const variant = product.variants.nodes[0];
    if (!variant) return [];
    return [
      {
        title: product.title,
        variantId: variant.id,
        price: `${variant.price.amount} ${variant.price.currencyCode}`,
        availableForSale: variant.availableForSale,
      },
    ];
  });
}

/** The cart, or an error with the user errors joined. */
function unwrapCart(payload: CartPayload): Cart {
  if (payload.userErrors.length || !payload.cart) {
    throw new Error(payload.userErrors.map((error) => error.message).join('; ') || 'No cart returned');
  }
  return payload.cart;
}

/** Selection shared by both cart mutations; matches `CartPayload`. */
const CART_FIELDS = 'cart { id checkoutUrl totalQuantity } userErrors { field message }';

/** Adds one of `variantId` to `cartId`, creating a cart when there is none yet. */
export async function addToCart(variantId: string, cartId?: string): Promise<Cart> {
  const lines = [{ merchandiseId: variantId, quantity: 1 }];
  if (cartId) {
    const data = await storefront<{ cartLinesAdd: CartPayload }>(
      `mutation Add($cartId: ID!, $lines: [CartLineInput!]!) {
        cartLinesAdd(cartId: $cartId, lines: $lines) { ${CART_FIELDS} }
      }`,
      { cartId, lines },
    );
    return unwrapCart(data.cartLinesAdd);
  }
  const data = await storefront<{ cartCreate: CartPayload }>(
    `mutation Create($input: CartInput) {
      cartCreate(input: $input) { ${CART_FIELDS} }
    }`,
    { input: { lines } },
  );
  return unwrapCart(data.cartCreate);
}

/**
 * Adds `channel=headless-storefronts` to a checkout URL. TESTING ONLY: this undocumented Shopify
 * parameter lets checkout open on a password-protected development store. Never ship it.
 *
 * @param checkoutUrl a cart `checkoutUrl` from the Storefront API.
 * @returns the same URL with the parameter set (an existing `channel` value is replaced).
 */
export function withDevStorePasswordWorkaround(checkoutUrl: string): string {
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}
