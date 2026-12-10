---
title: "Quick Start"
description: "The shortest path to a checkout on screen."
---

You need a store domain, a **public** Storefront API token and a product variant ID, and a way to pay without a real card. The guide's [Before you start](/getting-started/before-you-start/) explains where each comes from.

1. Create a cart with the Storefront API (`cartCreate`) and read its `checkoutUrl`.
2. After the page has loaded, call `configure` and add listeners once.
3. Optionally `preload` the URL on the cart screen.
4. `present` the URL when the buyer taps "Checkout".
5. Handle `checkoutComplete`, `checkoutFail` and `checkoutDismiss`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

const storeDomain = '{your-store}.myshopify.com';
const storefrontAccessToken = 'your-public-storefront-token'; // never an Admin token

/**
 * TESTING ONLY. Set to `true` while you test against a development store, which has a storefront
 * password: the checkout URL then gets `channel=headless-storefronts`. Never ship it as `true`.
 */
const isDevStore = false;

/** Applies the testing-only development store workaround when `isDevStore` is set. */
function presentableUrl(checkoutUrl: string): string {
  if (!isDevStore) return checkoutUrl;
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}

/** 1. Creates a cart with one line and returns the URL to present. */
export async function createCheckoutUrl(variantId: string): Promise<string> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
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
  return presentableUrl(data.cartCreate.cart.checkoutUrl);
}

let completed = false;

/** 2. Configure and listen. Call once, after the window `load` event. */
export async function initCheckout(): Promise<void> {
  await ShopifyCheckoutKit.configure({ title: 'Checkout' });
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    completed = true;
    console.log('Order created', checkout.order); // clear your cart here
  });
  await ShopifyCheckoutKit.addListener('checkoutFail', ({ error }) => {
    console.warn('Checkout failed', error.code); // branch on error.code, never on error.message
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    if (!completed) console.log('Closed without an order');
  });
}

/** 3. Optional: call when the cart screen appears. */
export async function onCartScreen(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.preload({ url: checkoutUrl });
}

/** 4. Call from your "Checkout" button. */
export async function onCheckoutTapped(checkoutUrl: string): Promise<void> {
  completed = false; // reset per-checkout state where you call present
  const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  console.log('presented', presented);
}

// Start after the page has loaded (see Known limitations).
if (document.readyState === 'complete') void initCheckout();
else window.addEventListener('load', () => void initCheckout(), { once: true });
```

`present` resolves once the sheet starts to open, not when checkout ends. `presented` is `false` when a checkout is already open or still closing. Checkout opens natively only on iOS and Android; in a browser the page navigates away and no events fire. See [Run it on a device](/getting-started/run-on-a-device/).

In a React, Angular or Vue app, use `capacitor-shopify-checkout-kit/events` instead of writing step 2 yourself. It configures the plugin and adds the listeners once, after `load`, however often components mount, and undoes a setup that failed halfway so a retry adds no duplicates:

```ts
import { initCheckout, onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

void initCheckout({ title: 'Checkout' }); // at startup; every call returns the same promise

// In a component: the return value unsubscribes, so it can be a React effect cleanup.
const unsubscribe = onCheckoutOutcome((outcome) => console.log('Checkout', outcome.type));
unsubscribe(); // when the component goes away

/** From your "Checkout" button: waits for setup, then presents. */
export const onTapped = (checkoutUrl: string) => openCheckout(checkoutUrl);
```

See [In a framework app](/getting-started/present-checkout/#in-a-framework-app-react-angular-vue) for React, Angular and Vue samples.

For analytics, `capacitor-shopify-checkout-kit/analytics` provides `toAnalyticsEvent('checkoutStart' | 'checkoutComplete', event)`. It returns vendor-neutral, GA4-style `begin_checkout` and `purchase` data (`currency`, `value`, `items`) with amounts converted from minor units, and de-duplicates purchases by order id. No analytics SDK is bundled. See [Analytics](/guides/analytics/).
