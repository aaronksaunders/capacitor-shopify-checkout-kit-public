---
title: "Preloading"
description: "Open checkout faster by preloading it."
---

`preload` loads checkout in the background, so `present` opens faster. Call it when the buyer is likely to check out, for example when the cart screen appears. Preloading costs network and server work, so do not preload on every screen.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call when the cart screen appears. */
export async function preloadCheckout(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.preload({ url: checkoutUrl });
}

/** Call once after the page has loaded, if you want to watch the preload. */
export async function watchPreload(): Promise<void> {
  await ShopifyCheckoutKit.addListener('preloadStateChange', ({ state, reason, statusCode }) => {
    console.log('preload', state, reason ?? '', statusCode ?? '');
  });
}
```

- `preloadStateChange` reports `idle`, `loading`, `ready` or `failed`. See [`PreloadStateChangeEvent`](/reference/api/#preloadstatechangeevent) for the reasons.
- A failed preload never fires `checkoutFail`. `present` still loads checkout normally.
- Call `preload` again after the cart changes. Each call refreshes the cache, even for the same URL.
- `configure` clears the preloaded checkout (Checkout Kit does this on both platforms). Call `preload` again after it.
- `clearPreload()` discards it, for example when the buyer leaves the cart screen.
- `signOutCustomer()` clears it too, since it may hold a signed-in customer's details.
- `configure({ preloading: false })` turns preloading off. `preload` then loads nothing and emits `preloadStateChange` with `idle`.
- Events from the preload are not replayed when you present, so `checkoutStart` may not fire.
