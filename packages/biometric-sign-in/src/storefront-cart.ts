/**
 * The one Storefront API call the library makes itself: copying a cart without its customer. The
 * plugin can attach a customer to a cart but can only remove one by ending the session, which a
 * sign-out that keeps the session cannot do.
 */
import type { CustomerAccountOptions } from 'capacitor-shopify-checkout-kit';

import type { AppCart } from './types.js';

/** Used when the options name no `apiVersion`; the plugin's own default. */
const DEFAULT_API_VERSION = '2026-10';

/** Reads the lines of a cart. */
const CART_LINES = `query CartLines($id: ID!) {
  cart(id: $id) { lines(first: 100) { nodes { quantity merchandise { ... on ProductVariant { id } } } } }
}`;

/** Creates the replacement. */
const CART_CREATE = `mutation CartCreate($input: CartInput) {
  cartCreate(input: $input) { cart { id checkoutUrl } userErrors { message } }
}`;

/** One line of `CART_LINES`. */
interface Line {
  /** Units. */
  quantity: number;
  /** The variant; `id` is absent for merchandise that is not a product variant. */
  merchandise: {
    /** Variant GID. */
    id?: string;
  };
}

/** See `BiometricSignIn.copyCart`. The settings must already be checked and normalised (`account-options.ts`). */
export async function copyStorefrontCart(
  cartId: string,
  { storeDomain, storefrontAccessToken, apiVersion = DEFAULT_API_VERSION }: CustomerAccountOptions,
  fetcher: typeof fetch,
): Promise<AppCart> {
  /** One GraphQL request; rejects on a non-2xx status or GraphQL `errors`. */
  async function request<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const response = await fetcher(`https://${storeDomain}/api/${apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': storefrontAccessToken },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error(`Storefront API returned HTTP ${response.status}`);
    const { data, errors } = await response.json();
    if (errors?.[0]) throw new Error(errors[0].message);
    return data as T;
  }

  const { cart: old } = await request<{
    cart: { lines: { nodes: Line[] } } | null;
  }>(CART_LINES, { id: cartId });
  if (!old) throw new Error('The old cart is gone');
  const lines = old.lines.nodes.flatMap(({ quantity, merchandise }) =>
    merchandise.id ? [{ merchandiseId: merchandise.id, quantity }] : [],
  );
  const { cartCreate } = await request<{
    cartCreate: { cart: { id: string; checkoutUrl: string } | null; userErrors: { message: string }[] };
  }>(CART_CREATE, { input: { lines } });
  if (!cartCreate.cart) throw new Error(cartCreate.userErrors[0]?.message ?? 'No cart returned');
  return { id: cartCreate.cart.id, checkoutUrl: cartCreate.cart.checkoutUrl, attached: false };
}
