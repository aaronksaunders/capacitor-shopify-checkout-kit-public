---
title: "Reading Checkout Data"
description: "What the checkout events carry."
---

`checkoutStart`, `checkoutUpdate` and `checkoutComplete` carry a `checkout` snapshot. Its keys are snake_case (`line_items`, `continue_url`), because it uses the Universal Commerce Protocol format (see [Glossary](/reference/glossary/)). The typed fields are `id`, `status`, `currency`, `line_items`, `totals`, `links`, `buyer`, `order` and `continue_url`. `line_items` and `totals` are typed, with amounts in minor units (see [Analytics](/guides/analytics/)). Other fields pass through unchanged.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function logCheckoutUpdates(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutUpdate', ({ checkout }) => {
    console.log(checkout.status, checkout.currency, checkout.line_items.length);
  });
}
```

Dates differ by platform. iOS normalises them, such as `checkout.expires_at`, to UTC with milliseconds (`2026-12-04T10:15:30.000Z`). Android passes the string from checkout through unchanged. Parse dates with `new Date(...)` rather than comparing strings.

`checkoutComplete` carries the order in `checkout.order` ([`OrderConfirmation`](/reference/api/#orderconfirmation)): `id` (an order GID), `permalink_url` (the order page on the store) and, when the store provides one, `label` (such as an order number):

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function rememberOrders(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    const order = checkout.order;
    if (order) console.log('Order', order.label ?? order.id, order.permalink_url);
  });
}
```

If the native SDK ever cannot serialize a snapshot, the event still fires with a minimal one: `id`, `status`, `currency` and `order`, with empty `line_items`, `totals` and `links`.

Do not treat events as proof of payment for fulfilment. Confirm orders on your server with the order `id`, for example with Shopify [order webhooks](https://shopify.dev/docs/apps/build/webhooks).
