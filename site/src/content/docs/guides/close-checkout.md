---
title: "Close Checkout from Code"
description: "Dismiss the sheet programmatically."
---

`dismiss()` closes the open checkout and resolves at once, before the sheet has finished closing. If nothing is open, it does nothing. When `checkoutDismiss` fires differs:

- **iOS:** once the sheet is gone.
- **Android:** right away, while the sheet is still animating closed (Checkout Kit does not report a dismissal made from code, so the plugin emits it itself).

To open a new checkout right after closing one, call `present` from your `checkoutDismiss` listener, not straight after `dismiss()`. This works on both platforms: on Android, `present` waits up to about 1 second for the closing sheet.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

let nextUrl: string | undefined;

/** Call once after the page has loaded. */
export async function enableSwitching(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutDismiss', async () => {
    if (nextUrl) {
      const url = nextUrl;
      nextUrl = undefined;
      await ShopifyCheckoutKit.present({ url });
    }
  });
}

/** Replaces the open checkout with another one. */
export async function switchCheckout(checkoutUrl: string): Promise<void> {
  nextUrl = checkoutUrl;
  await ShopifyCheckoutKit.dismiss();
}
```

If you call `present` while a sheet is still closing:

- iOS resolves `{ presented: false }` at once.
- Android waits up to about 1 second for the sheet to close, then presents. If it is still closing after that, it resolves `{ presented: false }`.
