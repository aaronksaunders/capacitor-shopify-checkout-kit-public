---
title: "Links Inside Checkout"
description: "Handle links the buyer taps in checkout."
---

`checkoutLinkClick` fires when the buyer taps a link in checkout, such as a policy. `linkAction` on `present` decides what happens next:

- `default`: Checkout Kit opens the link with the system's default behaviour.
- `cancel`: nothing opens.
- `handled`: nothing opens; your listener opens it.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function handleCheckoutLinks(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutLinkClick', ({ url }) => {
    window.open(url, '_blank'); // or @capacitor/browser
  });
}

/** Presents checkout and leaves links to the listener above. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.present({ url: checkoutUrl, linkAction: 'handled' });
}
```
