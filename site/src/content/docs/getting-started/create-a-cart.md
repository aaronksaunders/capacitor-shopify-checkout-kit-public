---
title: "Create a Cart"
description: "Create a cart with the Storefront API and get its checkoutUrl."
---

Checkout Kit does not create carts. Create one with the Storefront API `cartCreate` mutation and pass its `checkoutUrl` to the plugin. If you only need a "Buy now" button, [`presentCart`](/getting-started/present-checkout/#buy-now-with-presentcart) creates the cart for you.

```ts
/** A Storefront API cart: its ID and the URL to present. */
interface Cart {
  id: string;
  checkoutUrl: string;
}

/** Creates a cart with one line of `variantId`. */
export async function createCart(storeDomain: string, storefrontAccessToken: string, variantId: string): Promise<Cart> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken, // the public token
    },
    body: JSON.stringify({
      query: `mutation CartCreate($input: CartInput) {
        cartCreate(input: $input) {
          cart { id checkoutUrl }
          userErrors { field message }
        }
      }`,
      variables: { input: { lines: [{ merchandiseId: variantId, quantity: 1 }] } },
    }),
  });
  if (!response.ok) throw new Error(`Storefront API returned HTTP ${response.status}`);
  const { data, errors } = await response.json();
  const failure = errors?.[0] ?? data.cartCreate.userErrors[0];
  if (failure) throw new Error(failure.message);
  return data.cartCreate.cart;
}
```

Notes:

- `checkoutUrl` is an `https://` URL. The plugin rejects any other URL with `INVALID_URL`.
- Keep the cart `id` if you want to add lines later with `cartLinesAdd`, then use the `checkoutUrl` that mutation returns.
- A cart can be checked out once. After `checkoutComplete`, create a new cart.
- The sample app's Storefront client is in [`example-app/src/storefront.ts`](../example-app/src/storefront.ts).
