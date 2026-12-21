---
title: "The Web Fallback"
description: "What happens in a browser."
---

**Checkout is not supported in a web app or PWA.** The web implementation exists only so that code shared with your native app runs in a browser, for example during `ionic serve`. In a browser:

- `present` validates the URL and navigates the current page to it. The buyer leaves your app and no checkout events fire.
- `presentCart` creates the cart from the browser, then navigates the same way. It never attaches a customer. It uses the settings of `configureStorefront`, which are kept in memory and validated as on iOS and Android.
- `preload` validates the URL and emits `preloadStateChange` with `{ state: 'idle' }`.
- `configure` and `getConfiguration` keep values in memory. `sdkVersion` is `web`.
- `dismiss`, `clearPreload` and `respondToGeolocationRequest` do nothing.

A web app should send the buyer to `checkoutUrl` itself (for example with `window.location.assign`) and find out about the order from Shopify webhooks, not from this plugin. Use `Capacitor.isNativePlatform()` from `@capacitor/core` to choose the flow:

```ts
import { Capacitor } from '@capacitor/core';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Native: the checkout sheet with events. Browser: a plain redirect with no events. */
export async function checkout(checkoutUrl: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await ShopifyCheckoutKit.present({ url: checkoutUrl });
  } else {
    window.location.assign(checkoutUrl);
  }
}
```

What was tested on the web: URL validation, configuration and navigation are covered by unit tests, and `npm run smoke:fresh-app` checks them in a real browser (Chrome, headless). Completing a checkout in a browser is not tested, because it is not supported.
