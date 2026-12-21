---
title: "Before You Start"
description: "Store domain, Storefront token, product and test payments."
---

You need a Shopify store, a public Storefront API token, a product variant ID and a way to pay without a real card. Terms are explained in the [Glossary](/reference/glossary/).

## 1. Get a Store Domain and a Public Storefront API Token

1. Use a Shopify store you can test with. A [development store](https://shopify.dev/docs/apps/build/stores/development-stores) is free, but has a storefront password; see step 3.
2. Add a product with a price, and make sure it is in stock. Checkout also needs a way to deliver it: a shipping zone with a rate that covers your test address (Settings → Shipping and delivery), or a product that does not require shipping. Without one, checkout opens but the buyer cannot continue past delivery.
3. Install the [Headless channel](https://apps.shopify.com/headless) from the Shopify App Store and create a storefront in it.
4. Publish your product to that Headless storefront.
5. In the storefront's **Storefront API** settings, give the token these permissions (Shopify's [access scope](https://shopify.dev/docs/api/usage/access-scopes) names in brackets):
   - read product listings (`unauthenticated_read_product_listings`): needed to find a variant ID;
   - read and write checkouts (`unauthenticated_read_checkouts`, `unauthenticated_write_checkouts`): Shopify maps these to `Cart`, so `cartCreate` needs the write scope.
6. Copy the **public** access token from the same Storefront API settings page.

The scope names come from Shopify's access-scope reference. The Headless channel's settings may use different wording; pick the permissions that match the descriptions above.

Without these permissions, the Storefront API answers with an error in the GraphQL `errors` array, or the product query returns an empty list. We have not confirmed Shopify's exact error text.

Your store domain is the `*.myshopify.com` domain, written below as `{your-store}.myshopify.com`. You find it in Shopify admin under Settings → Domains. The plugin accepts only this form in `storeDomain`, not a custom domain, because it sends tokens to that host.

:::caution[Keep secrets out of the app]


- Only the public Storefront API token belongs in an app. Anyone can extract it from the binary; Shopify intends it to be public.
- Never put an Admin API token (it starts with `shpat_`), an API secret or a private Storefront token in an app. Anyone who extracts it controls your store's data.
- With Vite, every variable whose name starts with `VITE_` is compiled into the web bundle and ships inside the app binary. Treat it as public.
:::

## 2. Find a Product Variant ID

A cart line needs a product variant ID, a GID such as `gid://shopify/ProductVariant/1234567890`. This query returns the first variant that is for sale:

```ts
/** Returns the ID of the first variant of the first product that is for sale. */
export async function firstVariantId(storeDomain: string, storefrontAccessToken: string): Promise<string> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
    },
    body: JSON.stringify({
      query: `{ products(first: 5) { nodes { title variants(first: 1) { nodes { id availableForSale } } } } }`,
    }),
  });
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error(errors[0].message); // for example a missing permission
  for (const product of data.products.nodes) {
    const variant = product.variants.nodes[0];
    if (variant?.availableForSale) return variant.id;
  }
  throw new Error('No product for sale is published to this storefront.');
}
```

**Symptoms:** an empty `products` list means the product is not published to the Headless storefront, or the token lacks the product listings permission. An error from `cartCreate` (next section) usually means the token lacks the checkouts permissions.

`2026-10` is the Storefront API version this plugin was tested with. `apiVersion` takes `YYYY-MM` or `unstable`; anything else rejects `INVALID_OPTIONS`. Shopify retires old versions, so use a [currently supported version](https://shopify.dev/docs/api/usage/versioning).

## 3. Development Stores Have a Storefront Password

Checkout Kit does not support it, so checkout fails with `storefront_password_required`. There is a testing-only workaround; see [Password-protected development stores](/guides/testing/#password-protected-development-stores). The README Quick start and the [complete example](/getting-started/complete-example/) apply it behind an `isDevStore` flag.

## 4. Set Up Test Payments

To finish a checkout without a real card, turn on Shopify's test payment gateway before your first run. See [Test payments](/guides/testing/#test-payments).
