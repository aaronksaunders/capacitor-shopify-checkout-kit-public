---
title: "Analytics"
description: "Send checkout events to your analytics."
---

`capacitor-shopify-checkout-kit/analytics` turns checkout events into vendor-neutral analytics data. It bundles no analytics SDK: you pass the result to Firebase, Segment or whatever you use. Event and parameter names follow GA4 / Firebase (`begin_checkout`, `purchase`).

`checkout.line_items` ([`LineItem`](/reference/api/#lineitem)) and `checkout.totals` ([`Total`](/reference/api/#total)) are typed. As in the Universal Commerce Protocol, every `amount` and `item.price` is an integer in the currency's **minor units** (cents for USD, whole yen for JPY, thousandths for KWD). `toAnalyticsEvent` converts them to the major-unit numbers analytics tools expect, so `1999` USD becomes `19.99`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import { toAnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';

/** Your analytics vendor call; replace the body. */
const track = (name: string, params: object) => console.log(name, params);

/** Call once after the page has loaded. */
export async function trackCheckouts(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutStart', (event) => {
    const analytics = toAnalyticsEvent('checkoutStart', event);
    if (analytics) track(analytics.name, analytics.params);
  });
  await ShopifyCheckoutKit.addListener('checkoutComplete', (event) => {
    const analytics = toAnalyticsEvent('checkoutComplete', event);
    if (analytics) track(analytics.name, analytics.params);
  });
}
```

- `begin_checkout` carries `currency`, `value` and `items` (`item_id`, `item_name`, `price` per unit, `quantity`, optional `image_url`).
- `purchase` adds `transaction_id` (the order id) and, when the checkout has them, `tax` and `shipping`.
- Shopify does not de-duplicate `checkoutComplete`, so `toAnalyticsEvent` does: it returns `undefined` for an order id it has already returned, and for a completed checkout with no order id. The last 500 order ids are remembered, in memory only, so a restart forgets them; call `resetAnalyticsDedupe()` on sign-out or in tests. `checkoutStart` is never de-duplicated.
- `value` is the checkout `total`; if there is none, the sum of the line item totals, else `0`.
- The helpers never throw. Missing fields give `0`, a quantity of `1` or a missing property, and a malformed event gives `undefined`. A checkout with no `currency` yields `currency: ''`.
- `checkoutValue`, `toAnalyticsItems`, `fromMinorUnits` and `minorUnitExponent` are exported if you want the pieces. An unknown currency uses 2 decimal places.
