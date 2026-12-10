---
title: "Run on a Device"
description: "Build and run on iOS and Android."
---

Checkout opens natively only on iOS and Android. In a browser (`npm run dev`, `ionic serve`), `present` navigates the page to Shopify and no events fire; see [The web fallback](/guides/web-fallback/).

After every change to your web code:

```bash
npm run build    # your app's web build
npx cap sync
npx cap run ios  # or: npx cap run android
```

First check that the native plugin is linked. Call this once, for example from your start-up code:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Logs the native Checkout Kit version: 4.x (4.2.0 or later) on iOS, 4.1.1 on Android, `web` in a browser. */
export async function logCheckoutKitVersion(): Promise<void> {
  const { sdkVersion } = await ShopifyCheckoutKit.getConfiguration();
  console.log('Checkout Kit', sdkVersion);
}
```

If the call fails with "plugin is not implemented", see [Troubleshooting](/help/troubleshooting/#plugin-is-not-implemented). If it logs `web`, the app is running in a browser (for example `ionic serve`), not in the native app.

Then tap your checkout button. The checkout sheet should open. Pay with the [test gateway](/guides/testing/#test-payments), and you should see `checkoutComplete` and then `checkoutDismiss` in your logs.

To read `console.log` output from your app:

- **iOS:** Safari → Develop → your simulator or device → your app (Web Inspector).
- **Android:** Chrome at `chrome://inspect` → your app's WebView → inspect.

Native Checkout Kit logs appear in Xcode's console and in Logcat.
