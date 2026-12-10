---
title: "Appearance and Theming"
description: "Colours and styling of the native sheet."
---

There are two appearances:

- `storefront` (the native default): the checkout uses the merchant's own branding and is always light. `colors` changes only the native sheet around it.
- `app`: Checkout Kit's own styling with `colorScheme` `light`, `dark` or `automatic` (the default). `automatic` follows the device and switches live.

Colors are hex strings, `RRGGBB` or `AARRGGBB`, with or without `#`. A value that cannot be parsed is ignored.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Checkout Kit's own styling, with per-mode header colors. */
export async function useAppTheme(): Promise<void> {
  await ShopifyCheckoutKit.configure({
    title: 'Pay',
    appearance: {
      type: 'app',
      colorScheme: 'automatic',
      colors: {
        progressIndicatorColor: '#5C6AC4', // both modes
        light: { headerBackgroundColor: '#FFFFFF', headerTitleColor: '#111111' },
        dark: { headerBackgroundColor: '#111111', headerTitleColor: '#FFFFFF' },
      },
    },
  });
}

/** The merchant's branding, with only the sheet tinted. */
export async function useStorefrontTheme(): Promise<void> {
  await ShopifyCheckoutKit.configure({
    appearance: { type: 'storefront', colors: { closeIconTintColor: '#333333' } },
  });
}
```

`dragHandleColor` applies on Android only. `getConfiguration()` reports the appearance type and color scheme, not the colors. See [`CheckoutColors`](/reference/api/#checkoutcolors) for every color.
